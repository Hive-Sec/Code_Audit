// KAN-16 fase C (docs/console-spec.md §8): dados de desenvolvimento para o
// console. Cria o tenant da instância e o admin inicial (o mesmo bootstrap do
// login), um projeto local de exemplo em HIVE_PROJECTS_DIR e jobs em estados
// variados (`draft`, `queued`, `completed` com findings, `failed`), sempre
// pelas funções de domínio do backend: createScanJob, gates 1 e 2 e a
// RuntimeService (claim → heartbeat → eventos → commit → result/fail).
//
// Uso: DATABASE_URL=postgres://.../hive_dev EVIDENCE_MASTER_KEY=... bun run dev:seed
// Recusa rodar se o nome do banco não contiver `dev` ou `test`.
// Rode com o servidor parado (ou HIVE_WORKER_ENABLED=false): o worker em
// processo disputaria a fila com o seed.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Kysely } from "kysely";
import { bootstrapLocalAuth } from "../src/app/auth/local-auth.service";
import { type AppConfig, loadConfig } from "../src/app/config/config";
import {
  type Database,
  TenantTx,
  createDb,
} from "../src/app/database/database";
import { parseMasterKey } from "../src/app/findings/evidence";
import {
  type JobActor,
  confirmRun,
  confirmScope,
  createScanJob,
} from "../src/app/jobs/jobs.service";
import type { JobScope } from "../src/app/jobs/scope";
import { projectHead, projectSummary } from "../src/app/projects/projects";
import { bandForSize } from "../src/runner/budget";
import { type ProtoFinding, RuntimeService } from "../src/runtime/service";

export const SEED_PROJECT = "hive-demo";
const SEED_RUNTIME_ID = "dev-seed";

// Arquivos de texto inofensivos: nada executável, nenhum segredo real.
const SEED_FILES: Record<string, string> = {
  "README.md":
    "# hive-demo\n\nSample project created by `bun run dev:seed` for console development.\n",
  "src/app.js":
    "// Sample source file for the HIVE console demo.\nexport function greet(name) {\n  return `Hello, ${name}`;\n}\n",
  "src/config.js":
    "// Sample settings; values are placeholders.\nexport const settings = { debug: false, region: 'local' };\n",
  "docs/notes.txt": "Plain text notes for the demo project.\n",
};

export class DevSeedRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DevSeedRefused";
  }
}

/**
 * Só aceita banco cujo nome contém `dev` ou `test` (sem diferenciar
 * maiúsculas). URL inválida ou sem nome de banco também é recusada.
 */
export function assertDevDatabaseUrl(url: string | undefined): string {
  if (!url) throw new DevSeedRefused("DATABASE_URL is required");
  let name: string;
  try {
    const parsed = new URL(url);
    if (!/^postgres(ql)?:$/.test(parsed.protocol)) throw new Error("protocol");
    name = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  } catch {
    throw new DevSeedRefused("DATABASE_URL must be a postgres:// URL");
  }
  if (!/dev|test/i.test(name)) {
    throw new DevSeedRefused(
      "refusing to seed: the database name must contain 'dev' or 'test'",
    );
  }
  return name;
}

/** Cria o projeto de exemplo se ainda não existir; nunca sobrescreve. */
export function ensureSeedProject(projectsDir: string): {
  path: string;
  created: boolean;
} {
  const path = join(projectsDir, SEED_PROJECT);
  if (existsSync(path)) return { path, created: false };
  for (const [rel, content] of Object.entries(SEED_FILES)) {
    const file = join(path, rel);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, content, { flag: "wx" });
  }
  return { path, created: true };
}

