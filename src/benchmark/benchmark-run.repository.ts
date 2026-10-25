// KAN-91: grava o resultado do benchmark junto da versão que o produziu, e
// relê a execução mais recente de uma skill para comparar contra a nova
// (regression.ts faz a comparação; isto só persiste e busca).
import type { Kysely } from "kysely";
import type { Database } from "../app/database/database";
import type { BenchmarkRun } from "./regression";

/** Grava o resultado desta versão. Uma linha por execução — nunca sobrescreve a anterior. */
export async function recordBenchmarkRun(
  db: Kysely<Database>,
  run: BenchmarkRun,
): Promise<void> {
  await db
    .insertInto("skill_benchmark_runs")
    .values({
      skill_id: run.skillId,
      version: run.version,
      precision_score: run.precision,
      recall_score: run.recall,
      total_tokens: run.totalTokens.toString(),
      cost_cents: run.costCents,
    })
    .execute();
}

/**
 * Execução mais recente da skill, gravada antes desta chamada — a base de
 * comparação da próxima troca de versão. `undefined` na primeira execução
 * da skill (nada para comparar; não é regressão, é o início da série).
 */
export async function latestBenchmarkRun(
  db: Kysely<Database>,
  skillId: string,
): Promise<BenchmarkRun | undefined> {
  const row = await db
    .selectFrom("skill_benchmark_runs")
    .selectAll()
    .where("skill_id", "=", skillId)
    .orderBy("created_at", "desc")
    .limit(1)
    .executeTakeFirst();
  if (!row) return undefined;
  return {
    skillId: row.skill_id,
    version: row.version,
    precision: row.precision_score,
    recall: row.recall_score,
    totalTokens: Number(row.total_tokens),
    costCents: row.cost_cents,
  };
}
