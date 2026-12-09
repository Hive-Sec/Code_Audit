// KAN-95: projeto local no banco (0014). O repositório local é identificado
// pelo nome do subdiretório de HIVE_PROJECTS_DIR dentro do tenant; não tem
// identidade GitHub. Roda dentro do TenantTx (RLS por transação).
import type { Transaction } from "kysely";
import type { Database } from "../database/database";
import { PROJECT_NAME, ProjectError } from "./projects";

/**
 * Garante a linha de `repositories` do projeto local e devolve o id.
 * Idempotente: o mesmo nome no mesmo tenant devolve sempre o mesmo id.
 */
export async function upsertLocalRepository(
  trx: Transaction<Database>,
  tenantId: string,
  name: string,
): Promise<string> {
  if (!PROJECT_NAME.test(name) || name === "." || name === "..") {
    throw new ProjectError("invalid_project_name", "invalid project name");
  }
  const row = await trx
    .insertInto("repositories")
    .values({
      id: crypto.randomUUID(),
      tenant_id: tenantId,
      github_id: null,
      source: "local",
      local_name: name,
      full_name: name,
      visibility: "private",
      default_branch: "",
    })
    .onConflict((oc) =>
      oc
        .columns(["tenant_id", "local_name"])
        .where("source", "=", "local")
        // no-op que devolve a linha existente no `returning`
        .doUpdateSet((eb) => ({ local_name: eb.ref("excluded.local_name") })),
    )
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

export interface JobSource {
  source: "github" | "local";
  localName: string | null;
  fullName: string;
}

/** Origem do repositório de um job, com filtro de tenant explícito além da RLS. */
export async function jobSource(
  trx: Transaction<Database>,
  tenantId: string,
  jobId: string,
): Promise<JobSource | null> {
  const row = await trx
    .selectFrom("jobs")
    .innerJoin("repositories", "repositories.id", "jobs.repository_id")
    .select([
      "repositories.source",
      "repositories.local_name",
      "repositories.full_name",
      "repositories.tenant_id as repo_tenant",
    ])
    .where("jobs.id", "=", jobId)
    .where("jobs.tenant_id", "=", tenantId)
    .executeTakeFirst();
  // Coerência tenant–job–repositório: a FK não a impõe (AGENTS.md §5).
  if (!row || row.repo_tenant !== tenantId) return null;
  return {
    source: row.source,
    localName: row.local_name,
    fullName: row.full_name,
  };
}