function seedFindings(): ProtoFinding[] {
  const f = (rule: string, file: string, line: number) =>
    createHash("sha256")
      .update(`dev-seed|${rule}|${file}|${line}`)
      .digest("hex");
  return [
    {
      fingerprint: f("demo.debug-flag", "src/config.js", 2),
      source: "semgrep",
      ruleId: "demo.debug-flag",
      title: "Debug setting defined in configuration",
      severity: "low",
      file: "src/config.js",
      lineStart: 2,
      lineEnd: 2,
      evidence: "debug: false",
      impact: "Sample finding created by dev:seed.",
      fixText: "Sample finding: no change needed.",
      confidence: "medium",
    },
    {
      fingerprint: f("demo.template-string", "src/app.js", 3),
      source: "semgrep",
      ruleId: "demo.template-string",
      title: "Unescaped value in template string",
      severity: "medium",
      file: "src/app.js",
      lineStart: 3,
      lineEnd: 3,
      evidence: "return `Hello, ${name}`;",
      impact: "Sample finding created by dev:seed.",
      fixText: "Sample finding: escape the value before rendering it.",
      confidence: "low",
    },
  ];
}

export interface SeededJob {
  key: string;
  id: string;
  status: string;
  created: boolean;
}

export interface DevSeedResult {
  tenantId: string;
  projectCreated: boolean;
  jobs: SeededJob[];
}

/**
 * Popula o banco. Idempotente: cada job usa uma Idempotency-Key fixa, e um
 * job que já existe não é avançado de novo.
 */
