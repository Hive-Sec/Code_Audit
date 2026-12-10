import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQL } from "bun";
import type { Kysely } from "kysely";
import {
  DevSeedRefused,
  SEED_PROJECT,
  assertDevDatabaseUrl,
  runDevSeed,
} from "../../scripts/dev-seed";
import { loadConfig } from "../../src/app/config/config";
import type { Database } from "../../src/app/database/database";
import { FAKE_EVIDENCE_MASTER_KEY } from "../helpers/fake-secrets";
import {
  appRoleUrl,
  createAppDb,
  resetSchemaWithAppRole,
} from "../helpers/rls-role";

// KAN-16 fase C (docs/console-spec.md §8): `bun run dev:seed`.

const SCRIPT = join(import.meta.dir, "..", "..", "scripts", "dev-seed.ts");

function withDatabaseName(url: string, name: string): string {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

describe("dev:seed database guard (pure)", () => {
  test("accepts database names containing dev or test", () => {
    expect(assertDevDatabaseUrl("postgres://u:p@h:5432/hive_dev")).toBe(
      "hive_dev",
    );
    expect(assertDevDatabaseUrl("postgresql://h/hive_TEST?sslmode=off")).toBe(
      "hive_TEST",
    );
  });

  test("refuses other names, missing names and non-postgres URLs", () => {
    for (const bad of [
      undefined,
      "",
      "postgres://u:p@h:5432/hive",
      "postgres://u:p@h:5432/production",
      "postgres://dev-host:5432/hive",
      "postgres://u:p@h:5432/",
      "mysql://h/hive_dev",
      "not a url",
    ]) {
      expect(() => assertDevDatabaseUrl(bad)).toThrow(DevSeedRefused);
    }
  });
});

const url = process.env.TEST_DATABASE_URL;
const safe = url !== undefined && /\/[^/?]*test[^/?]*(\?|$)/.test(url);
const real = safe ? describe : describe.skip;

real("dev:seed against Postgres", () => {
  let raw: SQL;
  let db: Kysely<Database>;
  let projectsDir: string;

  beforeAll(async () => {
    await resetSchemaWithAppRole(url as string);
    raw = new SQL(url as string);
    db = createAppDb(url as string);
    projectsDir = mkdtempSync(join(tmpdir(), "hive-seed-projects-"));
  });

  afterAll(async () => {
    await db?.destroy();
    await raw?.close();
    rmSync(projectsDir, { recursive: true, force: true });
  });

  test("refuses to run when the database name has neither dev nor test", async () => {
    const proc = Bun.spawn(["bun", SCRIPT], {
      env: {
        ...process.env,
        DATABASE_URL: withDatabaseName(url as string, "hive_production"),
        EVIDENCE_MASTER_KEY: FAKE_EVIDENCE_MASTER_KEY,
        HIVE_PROJECTS_DIR: projectsDir,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const code = await proc.exited;
    const stderr = await new Response(proc.stderr).text();
    expect(code).toBe(2);
    expect(stderr).toContain("must contain 'dev' or 'test'");
    // Nada foi criado: nem projeto, nem linha no banco de teste.
    expect(readdirSync(projectsDir)).toEqual([]);
    expect(Number((await raw`select count(*)::int as n from jobs`)[0].n)).toBe(
      0,
    );
  });

  test("seeds the project and jobs in draft, queued, completed and failed, idempotently", async () => {
    const config = loadConfig({
      DATABASE_URL: appRoleUrl(url as string),
      EVIDENCE_MASTER_KEY: FAKE_EVIDENCE_MASTER_KEY,
      HIVE_PROJECTS_DIR: projectsDir,
      HIVE_ADMIN_PASSWORD: "Dev-Seed-Admin-Secret-77",
    });
    const first = await runDevSeed(db, config);
    expect(first.projectCreated).toBe(true);
    expect(readdirSync(projectsDir)).toEqual([SEED_PROJECT]);
    expect(first.jobs.map((j) => [j.key, j.status, j.created])).toEqual([
      ["completed", "completed", true],
      ["failed", "failed", true],
      ["draft", "draft", true],
      ["queued", "queued", true],
    ]);

    const rows =
      (await raw`select id, status, failure_code, commit_sha from jobs`) as {
        id: string;
        status: string;
        failure_code: string | null;
        commit_sha: string;
      }[];
    const byId = new Map(rows.map((r) => [r.id, r]));
    const completed = first.jobs[0]?.id as string;
    const failed = first.jobs[1]?.id as string;
    expect(byId.get(completed)?.status).toBe("completed");
    expect(byId.get(completed)?.commit_sha).toMatch(/^snapshot:[0-9a-f]{64}$/);
    expect(byId.get(failed)?.failure_code).toBe("scanner_failed");
    const findings =
      await raw`select count(*)::int as n from findings where job_id = ${completed}`;
    expect(Number(findings[0].n)).toBe(2);
    const events =
      await raw`select count(*)::int as n from job_events where job_id = ${completed}`;
    expect(Number(events[0].n)).toBeGreaterThan(0);
    const audit =
      await raw`select count(*)::int as n from audit_events where action = 'job.create'`;
    expect(Number(audit[0].n)).toBe(4);

    const again = await runDevSeed(db, config);
    expect(again.projectCreated).toBe(false);
    expect(again.jobs.every((j) => !j.created)).toBe(true);
    expect(again.jobs.map((j) => j.id)).toEqual(first.jobs.map((j) => j.id));
    expect(Number((await raw`select count(*)::int as n from jobs`)[0].n)).toBe(
      4,
    );
  });
});
