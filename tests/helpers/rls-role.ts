// Role de app sem BYPASSRLS para os testes de persistência exercitarem a RLS
// de verdade. O mesmo problema que tests/db/rls.test.ts (KAN-41, T-07) já
// evitava: TEST_DATABASE_URL conecta como superusuário (postgres), e
// superusuário ignora toda RLS mesmo com FORCE ROW LEVEL SECURITY (0002) —
// um teste que só olha o resultado via TenantTx(admin) nunca pega um
// `select`/`update` sem filtro de tenant_id (visto no KAN-50: engageKillSwitch
// cancelou job de outro tenant porque a query confiava só na RLS). Qualquer
// teste que use TenantTx para validar isolamento por tenant deve montar o
// TenantTx sobre `appDb(url)`, não sobre a conexão de `TEST_DATABASE_URL`.
import { SQL } from "bun";
import { createDb } from "../../src/app/database/database";
import { migrateUp } from "../../src/db/migrate";

// Nome próprio deste helper — não "hive_app" (reservado à PoC de D-19 em
// poc/d19/setup.sql, senha diferente) e não "hive_app_rls_test" (já usado por
// tests/db/rls.test.ts sobre conexão raw; aqui a conexão é via Kysely/pg).
export const APP_ROLE = "hive_app_kysely_rls_test";

/** URL da mesma base, autenticando como a role de app em vez do superusuário. */
export function appRoleUrl(adminUrl: string): string {
  const u = new URL(adminUrl);
  u.username = APP_ROLE;
  u.password = APP_ROLE;
  return u.toString();
}

/**
 * Derruba e recria o schema `public`, migra, e garante a role de app (login,
 * sem superusuário, sem BYPASSRLS) com grant em toda tabela e sequência —
 * para não precisar listar tabela por tabela a cada migração nova.
 */
export async function resetSchemaWithAppRole(adminUrl: string): Promise<void> {
  const admin = new SQL(adminUrl);
  try {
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
      grant select, insert, update, delete on all tables in schema public to ${APP_ROLE};
      grant usage, select on all sequences in schema public to ${APP_ROLE};
    `);
  } finally {
    await admin.close();
  }
}

/** `createDb` já autenticado como a role de app, pronto para `new TenantTx(...)`. */
export function createAppDb(adminUrl: string) {
  return createDb(appRoleUrl(adminUrl));
}
