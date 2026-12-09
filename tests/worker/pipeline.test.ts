import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQL } from "bun";
import type { Kysely } from "kysely";
import { type Database, TenantTx } from "../../src/app/database/database";
import { openEvidence, parseMasterKey } from "../../src/app/findings/evidence";
import { upsertLocalRepository } from "../../src/app/projects/local-repository";
import {
  type PiJob,
  type PiRuntime,
  type RunOptions,
  type RunResult,
  buildInvocation,
  prepareSandbox,
} from "../../src/pi-runner/launch";
import { type Job, RuntimeService } from "../../src/runtime/service";
import type { SemgrepFinding } from "../../src/scanners/semgrep";
import { createPiAnalyzer } from "../../src/worker/analyze";
import { WorkerLoop } from "../../src/worker/loop";
import {
  type PiJobConfig,
  buildExtension,
} from "../../src/worker/pi-extension";
import { type PipelineDeps, runJob } from "../../src/worker/pipeline";
import type { ScanStage } from "../../src/worker/scan";
import { createWorkerStore } from "../../src/worker/store";
import { FAKE_GH_PAT_SEQ } from "../helpers/fake-secrets";
import { createAppDb, resetSchemaWithAppRole } from "../helpers/rls-role";

// KAN-95: worker em processo de ponta a ponta contra o Postgres de teste, com
// scanners e Pi FALSOS (nenhum binário real, nenhuma chamada de rede, nenhum
// repositório real). O projeto é um diretório temporário.
const url = process.env.TEST_DATABASE_URL;
const safe = url !== undefined && /\/[^/?]*test[^/?]*(\?|$)/.test(url);
const real = safe ? describe : describe.skip;

const RID = "hive-worker-test-1";
const MASTER_KEY = parseMasterKey("ab".repeat(32));
// Valor sintético: só precisa ser reconhecível nas buscas abaixo.
const AI_KEY = ["sk", "hive", "test", crypto.randomUUID()].join("-");
const GIT_SHA = "0123456789abcdef0123456789abcdef01234567";
const SECRET_LINE = `const token = "${FAKE_GH_PAT_SEQ}";`;

const semgrepHit = (): SemgrepFinding => ({
  scanner: "semgrep",
  ruleId: "hive.hardcoded-token",
  title: "Hardcoded token",
  severity: "high",
  file: "src/app.ts",
  startLine: 2,
  endLine: 2,
  evidence: SECRET_LINE,
  cwe: "CWE-798",
});

const okScan: ScanStage = async (root) => {
  // a etapa recebe a cópia, não o diretório montado
  expect(existsSync(join(root, "src", "app.ts"))).toBe(true);
  return {
    input: { semgrep: [semgrepHit()], gitleaks: [], trivy: [], osv: [] },
    toolVersions: { gitleaks: "8.30.1", semgrep: "1.183.0" },
  };
};

/** Etapa que só termina quando é interrompida (cancelamento ou prazo). */
const hangingScan =
  (onStart?: () => Promise<void>): ScanStage =>
  async (_root, ctx) => {
    await onStart?.();
    return new Promise((_, reject) => {
      if (ctx.signal.aborted) return reject(ctx.signal.reason);
      ctx.signal.addEventListener("abort", () => reject(ctx.signal.reason), {
        once: true,
      });
    });
  };

