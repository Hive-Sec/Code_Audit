import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQL } from "bun";
import { loadMigrations, migrateDown, migrateUp } from "../../src/db/migrate";

const url = process.env.TEST_DATABASE_URL;
// O teste apaga o schema public: só roda contra um banco cujo nome contém "test".
const safe = url !== undefined && /\/[^/?]*test[^/?]*(\?|$)/.test(url);
const real = safe ? describe : describe.skip;

const uuid = () => crypto.randomUUID();
// Consultas do Bun.SQL só executam quando aguardadas: embrulha antes do expect.
const fails = (q: PromiseLike<unknown>, re?: RegExp) => {
  const p = (async () => {
    await q;
  })();
  return re ? expect(p).rejects.toThrow(re) : expect(p).rejects.toThrow();
};

describe("migration files", () => {
  test("every migration has a .down.sql and versions are ordered", () => {
    const all = loadMigrations();
    expect(all.length).toBeGreaterThan(0);
    expect(all.map((m) => m.version)).toEqual(
      [...all.map((m) => m.version)].sort(),
    );
    for (const m of all) expect(m.down.trim().length).toBeGreaterThan(0);
  });

  test("a migration without a down file is rejected", () => {
    const dir = mkdtempSync(join(tmpdir(), "mig-"));
    writeFileSync(join(dir, "0001_x.up.sql"), "select 1;");
    expect(() => loadMigrations(dir)).toThrow(/both/);
  });
});

