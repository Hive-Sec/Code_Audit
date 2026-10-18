import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { migrateUp } from "../../src/db/migrate";

const url = process.env.TEST_DATABASE_URL;
// Mesma guarda de migrations.test.ts: só roda contra um banco de teste.
const safe = url !== undefined && /\/[^/?]*test[^/?]*(\?|$)/.test(url);
const real = safe ? describe : describe.skip;

const uuid = () => crypto.randomUUID();

// Role própria do teste (não hive_app — nome usado pela PoC D-19 em poc/d19/setup.sql,
// com outra senha; reusar o nome criaria disputa de senha entre os dois testes).
// Não-superusuário: só assim FORCE ROW LEVEL SECURITY (0002_rls) vale de fato — um
// superusuário ignora RLS mesmo com FORCE. A conexão de migração (TEST_DATABASE_URL)
// é superusuário só para DDL; os testes de isolamento rodam nesta segunda conexão.
const APP_ROLE = "hive_app_rls_test";
const appUrl = (adminUrl: string) => {
  const u = new URL(adminUrl);
  u.username = APP_ROLE;
  u.password = APP_ROLE;
  return u.toString();
};

real("RLS por tenant (KAN-41, T-07)", () => {
  let admin: SQL;
  let app: SQL;
  const tenantA = uuid();
  const tenantB = uuid();
  const repo = uuid();
  const jobA = uuid();
  const jobB = uuid();

  // true = SET LOCAL: vale só até o fim da transação, igual ao TenantTx.run.
  const setTenant = (db: SQL, tenantId: string | null) =>
    db`select set_config('app.tenant_id', ${tenantId ?? ""}, true)`;

  beforeAll(async () => {
    admin = new SQL(url as string);
    await admin.unsafe(
      "drop schema if exists public cascade; create schema public;",
    );
    await migrateUp(admin as unknown as Parameters<typeof migrateUp>[0]);

    await admin.unsafe(`
      do $$
      begin
        if not exists (select from pg_roles where rolname = '${APP_ROLE}') then
          create role ${APP_ROLE} login nosuperuser nobypassrls;
        end if;
      end $$;
      alter role ${APP_ROLE} with password '${APP_ROLE}';
      grant usage on schema public to ${APP_ROLE};
      grant select, insert, update, delete on
        tenants, users, repositories, jobs, findings, credit_ledger to ${APP_ROLE};
    `);

    await admin`insert into tenants (id, name) values (${tenantA}, 'a'), (${tenantB}, 'b')`;
    await admin`insert into repositories (id, tenant_id, github_id, full_name, visibility, default_branch)
                values (${repo}, ${tenantA}, 1, 'a/app', 'private', 'main')`;
    await admin`insert into jobs (id, tenant_id, repository_id, commit_sha, mode, status, scope, band, max_attempts, reserved_credits)
                values (${jobA}, ${tenantA}, ${repo}, 'sha', 'scan', 'queued', '{}'::jsonb, 'S', 3, 1)`;
    await admin`insert into jobs (id, tenant_id, repository_id, commit_sha, mode, status, scope, band, max_attempts, reserved_credits)
                values (${jobB}, ${tenantB}, ${repo}, 'sha', 'scan', 'queued', '{}'::jsonb, 'S', 3, 1)`;

    app = new SQL(appUrl(url as string));
  });

  afterAll(async () => {
    await app.close();
    await admin.close();
  });

  test("without SET LOCAL, no job is returned at all", async () => {
    await app.begin(async (tx) => {
      const rows = await tx`select id from jobs`;
      expect(rows).toEqual([]);
    });
  });

  test("tenant A reads only its own job, never tenant B's", async () => {
    await app.begin(async (tx) => {
      await setTenant(tx as unknown as SQL, tenantA);
      const rows: { id: string }[] = await tx`select id from jobs`;
      expect(rows.map((r) => r.id)).toEqual([jobA]);
    });
  });

  test("tenant A cannot insert a job under tenant B's id", async () => {
    await expect(
      app.begin(async (tx) => {
        await setTenant(tx as unknown as SQL, tenantA);
        await tx`insert into jobs (id, tenant_id, repository_id, commit_sha, mode, status, scope, band, max_attempts, reserved_credits)
                 values (${uuid()}, ${tenantB}, ${repo}, 'sha', 'scan', 'queued', '{}'::jsonb, 'S', 3, 1)`;
      }),
    ).rejects.toThrow();
  });

  test("set_config does not leak across transactions on the same connection", async () => {
    await app.begin(async (tx) => {
      await setTenant(tx as unknown as SQL, tenantA);
      await tx`select 1`;
    });
    await app.begin(async (tx) => {
      const rows = await tx`select id from jobs`;
      expect(rows).toEqual([]);
    });
  });
});
