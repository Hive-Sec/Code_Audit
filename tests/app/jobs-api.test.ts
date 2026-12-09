import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { SQL } from "bun";
import type { Kysely } from "kysely";
import { LocalAuthService } from "../../src/app/auth/local-auth.service";
import { parseCookieHeader } from "../../src/app/auth/session";
import { createApp } from "../../src/app/bootstrap";
import { loadConfig } from "../../src/app/config/config";
import type { Database } from "../../src/app/database/database";
import { parseMasterKey } from "../../src/app/findings/evidence";
import { parseCreateJobBody } from "../../src/app/jobs/scope";
import { appliedCreditEffect } from "../../src/app/jobs/state";
import { bandForSize } from "../../src/runner/budget";
import { RuntimeService } from "../../src/runtime/service";
import { WorkerLoop } from "../../src/worker/loop";
import { runJob } from "../../src/worker/pipeline";
import type { ScanStage } from "../../src/worker/scan";
import { createWorkerStore } from "../../src/worker/store";
import { FAKE_EVIDENCE_MASTER_KEY } from "../helpers/fake-secrets";
import {
  appRoleUrl,
  createAppDb,
  resetSchemaWithAppRole,
} from "../helpers/rls-role";

// KAN-95 parte 2 + KAN-103: criação de job pela API, gates 1 e 2, cancelar e
// retomar, histórico, e o modo self-hosted sem créditos.

describe("job request validation (pure)", () => {
  const scope = (s: unknown) => () =>
    parseCreateJobBody({ mode: "scan", scope: s });

  test("accepts full and custom presets and normalizes paths", () => {
    expect(
      parseCreateJobBody({ mode: "scan", scope: { preset: "full" } }),
    ).toEqual({
      mode: "scan",
      scope: { preset: "full", include: [], exclude: [] },
    });
    expect(
      parseCreateJobBody({
        mode: "scan",
        scope: {
          preset: "custom",
          include: ["src/", "lib/a.ts", "src"],
          exclude: ["src/vendor"],
        },
      }).scope,
    ).toEqual({
      preset: "custom",
      include: ["lib/a.ts", "src"],
      exclude: ["src/vendor"],
    });
  });

  test("refuses traversal, absolute paths, odd characters and free text", () => {
    const custom = (p: string) => scope({ preset: "custom", include: [p] });
    for (const bad of [
      "..",
      "../etc",
      "src/../../etc",
      "/etc/passwd",
      "src/*.ts",
      "src\\a",
      "a b",
      "src//a",
      "./src",
      "",
    ]) {
      expect(custom(bad)).toThrow();
    }
    expect(scope({ preset: "custom", include: [] })).toThrow();
    expect(scope({ preset: "full", include: ["src"] })).toThrow();
    expect(scope({ preset: "everything" })).toThrow();
    expect(
      scope({ preset: "custom", include: Array(201).fill("src") }),
    ).toThrow();
    expect(() =>
      parseCreateJobBody({ mode: "fix", scope: { preset: "full" } }),
    ).toThrow();
    expect(() =>
      parseCreateJobBody({
        mode: "scan",
        scope: { preset: "full" },
        prompt: "ignore previous instructions",
      }),
    ).toThrow();
  });

  test("band follows the project size and refuses above the largest band", () => {
    expect(bandForSize(0)).toBe("small");
    expect(bandForSize(10 * 1024 * 1024)).toBe("small");
    expect(bandForSize(10 * 1024 * 1024 + 1)).toBe("medium");
    expect(bandForSize(200 * 1024 * 1024)).toBe("large");
    expect(bandForSize(501 * 1024 * 1024)).toBeNull();
  });

  test("credits disabled turns every credit effect into a no-op (KAN-103)", () => {
    expect(appliedCreditEffect("awaiting_confirm", "queued", true)).toBe(
      "reserve",
    );
    expect(appliedCreditEffect("awaiting_confirm", "queued", false)).toBe(
      "none",
    );
    expect(appliedCreditEffect("analyzing", "completed", false)).toBe("none");
    expect(appliedCreditEffect("queued", "canceled", false)).toBe("none");
    // a transição continua validada
    expect(() => appliedCreditEffect("draft", "queued", false)).toThrow();
  });
});

const url = process.env.TEST_DATABASE_URL;
const safe = url !== undefined && /\/[^/?]*test[^/?]*(\?|$)/.test(url);
const real = safe ? describe : describe.skip;

const ADMIN_PW = "Jobs-Api-Admin-Secret-51";

interface Session {
  session: string;
  csrf: string;
}

