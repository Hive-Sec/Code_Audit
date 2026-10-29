/**
 * Painel de custo e eficiência (KAN-89): margem por job, acerto de cache,
 * turnos e contexto médio, por modelo e por skill — tudo lido do Postgres
 * da VPS A (usage_meter, KAN-88; credit_ledger, KAN-47), sem serviço
 * adicional. Nenhuma consulta aqui lê conteúdo do cliente, só contadores.
 *
 * Decisão pendente, registrada aqui em vez de inventada: se o painel é uma
 * tela própria no console interno ou uma ferramenta hospedada (Grafana,
 * Metabase) apontando pro mesmo Postgres, só com métricas e sem conteúdo do
 * cliente, ainda não foi tomada — depende de quem for operar isto e do
 * orçamento de infraestrutura (RNF de memória da VPS A). Este módulo serve
 * aos dois caminhos igualmente: é só consulta sobre tabelas já existentes,
 * sem acoplar a nenhuma camada de exibição.
 */
import type { Transaction } from "kysely";
import { sql } from "kysely";
import type { Database } from "../database/database";
import type { DateRange } from "./meter";

/**
 * Preço por crédito e por token — P-01/P-02 (valor do crédito e margem) e o
 * preço do provedor ainda não têm número decidido (Proposta Q3,
 * docs/requisitos §11). Isto é injetado, não lido de config fixa, para o
 * cálculo já existir e só precisar do número quando ele for decidido —
 * mesmo padrão de DEFAULT_LIMITS em pi-runner/admission.ts.
 */
export interface PricingInputs {
  /** Quanto vale um crédito, em centavos (P-01). */
  creditValueCents: number;
  pricePerInputTokenCents: number;
  pricePerOutputTokenCents: number;
}

export interface TokenCounts {
  input_tokens: number;
  output_tokens: number;
  cache_tokens: number;
}

/** Custo estimado do provedor para o uso medido, em centavos. */
export function estimateCostCents(
  usage: Pick<TokenCounts, "input_tokens" | "output_tokens">,
  pricing: PricingInputs,
): number {
  return (
    usage.input_tokens * pricing.pricePerInputTokenCents +
    usage.output_tokens * pricing.pricePerOutputTokenCents
  );
}

/** Fração do contexto que veio do cache em vez de processado de novo. */
export function cacheHitRate(
  usage: Pick<TokenCounts, "input_tokens" | "cache_tokens">,
): number {
  const total = usage.input_tokens + usage.cache_tokens;
  return total === 0 ? 0 : usage.cache_tokens / total;
}

export interface JobMargin {
  chargedCredits: bigint;
  estimatedCostCents: number;
  chargedCents: number;
  marginCents: number;
  cacheHitRate: number;
}

/** Crédito efetivamente cobrado do job: soma dos lançamentos "debit" (negativos). */
async function jobChargedCredits(
  tx: Transaction<Database>,
  tenantId: string,
  jobId: string,
): Promise<bigint> {
  const rows = await tx
    .selectFrom("credit_ledger")
    .select("amount")
    .where("tenant_id", "=", tenantId)
    .where("job_id", "=", jobId)
    .where("entry_type", "=", "debit")
    .execute();
  return rows.reduce((sum, r) => sum - BigInt(r.amount), 0n);
}

/**
 * Margem do job: crédito cobrado (convertido em centavos por `pricing`)
 * menos o custo estimado do provedor pelos tokens medidos (RN-11 já debita
 * pelo consumo medido; aqui só compara contra o custo, não refaz o débito).
 */
export async function jobMargin(
  tx: Transaction<Database>,
  tenantId: string,
  jobId: string,
  usage: TokenCounts,
  pricing: PricingInputs,
): Promise<JobMargin> {
  const chargedCredits = await jobChargedCredits(tx, tenantId, jobId);
  const estimatedCostCents = estimateCostCents(usage, pricing);
  const chargedCents = Number(chargedCredits) * pricing.creditValueCents;
  return {
    chargedCredits,
    estimatedCostCents,
    chargedCents,
    marginCents: chargedCents - estimatedCostCents,
    cacheHitRate: cacheHitRate(usage),
  };
}

export interface EfficiencyTotals extends TokenCounts {
  totalTurns: number;
  totalContextTokens: number;
  rows: number;
  avgTurns: number;
  avgContextTokens: number;
  cacheHitRate: number;
}

function emptyTotals(): EfficiencyTotals {
  return {
    input_tokens: 0,
    output_tokens: 0,
    cache_tokens: 0,
    totalTurns: 0,
    totalContextTokens: 0,
    rows: 0,
    avgTurns: 0,
    avgContextTokens: 0,
    cacheHitRate: 0,
  };
}