real("worker pipeline (KAN-95)", () => {
  let admin: SQL;
  let db: Kysely<Database>;
  let runtime: RuntimeService;
  let tenant: string;
  let localRepo: string;
  let gitRepo: string;
  let projectsDir: string;
  let workDir: string;
  const logs: string[] = [];

  const FULL_SCOPE = { preset: "full", include: [], exclude: [] };
  const seedJob = async (
    repo: string,
    band = "S",
    scope: unknown = FULL_SCOPE,
  ) => {
    const id = crypto.randomUUID();
    await admin`insert into jobs (id, tenant_id, repository_id, commit_sha, mode, status, scope, band, max_attempts, reserved_credits)
                values (${id}, ${tenant}, ${repo}, 'pending', 'scan', 'queued', ${JSON.stringify(scope)}::text::jsonb, ${band}, 3, 1)`;
    return id;
  };

  const claim = async (expected: string): Promise<Job> => {
    const { job } = await runtime.claim({ runtimeId: RID });
    expect(job?.id).toBe(expected);
    return job as Job;
  };

  const deps = (over: Partial<PipelineDeps> = {}): PipelineDeps => ({
    runtime,
    runtimeId: RID,
    store: createWorkerStore(db),
    projectsDir,
    workDir,
    scan: okScan,
    analyzer: null,
    heartbeatMs: 20,
    settleGraceMs: 2_000,
    log: (l) => logs.push(l),
    ...over,
  });

  const jobRow = async (id: string) =>
    (
      await admin`select status, failure_code, commit_sha from jobs where id = ${id}`
    )[0] as { status: string; failure_code: string | null; commit_sha: string };

  const eventCodes = async (id: string) =>
    (
      (await admin`select code from job_events where job_id = ${id} order by seq`) as {
        code: string;
      }[]
    ).map((r) => r.code);

  const findingCount = async (id: string) =>
    Number(
      (
        await admin`select count(*)::int as n from findings where job_id = ${id}`
      )[0].n,
    );

  beforeAll(async () => {
    await resetSchemaWithAppRole(url as string);
    admin = new SQL(url as string);
    db = createAppDb(url as string);
    runtime = new RuntimeService(db, {
      masterKey: MASTER_KEY,
      heartbeatGraceSeconds: 90,
    });
    tenant = crypto.randomUUID();
    await admin`insert into tenants (id, name) values (${tenant}, 'acme')`;
    const tx = new TenantTx(db);
    localRepo = await tx.run(tenant, (trx) =>
      upsertLocalRepository(trx, tenant, "demo"),
    );
    gitRepo = await tx.run(tenant, (trx) =>
      upsertLocalRepository(trx, tenant, "gitproj"),
    );

    projectsDir = mkdtempSync(join(tmpdir(), "hive-projects-"));
    workDir = mkdtempSync(join(tmpdir(), "hive-work-"));
    for (const name of ["demo", "gitproj"]) {
      mkdirSync(join(projectsDir, name, "src"), { recursive: true });
      writeFileSync(join(projectsDir, name, "package.json"), "{}\n");
      writeFileSync(
        join(projectsDir, name, "src", "app.ts"),
        `export const a = 1;\n${SECRET_LINE}\n`,
      );
    }
    const git = join(projectsDir, "gitproj", ".git");
    mkdirSync(join(git, "refs", "heads"), { recursive: true });
    writeFileSync(join(git, "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(join(git, "refs", "heads", "main"), `${GIT_SHA}\n`);
  });

  afterAll(async () => {
    await db.destroy();
    await admin.close();
    rmSync(projectsDir, { recursive: true, force: true });
    rmSync(workDir, { recursive: true, force: true });
  });

  test("upsertLocalRepository is idempotent per tenant and name", async () => {
    const again = await new TenantTx(db).run(tenant, (trx) =>
      upsertLocalRepository(trx, tenant, "demo"),
    );
    expect(again).toBe(localRepo);
    await expect(
      new TenantTx(db).run(tenant, (trx) =>
        upsertLocalRepository(trx, tenant, "../etc"),
      ),
    ).rejects.toThrow(/invalid project name/);
  });

  test("success with AI: queued -> completed, masked findings, events, receipt, copy deleted, key never leaks", async () => {
    const id = await seedJob(localRepo);
    const job = await claim(id);

    const captured: { env?: Record<string, string>; cmd?: string[] } = {};
    const forwardKeys: string[] = [];
    let sseBody = "";
    let copyDuringPi = false;

    // Pi falso: usa a montagem real do comando/ambiente (buildInvocation) e a
    // extensão real da HIVE sobre a configuração do job; não abre processo.
    const fakePi = async (
      piJob: PiJob,
      rt: PiRuntime,
      opts: RunOptions,
    ): Promise<RunResult> => {
      const dirs = prepareSandbox(piJob, rt);
      try {
        const inv = buildInvocation(piJob, rt, dirs);
        captured.env = inv.env;
        captured.cmd = inv.cmd;
        copyDuringPi = existsSync(join(piJob.treeRoot, "src", "app.ts"));
        const cfg = JSON.parse(
          await Bun.file(piJob.jobConfigPath).text(),
        ) as PiJobConfig;
        const { handlers } = buildExtension(cfg);
        const page = (await handlers.scanResults({
          tool: "semgrep",
          page: 1,
        })) as { items: { evidence: string }[] };
        expect(page.items).toHaveLength(1);
        expect(page.items[0].evidence).not.toContain(FAKE_GH_PAT_SEQ);
        await handlers.findingRecord({
          rule_id: "hive.secret-in-code",
          title: "Token committed to source",
          file: "src/app.ts",
          line_start: 2,
          line_end: 2,
          evidence: SECRET_LINE,
          impact: "Anyone with read access can use the token.",
          fix_text: "Rotate the token and load it from a secret store.",
          confidence: "high",
          cwe: "CWE-798",
        });
        await handlers.jobFinish({ reason: "done" });
        // Uma chamada de inferência pelo proxy em processo (127.0.0.1).
        expect(piJob.proxyUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
        const res = await fetch(`${piJob.proxyUrl}/chat/completions`, {
          method: "POST",
          headers: { authorization: "Bearer dummy-not-a-real-key" },
          body: JSON.stringify({
            model: "whatever",
            stream: true,
            messages: [{ role: "user", content: "hi" }],
          }),
        });
        expect(res.status).toBe(200);
        sseBody = await res.text();
        opts.onEvent?.({
          type: "tool_execution_start",
          toolName: "finding_record",
          args: { path: "src/app.ts" },
        });
        opts.onEvent?.({
          type: "tool_execution_end",
          toolName: "finding_record",
          isError: false,
        });
        opts.onEvent?.({
          type: "message_end",
          message: {
            role: "assistant",
            content: [{ type: "text", text: `Found ${SECRET_LINE}` }],
          },
        });
        return { exitCode: 0, timedOut: false, events: 3 };
      } finally {
        dirs.cleanup();
      }
    };

    const analyzer = createPiAnalyzer({
      ai: {
        baseUrl: "https://ai.invalid/v1",
        model: "test-model",
        apiKey: () => AI_KEY,
      },
      piBin: "/nonexistent/pi",
      skillsRoot: "skills",
      // o processo do worker tem a chave no ambiente; o Pi não pode herdá-la
      env: { PATH: "/usr/bin", HOME: "/root", HIVE_AI_API_KEY: AI_KEY },
      runPi: fakePi,
      forward: async (_url, apiKey) => {
        forwardKeys.push(apiKey);
        return {
          status: 200,
          json: {
            id: "c1",
            choices: [
              {
                message: { role: "assistant", content: "ok" },
                finish_reason: "stop",
              },
            ],
            usage: { prompt_tokens: 11, completion_tokens: 7 },
          },
        };
      },
    });

    const out = await runJob(job, deps({ analyzer }));
    expect(out.status).toBe("completed");
    expect(out.ack).toEqual({ accepted: true, detail: "" });

    const row = await jobRow(id);
    expect(row.status).toBe("completed");
    // sem .git: identidade pelo manifesto da cópia
    expect(row.commit_sha).toMatch(/^snapshot:[0-9a-f]{64}$/);

    // findings gravados (scanner + agente) e evidência mascarada
    const rows =
      (await admin`select fingerprint, source, evidence_enc from findings where job_id = ${id}`) as {
        fingerprint: string;
        source: string;
        evidence_enc: Buffer;
      }[];
    expect(rows.map((r) => r.source).sort()).toEqual(["agent", "semgrep"]);
    for (const r of rows) {
      const ev = openEvidence(
        MASTER_KEY,
        tenant,
        r.fingerprint,
        r.evidence_enc,
      );
      expect(ev).not.toContain(FAKE_GH_PAT_SEQ);
      expect(ev).toContain("***");
    }

    expect(await eventCodes(id)).toEqual([
      "fetch_started",
      "fetch_done",
      "scan_started",
      "scan_done",
      "analyze_started",
      "analyze_done",
      "cleanup_done",
    ]);

    // comprovante de descarte na trilha
    const audit =
      (await admin`select action, params from audit_events where job_id = ${id}`) as {
        action: string;
        params: { receiptSha256: string; purgedPaths: string[] };
      }[];
    expect(audit.map((a) => a.action)).toEqual(["job.discard"]);
    expect(audit[0].params.receiptSha256).toBe(
      out.receipt?.receiptSha256 ?? "missing",
    );
    expect(audit[0].params.purgedPaths).toEqual([join(workDir, id)]);

    // cópia e diretórios do Pi apagados
    expect(copyDuringPi).toBe(true);
    expect(existsSync(join(workDir, id))).toBe(false);

    // transcrição filtrada e medição
    const transcript =
      (await admin`select kind, text from job_transcript_events where job_id = ${id} order by seq`) as {
        kind: string;
        text: string;
      }[];
    expect(transcript.map((t) => t.kind)).toEqual([
      "tool_call",
      "tool_result",
      "message",
    ]);
    expect(JSON.stringify(transcript)).not.toContain(FAKE_GH_PAT_SEQ);
    const usage =
      (await admin`select stage, input_tokens, output_tokens, model_id from usage_meter where job_id = ${id} order by stage`) as {
        stage: string;
        input_tokens: number;
        output_tokens: number;
        model_id: string | null;
      }[];
    expect(usage).toEqual([
      {
        stage: "analyze",
        input_tokens: 11,
        output_tokens: 7,
        model_id: "test-model",
      },
      { stage: "scan", input_tokens: 0, output_tokens: 0, model_id: null },
    ]);
    expect(sseBody).toContain("data: [DONE]");

    // a chave de IA: usada só pelo proxy, nunca no Pi, evento, transcrição ou log
    expect(forwardKeys).toEqual([AI_KEY]);
    expect(captured.env).toBeDefined();
    expect(JSON.stringify(captured.env)).not.toContain(AI_KEY);
    expect(Object.keys(captured.env ?? {})).not.toContain("HIVE_AI_API_KEY");
    expect(JSON.stringify(captured.cmd)).not.toContain(AI_KEY);
    expect(JSON.stringify(await eventCodes(id))).not.toContain(AI_KEY);
    expect(JSON.stringify(transcript)).not.toContain(AI_KEY);
    expect(JSON.stringify(audit)).not.toContain(AI_KEY);
    expect(logs.join("\n")).not.toContain(AI_KEY);
  });

  test("scanner failure -> failed/scanner_failed, copy deleted, no findings", async () => {
    const id = await seedJob(localRepo);
    const job = await claim(id);
    let sawCopy = false;
    const out = await runJob(
      job,
      deps({
        scan: async (root) => {
          sawCopy = existsSync(join(root, "package.json"));
          throw new Error("semgrep exited with code 2");
        },
      }),
    );
    expect(sawCopy).toBe(true);
    expect(out.status).toBe("failed");
    expect(out.failureCode).toBe("scanner_failed");
    const row = await jobRow(id);
    expect(row.status).toBe("failed");
    expect(row.failure_code).toBe("scanner_failed");
    expect(await findingCount(id)).toBe(0);
    expect(existsSync(join(workDir, id))).toBe(false);
    expect(await eventCodes(id)).toContain("scanner_failed");
  });

  test("cancel during SCAN (heartbeat continue=false) -> canceled, copy deleted", async () => {
    const id = await seedJob(localRepo);
    const job = await claim(id);
    const out = await runJob(
      job,
      deps({
        scan: hangingScan(async () => {
          // usuário (ou kill switch) cancela enquanto o SCAN roda
          await admin`update jobs set status = 'canceled', finished_at = now() where id = ${id}`;
        }),
      }),
    );
    expect(out.status).toBe("canceled");
    expect(out.failureCode).toBe("canceled");
    expect((await jobRow(id)).status).toBe("canceled");
    expect(existsSync(join(workDir, id))).toBe(false);
    expect(await findingCount(id)).toBe(0);
  });

  test("stage timeout -> failed/timeout, copy deleted", async () => {
    const id = await seedJob(localRepo);
    const job = await claim(id);
    const out = await runJob(
      job,
      deps({ scan: hangingScan(), stageTimeoutMs: { scan: 80 } }),
    );
    expect(out.failureCode).toBe("timeout");
    const row = await jobRow(id);
    expect(row.status).toBe("failed");
    expect(row.failure_code).toBe("timeout");
    expect(existsSync(join(workDir, id))).toBe(false);
  });

  test("result without discard receipt is refused; repeated result does not duplicate findings", async () => {
    const id = await seedJob(localRepo);
    await claim(id);
    await runtime.heartbeat({
      runtimeId: RID,
      jobId: id,
      stage: "analyzing",
      progressCode: "",
    });
    const finding = {
      fingerprint: "semgrep:x:src/app.ts:2",
      source: "semgrep",
      ruleId: "x",
      title: "t",
      severity: "high",
      file: "src/app.ts",
      lineStart: 2,
      lineEnd: 2,
      evidence: "e",
      impact: "i",
      fixText: "",
      confidence: "medium",
    };
    const base = { runtimeId: RID, jobId: id, findings: [finding] };
    expect(await runtime.result(base)).toEqual({
      accepted: false,
      detail: "missing_discard_receipt",
    });
    // comprovante de outro job também não serve
    const receipt = (jobId: string) =>
      JSON.stringify({
        jobId,
        receiptSha256: "a".repeat(64),
        timestamp: new Date().toISOString(),
        purgedPaths: [],
      });
    expect(
      await runtime.result({ ...base, discardReceipt: receipt("other") }),
    ).toEqual({ accepted: false, detail: "missing_discard_receipt" });
    expect((await jobRow(id)).status).toBe("analyzing");

    expect(
      await runtime.result({ ...base, discardReceipt: receipt(id) }),
    ).toEqual({ accepted: true, detail: "" });
    const again = await runtime.result({
      ...base,
      findings: [finding, { ...finding, fingerprint: "other" }],
      discardReceipt: receipt(id),
    });
    expect(again).toEqual({ accepted: true, detail: "already completed" });
    expect(await findingCount(id)).toBe(1);
    const discards =
      await admin`select count(*)::int as n from audit_events where job_id = ${id} and action = 'job.discard'`;
    expect(discards[0].n).toBe(1);
  });

  test("result is refused before the job reaches scanning/analyzing", async () => {
    const id = await seedJob(localRepo);
    await claim(id);
    const ack = await runtime.result({
      runtimeId: RID,
      jobId: id,
      findings: [],
      discardReceipt: JSON.stringify({
        jobId: id,
        receiptSha256: "b".repeat(64),
        timestamp: new Date().toISOString(),
        purgedPaths: [],
      }),
    });
    expect(ack).toEqual({ accepted: false, detail: "invalid_state claimed" });
    await runtime.fail({ runtimeId: RID, jobId: id, failureCode: "canceled" });
  });

  test("no AI key: the loop claims the job and completes it with scanners only", async () => {
    const id = await seedJob(gitRepo);
    const loop = new WorkerLoop({
      runtime,
      runtimeId: RID,
      pollMs: 60_000,
      concurrency: 1,
      runJob: (job, shutdown) =>
        runJob(job, deps({ analyzer: null, shutdown })),
    });
    await loop.tick();
    for (let i = 0; i < 200 && loop.running > 0; i++) await Bun.sleep(10);
    await loop.stop();

    const row = await jobRow(id);
    expect(row.status).toBe("completed");
    // projeto com .git: identidade pelo HEAD lido sem executar git
    expect(row.commit_sha).toBe(GIT_SHA);
    const codes = await eventCodes(id);
    expect(codes).toContain("analysis_skipped_no_ai_key");
    expect(codes).not.toContain("analyze_started");
    expect(await findingCount(id)).toBe(1);
    expect(existsSync(join(workDir, id))).toBe(false);
  });

  test("a job whose repository is not a local project fails closed at FETCH", async () => {
    const ghRepo = crypto.randomUUID();
    await admin`insert into repositories (id, tenant_id, github_id, full_name, visibility, default_branch)
                values (${ghRepo}, ${tenant}, 42, 'acme/app', 'private', 'main')`;
    const id = await seedJob(ghRepo);
    const job = await claim(id);
    const out = await runJob(job, deps());
    expect(out.failureCode).toBe("fetch_failed");
    expect((await jobRow(id)).failure_code).toBe("fetch_failed");
  });

  test("a custom scope prunes the copy: scanners only see the included paths", async () => {
    const id = await seedJob(localRepo, "S", {
      preset: "custom",
      include: ["src"],
      exclude: [],
    });
    const job = await claim(id);
    const seen: { app?: boolean; pkg?: boolean } = {};
    const out = await runJob(
      job,
      deps({
        scan: async (root, ctx) => {
          seen.app = existsSync(join(root, "src", "app.ts"));
          seen.pkg = existsSync(join(root, "package.json"));
          return okScan(root, ctx);
        },
      }),
    );
    expect(out.status).toBe("completed");
    expect(seen).toEqual({ app: true, pkg: false });
    // o diretório montado continua intacto
    expect(existsSync(join(projectsDir, "demo", "package.json"))).toBe(true);
  });

  test("a scope path missing from the copy fails closed with invalid_scope", async () => {
    const id = await seedJob(localRepo, "S", {
      preset: "custom",
      include: ["does-not-exist"],
      exclude: [],
    });
    const job = await claim(id);
    let scanned = false;
    const out = await runJob(
      job,
      deps({
        scan: async (root, ctx) => {
          scanned = true;
          return okScan(root, ctx);
        },
      }),
    );
    expect(scanned).toBe(false);
    expect(out.failureCode).toBe("invalid_scope");
    const row = await jobRow(id);
    expect(row.status).toBe("failed");
    expect(row.failure_code).toBe("invalid_scope");
    expect(existsSync(join(workDir, id))).toBe(false);
  });

  test("a stored scope that does not parse fails closed with invalid_scope", async () => {
    const id = await seedJob(localRepo, "S", {});
    const job = await claim(id);
    const out = await runJob(job, deps());
    expect(out.failureCode).toBe("invalid_scope");
  });

  test("local commit format is only accepted for local repositories", async () => {
    const ghRepo = crypto.randomUUID();
    await admin`insert into repositories (id, tenant_id, github_id, full_name, visibility, default_branch)
                values (${ghRepo}, ${tenant}, 43, 'acme/other', 'private', 'main')`;
    const id = await seedJob(ghRepo);
    await claim(id);
    expect(
      await runtime.recordCommit({
        runtimeId: RID,
        jobId: id,
        commitSha: `snapshot:${"c".repeat(64)}`,
      }),
    ).toEqual({ accepted: false, detail: "invalid_commit" });
    expect(
      await runtime.recordCommit({
        runtimeId: RID,
        jobId: id,
        commitSha: GIT_SHA,
      }),
    ).toEqual({ accepted: true, detail: "" });
    await runtime.fail({ runtimeId: RID, jobId: id, failureCode: "canceled" });
  });
});