real("migrations against Postgres", () => {
  let db: SQL;

  const reset = async () => {
    await db.unsafe("drop schema public cascade; create schema public;");
  };
  const tables = async () =>
    (
      await db`select table_name from information_schema.tables
               where table_schema = 'public' order by table_name`
    ).map((r: { table_name: string }) => r.table_name);

  beforeAll(async () => {
    db = new SQL(url as string);
    await reset();
  });
  afterAll(async () => {
    await db.close();
  });

  test("up creates the central tables and the referenced ones", async () => {
    await reset();
    expect(await migrateUp(db)).toEqual(loadMigrations().map((m) => m.version));
    expect(await tables()).toEqual(
      expect.arrayContaining([
        "credit_ledger",
        "findings",
        "jobs",
        "repositories",
        "tenants",
        "users",
        "schema_migrations",
      ]),
    );
  });

  test("up is idempotent", async () => {
    expect(await migrateUp(db)).toEqual([]);
  });

  test("down reverts everything and up applies it again", async () => {
    const n = loadMigrations().length;
    expect((await migrateDown(db, n)).length).toBe(n);
    expect(await tables()).toEqual(["schema_migrations"]);
    expect((await migrateUp(db)).length).toBe(n);
    expect(await tables()).toContain("jobs");
  });

  const seed = async () => {
    const tenant = uuid();
    const user = uuid();
    const repo = uuid();
    const job = uuid();
    await db`insert into tenants (id, name) values (${tenant}, 'acme')`;
    await db`insert into users (id, github_id, login) values (${user}, ${Math.floor(Math.random() * 1e9)}, 'dev')`;
    await db`insert into repositories (id, tenant_id, github_id, full_name, visibility, default_branch)
             values (${repo}, ${tenant}, 1, 'acme/app', 'private', 'main')`;
    await db`insert into jobs (id, tenant_id, repository_id, commit_sha, mode, status, scope, band, max_attempts, reserved_credits)
             values (${job}, ${tenant}, ${repo}, 'abc123', 'scan', 'queued', '{"include":[],"exclude":[]}'::jsonb, 'S', 3, 100)`;
    return { tenant, user, repo, job };
  };

  test("jobs rejects an unknown mode and an unknown status", async () => {
    const { tenant, repo } = await seed();
    const bad = (mode: string, status: string) =>
      db`insert into jobs (id, tenant_id, repository_id, commit_sha, mode, status, scope, band, max_attempts, reserved_credits)
         values (${uuid()}, ${tenant}, ${repo}, 'abc', ${mode}, ${status}, '{}'::jsonb, 'S', 3, 1)`;
    await fails(bad("deploy", "queued"));
    await fails(bad("scan", "running"));
  });

  test("jobs: an idempotency key is unique per tenant and user, and at most 64 chars (KAN-95)", async () => {
    const { tenant, user, repo } = await seed();
    const job = (key: string | null, by: string | null = user) =>
      db`insert into jobs (id, tenant_id, repository_id, commit_sha, mode, status, scope, band, max_attempts, reserved_credits, created_by, idempotency_key)
         values (${uuid()}, ${tenant}, ${repo}, 'pending', 'scan', 'draft', '{}'::jsonb, 'small', 3, 0, ${by}, ${key})`;
    await job("k-1");
    await fails(job("k-1"));
    await job(null);
    await job(null);
    await fails(job("x".repeat(65)));
    const other = uuid();
    await db`insert into users (id, github_id, login) values (${other}, ${Math.floor(Math.random() * 1e9)}, 'other')`;
    await job("k-1", other);
  });

  test("jobs has a partial index for the queue", async () => {
    const [row] =
      await db`select indexdef from pg_indexes where indexname = 'jobs_queue_idx'`;
    expect(row.indexdef).toContain("WHERE");
    expect(row.indexdef).toContain("queued");
  });

  test("findings is unique per tenant, job and fingerprint", async () => {
    const { tenant, repo, job } = await seed();
    const insert = () =>
      db`insert into findings (id, tenant_id, job_id, repository_id, fingerprint, source, title, severity, confidence)
         values (${uuid()}, ${tenant}, ${job}, ${repo}, 'fp1', 'gitleaks', 't', 'high', 'high')`;
    await insert();
    await fails(insert());
  });

  test("findings accepts Semgrep as a scanner source", async () => {
    const { tenant, repo, job } = await seed();
    await db`insert into findings (id, tenant_id, job_id, repository_id, fingerprint, source, title, severity, confidence)
      values (${uuid()}, ${tenant}, ${job}, ${repo}, ${uuid()}, 'semgrep', 'tainted eval', 'high', 'medium')`;
  });

  test("findings rejects an unknown source and an unknown confidence", async () => {
    const { tenant, repo, job } = await seed();
    const bad = (source: string, confidence: string) =>
      db`insert into findings (id, tenant_id, job_id, repository_id, fingerprint, source, title, severity, confidence)
         values (${uuid()}, ${tenant}, ${job}, ${repo}, ${uuid()}, ${source}, 't', 'high', ${confidence})`;
    await fails(bad("unknown", "high"));
    await fails(bad("agent", "certain"));
  });

  test("cvss accepts 9.8 and rejects 10.5 (numeric(3,1))", async () => {
    const { tenant, repo, job } = await seed();
    const put = (cvss: number) =>
      db`insert into findings (id, tenant_id, job_id, repository_id, fingerprint, source, title, severity, confidence, cvss)
         values (${uuid()}, ${tenant}, ${job}, ${repo}, ${uuid()}, 'osv', 't', 'high', 'high', ${cvss})`;
    await put(9.8);
    await fails(put(1000.5));
  });

  test("credit_ledger rejects an unknown entry type", async () => {
    const { tenant } = await seed();
    await fails(
      db`insert into credit_ledger (tenant_id, entry_type, amount) values (${tenant}, 'gift', 5)`,
    );
  });

  test("credit_ledger is append-only: update, delete and truncate are blocked", async () => {
    const { tenant } = await seed();
    const [row] =
      await db`insert into credit_ledger (tenant_id, entry_type, amount)
                           values (${tenant}, 'grant', 500) returning id`;
    await fails(
      db`update credit_ledger set amount = 1 where id = ${row.id}`,
      /append-only/,
    );
    await fails(
      db`delete from credit_ledger where id = ${row.id}`,
      /append-only/,
    );
    await fails(db`truncate credit_ledger`, /append-only/);
    const [{ count }] =
      await db`select count(*)::int as count from credit_ledger where id = ${row.id}`;
    expect(count).toBe(1);
  });

  test("users: a local user needs a password, roles are a closed list and local logins are unique (KAN-75)", async () => {
    await db`insert into users (id, login, password_hash) values (${uuid()}, 'local-1', 'h')`;
    const [row] =
      await db`select role, must_change_password, github_id from users where login = 'local-1'`;
    expect(row).toEqual({
      role: "member",
      must_change_password: false,
      github_id: null,
    });
    await fails(db`insert into users (id, login) values (${uuid()}, 'nocred')`);
    await fails(
      db`insert into users (id, login, password_hash, role) values (${uuid()}, 'x-2', 'h', 'owner')`,
    );
    await fails(
      db`insert into users (id, login, password_hash) values (${uuid()}, 'local-1', 'h')`,
    );
    await db`insert into login_attempts (username, ip) values ('local-1', '10.0.0.1')`;
  });

  test("repositories: each source requires its identity and local names are unique per tenant (KAN-95)", async () => {
    const { tenant } = await seed();
    const repo = (
      source: string,
      githubId: number | null,
      local: string | null,
    ) =>
      db`insert into repositories (id, tenant_id, github_id, source, local_name, full_name, visibility, default_branch)
         values (${uuid()}, ${tenant}, ${githubId}, ${source}, ${local}, 'x', 'private', '')`;
    await repo("local", null, "demo");
    await fails(repo("local", null, "demo"));
    await fails(repo("local", null, null));
    await fails(repo("github", null, null));
    await fails(repo("svn", 7, null));
    await repo("github", 7, null);
    const [row] =
      await db`select source from repositories where tenant_id = ${tenant} and github_id = 1`;
    expect(row.source).toBe("github");
  });

  test("tables reference tenants: a foreign tenant id is rejected", async () => {
    await fails(
      db`insert into credit_ledger (tenant_id, entry_type, amount) values (${uuid()}, 'grant', 1)`,
    );
  });
});