function finalize(t: EfficiencyTotals): EfficiencyTotals {
  return {
    ...t,
    avgTurns: t.rows === 0 ? 0 : t.totalTurns / t.rows,
    avgContextTokens: t.rows === 0 ? 0 : t.totalContextTokens / t.rows,
    cacheHitRate: cacheHitRate(t),
  };
}

/** Eficiência por modelo, no período (acerto de cache, turnos e contexto médio). */
export async function efficiencyByModel(
  tx: Transaction<Database>,
  tenantId: string,
  range: DateRange,
): Promise<Record<string, EfficiencyTotals>> {
  const rows = await tx
    .selectFrom("usage_meter")
    .select([
      "model_id",
      "input_tokens",
      "output_tokens",
      "cache_tokens",
      "turns",
      "context_tokens",
    ])
    .where("tenant_id", "=", tenantId)
    .where("created_at", ">=", range.from)
    .where("created_at", "<", range.to)
    .execute();
  const byModel: Record<string, EfficiencyTotals> = {};
  for (const r of rows) {
    const key = r.model_id ?? "unknown";
    byModel[key] ??= emptyTotals();
    const t = byModel[key] as EfficiencyTotals;
    t.input_tokens += r.input_tokens;
    t.output_tokens += r.output_tokens;
    t.cache_tokens += r.cache_tokens;
    t.totalTurns += r.turns;
    t.totalContextTokens += r.context_tokens;
    t.rows += 1;
  }
  for (const key of Object.keys(byModel)) {
    byModel[key] = finalize(byModel[key] as EfficiencyTotals);
  }
  return byModel;
}

/** Eficiência por skill carregada, no período (mesma ressalva de usageBySkill: soma, não divide o custo). */
export async function efficiencyBySkill(
  tx: Transaction<Database>,
  tenantId: string,
  range: DateRange,
): Promise<Record<string, EfficiencyTotals>> {
  const rows = await tx
    .selectFrom("usage_meter")
    .select([
      "skills",
      "input_tokens",
      "output_tokens",
      "cache_tokens",
      "turns",
      "context_tokens",
    ])
    .where("tenant_id", "=", tenantId)
    .where("created_at", ">=", range.from)
    .where("created_at", "<", range.to)
    .execute();
  const bySkill: Record<string, EfficiencyTotals> = {};
  for (const r of rows) {
    const skills = Array.isArray(r.skills)
      ? (r.skills as { id: string; version: string }[])
      : [];
    for (const skill of skills) {
      const key = `${skill.id}@${skill.version}`;
      bySkill[key] ??= emptyTotals();
      const t = bySkill[key] as EfficiencyTotals;
      t.input_tokens += r.input_tokens;
      t.output_tokens += r.output_tokens;
      t.cache_tokens += r.cache_tokens;
      t.totalTurns += r.turns;
      t.totalContextTokens += r.context_tokens;
      t.rows += 1;
    }
  }
  for (const key of Object.keys(bySkill)) {
    bySkill[key] = finalize(bySkill[key] as EfficiencyTotals);
  }
  return bySkill;
}

/** Margem somada de todos os jobs do tenant no período ("por cliente"). */
export async function tenantMargin(
  tx: Transaction<Database>,
  tenantId: string,
  range: DateRange,
  pricing: PricingInputs,
): Promise<{
  chargedCents: number;
  estimatedCostCents: number;
  marginCents: number;
}> {
  const usageRows = await tx
    .selectFrom("usage_meter")
    .select(["input_tokens", "output_tokens"])
    .where("tenant_id", "=", tenantId)
    .where("created_at", ">=", range.from)
    .where("created_at", "<", range.to)
    .execute();
  const estimatedCostCents = usageRows.reduce(
    (sum, r) => sum + estimateCostCents(r, pricing),
    0,
  );

  const ledgerRows = await tx
    .selectFrom("credit_ledger")
    .select(sql<string>`coalesce(sum(amount), 0)`.as("total"))
    .where("tenant_id", "=", tenantId)
    .where("entry_type", "=", "debit")
    .where("created_at", ">=", range.from)
    .where("created_at", "<", range.to)
    .executeTakeFirstOrThrow();
  const chargedCredits = -BigInt(ledgerRows.total);
  const chargedCents = Number(chargedCredits) * pricing.creditValueCents;

  return {
    chargedCents,
    estimatedCostCents,
    marginCents: chargedCents - estimatedCostCents,
  };
}