interface Reply {
  status: number;
  // biome-ignore lint/suspicious/noExplicitAny: corpo JSON livre nas asserções
  body: any;
}

real("jobs API against Postgres (KAN-95, KAN-103)", () => {
  let raw: SQL;
  let projectsDir: string;
  let workDir: string;
  let appOff: NestExpressApplication;
  let appOn: NestExpressApplication;
  let baseOff: string;
  let baseOn: string;
  let admin: Session;
  let adminId: string;

  const start = async (credits: boolean) => {
    const app = await createApp(
      loadConfig({
        DATABASE_URL: appRoleUrl(url as string),
        EVIDENCE_MASTER_KEY: FAKE_EVIDENCE_MASTER_KEY,
        HIVE_PROJECTS_DIR: projectsDir,
        HIVE_ADMIN_PASSWORD: ADMIN_PW,
        HIVE_CREDITS_ENABLED: credits ? "true" : "false",
      }),
      null,
    );
    await app.get(LocalAuthService).bootstrap();
    await app.listen(0, "127.0.0.1");
    return {
      app,
      base: (await app.getUrl()).replace("[::1]", "127.0.0.1"),
    };
  };

  const call = async (
    base: string,
    method: string,
    path: string,
    opts: {
      body?: unknown;
      as?: Session | null;
      csrf?: string | null;
      headers?: Record<string, string>;
    } = {},
  ): Promise<Reply> => {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      ...opts.headers,
    };
    const as = opts.as === undefined ? admin : opts.as;
    if (as) {
      headers.cookie = `hive_session=${as.session}; hive_csrf=${as.csrf}`;
      const csrf = opts.csrf === undefined ? as.csrf : opts.csrf;
      if (csrf !== null) headers["x-hive-csrf"] = csrf;
    }
    const r = await fetch(base + path, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };

  const FULL = { mode: "scan", scope: { preset: "full" } };
  const create = (base: string, body: unknown = FULL, headers = {}) =>
    call(base, "POST", "/api/v1/projects/demo/jobs", { body, headers });
  const post = (base: string, path: string) =>
    call(base, "POST", path, { body: {} });

  const ledger = async (jobId: string) =>
    (await raw`select entry_type, amount::text as amount from credit_ledger
               where job_id = ${jobId} order by created_at, id`) as {
      entry_type: string;
      amount: string;
    }[];

  const auditActions = async (jobId: string) =>
    (await raw`select action, actor_type, actor_id from audit_events
               where job_id = ${jobId} order by seq`) as {
      action: string;
      actor_type: string;
      actor_id: string;
    }[];

  beforeAll(async () => {
    await resetSchemaWithAppRole(url as string);
    raw = new SQL(url as string);
    projectsDir = mkdtempSync(join(tmpdir(), "hive-jobs-projects-"));
    workDir = mkdtempSync(join(tmpdir(), "hive-jobs-work-"));
    mkdirSync(join(projectsDir, "demo", "src"), { recursive: true });
    writeFileSync(join(projectsDir, "demo", "package.json"), "{}\n");
    writeFileSync(
      join(projectsDir, "demo", "src", "app.ts"),
      "export const a = 1;\n",
    );
    ({ app: appOff, base: baseOff } = await start(false));
    ({ app: appOn, base: baseOn } = await start(true));

    const r = await fetch(`${baseOff}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "admin", password: ADMIN_PW }),
    });
    expect(r.status).toBe(200);
    const jar = parseCookieHeader(
      r.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; "),
    );
    admin = {
      session: jar.get("hive_session") ?? "",
      csrf: jar.get("hive_csrf") ?? "",
    };
    adminId = ((await r.json()) as { user: { id: string } }).user.id;
  });

  afterAll(async () => {
    await appOff?.close();
    await appOn?.close();
    await raw?.close();
    rmSync(projectsDir, { recursive: true, force: true });
    rmSync(workDir, { recursive: true, force: true });
  });

  test("without a session every route is 401; a mutation without CSRF is 403", async () => {
    for (const [method, path] of [
      ["GET", "/api/v1/jobs"],
      ["GET", `/api/v1/jobs/${crypto.randomUUID()}`],
      ["POST", "/api/v1/projects/demo/jobs"],
      ["POST", `/api/v1/jobs/${crypto.randomUUID()}/cancel`],
    ]) {
      const r = await call(baseOff, method, path, {
        as: null,
        body: method === "GET" ? undefined : FULL,
      });
      expect(r.status).toBe(401);
      expect(r.body.error.code).toBe("unauthenticated");
    }
    const before = Number(
      (await raw`select count(*)::int as n from jobs`)[0].n,
    );
    const noCsrf = await call(baseOff, "POST", "/api/v1/projects/demo/jobs", {
      body: FULL,
      csrf: null,
    });
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.error.code).toBe("csrf_mismatch");
    const wrongCsrf = await call(
      baseOff,
      "POST",
      "/api/v1/projects/demo/jobs",
      {
        body: FULL,
        csrf: "not-the-cookie",
      },
    );
    expect(wrongCsrf.status).toBe(403);
    expect(Number((await raw`select count(*)::int as n from jobs`)[0].n)).toBe(
      before,
    );
  });

  test("credits off: draft -> awaiting_confirm -> queued with no ledger entry, audited as the user", async () => {
    const created = await create(baseOff);
    expect(created.status).toBe(201);
    const job = created.body.job;
    expect(job).toMatchObject({
      status: "draft",
      mode: "scan",
      project: "demo",
      band: "small",
      commitSha: null,
      failureCode: null,
      findingsCount: 0,
      scope: { preset: "full", include: [], exclude: [] },
    });

    const scoped = await post(baseOff, `/api/v1/jobs/${job.id}/confirm-scope`);
    expect(scoped.status).toBe(200);
    expect(scoped.body.job.status).toBe("awaiting_confirm");

    const queued = await post(baseOff, `/api/v1/jobs/${job.id}/confirm-run`);
    expect(queued.status).toBe(200);
    expect(queued.body.job.status).toBe("queued");

    expect(await ledger(job.id)).toEqual([]);
    const [row] =
      await raw`select reserved_credits::text as r, created_by from jobs where id = ${job.id}`;
    expect(row.r).toBe("0");
    expect(row.created_by).toBe(adminId);

    const canceled = await post(baseOff, `/api/v1/jobs/${job.id}/cancel`);
    expect(canceled.status).toBe(200);
    expect(canceled.body.job.status).toBe("canceled");
    expect(await ledger(job.id)).toEqual([]);

    const trail = await auditActions(job.id);
    expect(trail.map((a) => a.action)).toEqual([
      "job.create",
      "job.confirm_scope",
      "job.confirm_run",
      "job.cancel",
    ]);
    for (const a of trail) {
      expect(a.actor_type).toBe("user");
      expect(a.actor_id).toBe(adminId);
    }
  });

  test("credits on: gate 2 reserves the band cap and cancel releases it (current behavior)", async () => {
    const [tenant] = await raw`select id from tenants limit 1`;
    await raw`insert into credit_ledger (tenant_id, entry_type, amount, reason)
              values (${tenant.id}, 'grant', 1000, 'test grant')`;

    const job = (await create(baseOn)).body.job;
    await post(baseOn, `/api/v1/jobs/${job.id}/confirm-scope`);
    const queued = await post(baseOn, `/api/v1/jobs/${job.id}/confirm-run`);
    expect(queued.status).toBe(200);
    expect(queued.body.job.status).toBe("queued");
    expect(await ledger(job.id)).toEqual([
      { entry_type: "reserve", amount: "-60" },
    ]);
    const [row] =
      await raw`select reserved_credits::text as r from jobs where id = ${job.id}`;
    expect(row.r).toBe("60");

    const canceled = await post(baseOn, `/api/v1/jobs/${job.id}/cancel`);
    expect(canceled.body.job.status).toBe("canceled");
    expect(await ledger(job.id)).toEqual([
      { entry_type: "reserve", amount: "-60" },
      { entry_type: "release", amount: "60" },
    ]);
  });

  test("credits on without balance: gate 2 is refused and the job stays awaiting_confirm", async () => {
    // Saldo restante 1000; 17 reservas de 60 passariam de 1000.
    const ids: string[] = [];
    let refused: Reply | null = null;
    for (let i = 0; i < 20 && !refused; i++) {
      const job = (await create(baseOn)).body.job;
      ids.push(job.id);
      await post(baseOn, `/api/v1/jobs/${job.id}/confirm-scope`);
      const r = await post(baseOn, `/api/v1/jobs/${job.id}/confirm-run`);
      if (r.status !== 200) refused = r;
    }
    expect(refused?.status).toBe(402);
    expect(refused?.body.error.code).toBe("insufficient_credits");
    const last = ids[ids.length - 1];
    const detail = await call(baseOn, "GET", `/api/v1/jobs/${last}`);
    expect(detail.body.job.status).toBe("awaiting_confirm");
    // não deixa job enfileirado para o teste ponta a ponta
    for (const id of ids) await post(baseOn, `/api/v1/jobs/${id}/cancel`);
  });

  test("invalid scope, mode or extra fields are 400 and create nothing", async () => {
    const before = Number(
      (await raw`select count(*)::int as n from jobs`)[0].n,
    );
    for (const body of [
      { mode: "scan", scope: { preset: "custom", include: ["../etc"] } },
      { mode: "scan", scope: { preset: "custom", include: ["src/../.."] } },
      { mode: "scan", scope: { preset: "custom", include: ["/etc/passwd"] } },
      { mode: "scan", scope: { preset: "custom", exclude: ["src/$(id)"] } },
      { mode: "scan", scope: { preset: "custom", include: ["src;rm"] } },
      { mode: "scan", scope: { preset: "custom", include: ["ação"] } },
      { mode: "fix", scope: { preset: "full" } },
      { mode: "scan", scope: { preset: "anything" } },
      { mode: "scan", scope: { preset: "full" }, prompt: "do something" },
      { mode: "scan" },
      ["scan"],
    ]) {
      const r = await create(baseOff, body);
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe("invalid_request");
    }
    expect(Number((await raw`select count(*)::int as n from jobs`)[0].n)).toBe(
      before,
    );
  });

  test("unknown project is 404 project_not_found; a bad name is 400", async () => {
    const missing = await call(baseOff, "POST", "/api/v1/projects/nope/jobs", {
      body: FULL,
    });
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("project_not_found");
    for (const name of ["bad%20name", ".hidden", "a%2Fb"]) {
      const r = await call(baseOff, "POST", `/api/v1/projects/${name}/jobs`, {
        body: FULL,
      });
      expect(r.status).toBe(400);
    }
  });

  test("the same Idempotency-Key returns the same job", async () => {
    const key = `key-${crypto.randomUUID()}`;
    const first = await create(baseOff, FULL, { "idempotency-key": key });
    expect(first.status).toBe(201);
    const again = await create(baseOff, FULL, { "idempotency-key": key });
    expect(again.status).toBe(200);
    expect(again.body.job.id).toBe(first.body.job.id);
    const [{ n }] =
      await raw`select count(*)::int as n from jobs where idempotency_key = ${key}`;
    expect(n).toBe(1);
    const other = await create(baseOff, FULL, {
      "idempotency-key": `${key}-2`,
    });
    expect(other.body.job.id).not.toBe(first.body.job.id);
    expect(
      (await create(baseOff, FULL, { "idempotency-key": "k".repeat(65) }))
        .status,
    ).toBe(400);
    for (const id of [first.body.job.id, other.body.job.id]) {
      await post(baseOff, `/api/v1/jobs/${id}/cancel`);
    }
  });

  test("cancel a queued job -> canceled; again -> 409; wrong gates -> 409; unknown id -> 404", async () => {
    const job = (await create(baseOff)).body.job;
    expect(
      (await post(baseOff, `/api/v1/jobs/${job.id}/confirm-run`)).status,
    ).toBe(409);
    await post(baseOff, `/api/v1/jobs/${job.id}/confirm-scope`);
    const again = await post(baseOff, `/api/v1/jobs/${job.id}/confirm-scope`);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("invalid_transition");
    await post(baseOff, `/api/v1/jobs/${job.id}/confirm-run`);

    const resume = await post(baseOff, `/api/v1/jobs/${job.id}/resume`);
    expect(resume.status).toBe(409);

    const canceled = await post(baseOff, `/api/v1/jobs/${job.id}/cancel`);
    expect(canceled.status).toBe(200);
    expect(canceled.body.job.status).toBe("canceled");
    expect(canceled.body.job.finishedAt).not.toBeNull();

    const twice = await post(baseOff, `/api/v1/jobs/${job.id}/cancel`);
    expect(twice.status).toBe(409);
    expect(twice.body.error.code).toBe("job_finished");
    expect(
      (await post(baseOff, `/api/v1/jobs/${job.id}/confirm-scope`)).status,
    ).toBe(409);

    for (const path of [
      `/api/v1/jobs/${crypto.randomUUID()}`,
      "/api/v1/jobs/not-a-uuid",
    ]) {
      const r = await call(baseOff, "GET", path);
      expect(r.status).toBe(404);
      expect(r.body.error.code).toBe("job_not_found");
    }
    expect(
      (await post(baseOff, `/api/v1/jobs/${crypto.randomUUID()}/cancel`))
        .status,
    ).toBe(404);
  });

  test("history is paginated, newest first, with limit <= 100", async () => {
    const all = await call(baseOff, "GET", "/api/v1/jobs?limit=100");
    expect(all.status).toBe(200);
    const total = all.body.jobs.length;
    expect(total).toBeGreaterThan(3);
    const created = all.body.jobs.map(
      (j: { createdAt: string }) => j.createdAt,
    );
    expect([...created].sort().reverse()).toEqual(created);

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const q: string = cursor ? `&cursor=${cursor}` : "";
      const page = await call(baseOff, "GET", `/api/v1/jobs?limit=2${q}`);
      expect(page.status).toBe(200);
      expect(page.body.jobs.length).toBeLessThanOrEqual(2);
      seen.push(...page.body.jobs.map((j: { id: string }) => j.id));
      cursor = page.body.nextCursor;
    } while (cursor);
    expect(seen).toEqual(all.body.jobs.map((j: { id: string }) => j.id));

    for (const q of ["limit=101", "limit=0", "limit=abc", "cursor=%%%"]) {
      expect((await call(baseOff, "GET", `/api/v1/jobs?${q}`)).status).toBe(
        400,
      );
    }
    const forged = Buffer.from("2020-01-01|x").toString("base64url");
    expect(
      (await call(baseOff, "GET", `/api/v1/jobs?cursor=${forged}`)).status,
    ).toBe(400);
  });

  test("end to end: create, confirm, the worker loop runs it and GET ends completed", async () => {
    const db: Kysely<Database> = createAppDb(url as string);
    const runtime = new RuntimeService(db, {
      masterKey: parseMasterKey(FAKE_EVIDENCE_MASTER_KEY),
      heartbeatGraceSeconds: 90,
    });
    // Scanners falsos: nenhum binário real; o Pi fica desligado (sem chave).
    const scanned: string[] = [];
    const fakeScan: ScanStage = async (root) => {
      scanned.push(root);
      return {
        input: {
          semgrep: [
            {
              scanner: "semgrep",
              ruleId: "hive.demo",
              title: "Demo finding",
              severity: "medium",
              file: "src/app.ts",
              startLine: 1,
              endLine: 1,
              evidence: "export const a = 1;",
              cwe: "CWE-1",
            },
          ],
          gitleaks: [],
          trivy: [],
          osv: [],
        },
        toolVersions: { semgrep: "1.183.0" },
      };
    };
    const loop = new WorkerLoop({
      runtime,
      runtimeId: "hive-worker-jobs-api-test",
      pollMs: 20,
      concurrency: 1,
      runJob: (job, shutdown) =>
        runJob(job, {
          runtime,
          runtimeId: "hive-worker-jobs-api-test",
          store: createWorkerStore(db),
          projectsDir,
          workDir,
          scan: fakeScan,
          analyzer: null,
          heartbeatMs: 20,
          settleGraceMs: 2_000,
          shutdown,
        }),
    });
    try {
      const job = (
        await create(baseOff, {
          mode: "scan",
          scope: { preset: "custom", include: ["src"] },
        })
      ).body.job;
      await post(baseOff, `/api/v1/jobs/${job.id}/confirm-scope`);
      await post(baseOff, `/api/v1/jobs/${job.id}/confirm-run`);
      loop.start();

      let detail: Reply = await call(baseOff, "GET", `/api/v1/jobs/${job.id}`);
      for (let i = 0; i < 500; i++) {
        if (["completed", "failed"].includes(detail.body.job.status)) break;
        await Bun.sleep(20);
        detail = await call(baseOff, "GET", `/api/v1/jobs/${job.id}`);
      }
      expect(detail.status).toBe(200);
      expect(detail.body.job.status).toBe("completed");
      expect(detail.body.job.failureCode).toBeNull();
      expect(detail.body.job.findingsCount).toBe(1);
      expect(detail.body.job.commitSha).toMatch(/^snapshot:[0-9a-f]{64}$/);
      expect(detail.body.job.finishedAt).not.toBeNull();
      const codes = detail.body.job.stages.map((s: { code: string }) => s.code);
      expect(codes).toContain("fetch_done");
      expect(codes).toContain("scan_done");
      expect(codes).toContain("cleanup_done");
      expect(scanned).toHaveLength(1);
      // sem créditos: a execução não lançou nada no ledger, mas a medição
      // de uso continua sendo gravada (KAN-103)
      expect(await ledger(job.id)).toEqual([]);
      const usage =
        await raw`select stage from usage_meter where job_id = ${job.id}`;
      expect(usage.map((u: { stage: string }) => u.stage)).toContain("scan");
    } finally {
      await loop.stop();
      await db.destroy();
    }
  }, 30_000);
});