export async function runDevSeed(
  db: Kysely<Database>,
  config: AppConfig,
): Promise<DevSeedResult> {
  assertDevDatabaseUrl(config.databaseUrl);
  const tenantTx = new TenantTx(db);
  const { tenantId } = await bootstrapLocalAuth(db, tenantTx, config);
  const admin = await tenantTx.run(tenantId, (tx) =>
    tx
      .selectFrom("users")
      .select("id")
      .where("role", "=", "admin")
      .where("disabled_at", "is", null)
      .orderBy("created_at", "asc")
      .limit(1)
      .executeTakeFirst(),
  );
  if (!admin) throw new Error("no active admin user to own the seed jobs");
  const actor: JobActor = {
    tenantId,
    userId: admin.id,
    creditsEnabled: config.creditsEnabled,
  };

  const project = ensureSeedProject(config.projectsDir);
  const summary = await projectSummary(config.projectsDir, SEED_PROJECT);
  const band = bandForSize(summary.sizeBytes);
  if (!band) throw new Error("seed project exceeds the largest band");
  const head =
    (await projectHead(config.projectsDir, SEED_PROJECT)) ??
    `snapshot:${createHash("sha256")
      .update(JSON.stringify(SEED_FILES))
      .digest("hex")}`;

  const runtime = new RuntimeService(db, {
    masterKey: parseMasterKey(config.evidenceMasterKey),
    heartbeatGraceSeconds: 90,
  });

  const create = (key: string, scope: JobScope) =>
    tenantTx.run(tenantId, (tx) =>
      createScanJob(tx, actor, {
        projectName: SEED_PROJECT,
        scope,
        band,
        idempotencyKey: `dev-seed-${key}`,
      }),
    );
  const gates = async (jobId: string) => {
    await tenantTx.run(tenantId, (tx) => confirmScope(tx, actor, jobId));
    await tenantTx.run(tenantId, (tx) => confirmRun(tx, actor, jobId));
  };

  // Enfileira e reivindica como um runtime faria. A fila é global: se o
  // claim devolver outro job, algo além do seed está usando a fila.
  const claimOwn = async (jobId: string) => {
    const queued = await tenantTx.run(tenantId, (tx) =>
      tx
        .selectFrom("jobs")
        .select("id")
        .where("tenant_id", "=", tenantId)
        .where("status", "=", "queued")
        .execute(),
    );
    if (queued.length > 0) {
      throw new Error(
        "other queued jobs exist; stop the worker and let them finish or cancel them before seeding",
      );
    }
    await gates(jobId);
    const { job } = await runtime.claim({ runtimeId: SEED_RUNTIME_ID });
    if (job?.id !== jobId) {
      throw new Error(
        "the queue returned a different job; stop the server worker (HIVE_WORKER_ENABLED=false) and retry",
      );
    }
  };

  let seq = 0;
  const step = async (jobId: string, stage: string, codes: string[]) => {
    const hb = await runtime.heartbeat({
      runtimeId: SEED_RUNTIME_ID,
      jobId,
      stage,
      progressCode: stage,
    });
    if (!hb.continue) throw new Error(`seed job stopped: ${hb.reason}`);
    for (const code of codes) {
      await runtime.events({
        runtimeId: SEED_RUNTIME_ID,
        jobId,
        events: [{ seq: ++seq, type: "stage", code }],
      });
    }
  };
  const ack = (what: string, a: { accepted: boolean; detail: string }) => {
    if (!a.accepted) throw new Error(`${what} not accepted: ${a.detail}`);
  };

  const jobs: SeededJob[] = [];
  const record = (
    key: string,
    r: { job: { id: string; status: string }; created: boolean },
    status: string,
  ) =>
    jobs.push({
      key,
      id: r.job.id,
      status: r.created ? status : r.job.status,
      created: r.created,
    });

  // completed, com findings
  const completed = await create("completed", {
    preset: "full",
    include: [],
    exclude: [],
  });
  if (completed.created) {
    const id = completed.job.id;
    seq = 0;
    await claimOwn(id);
    await step(id, "fetching", ["fetch_started"]);
    ack(
      "commit",
      await runtime.recordCommit({
        runtimeId: SEED_RUNTIME_ID,
        jobId: id,
        commitSha: head,
      }),
    );
    await step(id, "fetching", ["fetch_done"]);
    await step(id, "scanning", [
      "scan_started",
      "scan_done",
      "analysis_skipped_no_ai_key",
      "cleanup_done",
    ]);
    ack(
      "result",
      await runtime.result({
        runtimeId: SEED_RUNTIME_ID,
        jobId: id,
        findings: seedFindings(),
        discardReceipt: JSON.stringify({
          jobId: id,
          receiptSha256: createHash("sha256")
            .update(`discard|${id}`)
            .digest("hex"),
          timestamp: new Date().toISOString(),
          purgedPaths: [],
        }),
      }),
    );
  }
  record("completed", completed, "completed");

  // failed, na etapa de scan
  const failed = await create("failed", {
    preset: "custom",
    include: ["src"],
    exclude: [],
  });
  if (failed.created) {
    const id = failed.job.id;
    seq = 0;
    await claimOwn(id);
    await step(id, "fetching", ["fetch_started"]);
    ack(
      "commit",
      await runtime.recordCommit({
        runtimeId: SEED_RUNTIME_ID,
        jobId: id,
        commitSha: head,
      }),
    );
    await step(id, "scanning", ["fetch_done", "scan_started"]);
    await runtime.events({
      runtimeId: SEED_RUNTIME_ID,
      jobId: id,
      events: [{ seq: ++seq, type: "error", code: "scanner_failed" }],
    });
    ack(
      "fail",
      await runtime.fail({
        runtimeId: SEED_RUNTIME_ID,
        jobId: id,
        failureCode: "scanner_failed",
      }),
    );
  }
  record("failed", failed, "failed");

  // draft: parado antes do gate 1
  const draft = await create("draft", {
    preset: "custom",
    include: ["src"],
    exclude: ["docs"],
  });
  record("draft", draft, "draft");

  // queued: gates 1 e 2 confirmados, esperando o worker
  const queued = await create("queued", {
    preset: "full",
    include: [],
    exclude: [],
  });
  if (queued.created) await gates(queued.job.id);
  record("queued", queued, "queued");

  return { tenantId, projectCreated: project.created, jobs };
}

if (import.meta.main) {
  try {
    // Antes de ler o resto da configuração: a recusa sai clara mesmo sem as
    // outras variáveis.
    assertDevDatabaseUrl(process.env.DATABASE_URL);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(2);
  }
  const config = loadConfig();
  const db = createDb(config.databaseUrl);
  try {
    const result = await runDevSeed(db, config);
    console.log(
      `project ${SEED_PROJECT}: ${result.projectCreated ? "created" : "already present"}`,
    );
    for (const job of result.jobs) {
      console.log(
        `job ${job.key}: ${job.id} (${job.status}${job.created ? "" : ", already seeded"})`,
      );
    }
  } catch (e) {
    // Mensagens fixas do seed/domínio; nenhuma contém segredo.
    console.error(`dev:seed failed: ${(e as Error).message}`);
    process.exitCode = 1;
  } finally {
    await db.destroy();
  }
}
