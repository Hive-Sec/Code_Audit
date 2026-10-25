// Medição de uso por job e etapa (RF-CRD-04, KAN-48; RF-IA-15, KAN-88). Cada
// etapa grava uma linha com tokens, duração, arquivos, linhas, achados, PRs
// abertos, turnos, tamanho do contexto e as versões (prompt, Pi, extensão,
// skills carregadas) — só métrica e identificador, nunca prompt, trecho de
// código ou segredo. A soma dos tokens é o consumo medido que alimenta o
// débito no ledger (RN-11).
import type { Transaction } from "kysely";
import { sql } from "kysely";
import type { Database } from "../database/database";

export interface SkillRef {
  id: string;
  version: string;
}

export interface UsageEntry {
  stage: string;
  model_id?: string | null;
  input_tokens?: number;
  output_tokens?: number;
  cache_tokens?: number;
  duration_ms?: number;
  files_read?: number;
  lines_read?: number;
  findings_count?: number;
  prs_opened?: number;
  turns?: number;
  context_tokens?: number;
  prompt_version?: string | null;
  pi_version?: string | null;
  extension_version?: string | null;
  /** Skills carregadas nesta etapa (RF-IA-15) — nunca o texto da skill. */
  skills?: SkillRef[];
}

export interface UsageSummary {
  total_input_tokens: number;
  total_output_tokens: number;
  total_cache_tokens: number;
  total_duration_ms: number;
  total_files_read: number;
  total_lines_read: number;
  total_findings: number;
  total_prs: number;
  total_turns: number;
}

export const EMPTY_SUMMARY: UsageSummary = {
  total_input_tokens: 0,
  total_output_tokens: 0,
  total_cache_tokens: 0,
  total_duration_ms: 0,
  total_files_read: 0,
  total_lines_read: 0,
  total_findings: 0,
  total_prs: 0,
  total_turns: 0,
};

/** Grava uma etapa de medição do job. */
export async function recordUsage(
  tx: Transaction<Database>,
  tenantId: string,
  jobId: string,
  entry: UsageEntry,
): Promise<void> {
  await tx
    .insertInto("usage_meter")
    .values({
      tenant_id: tenantId,
      job_id: jobId,
      stage: entry.stage,
      model_id: entry.model_id ?? null,
      input_tokens: entry.input_tokens ?? 0,
      output_tokens: entry.output_tokens ?? 0,
      cache_tokens: entry.cache_tokens ?? 0,
      duration_ms: entry.duration_ms ?? 0,
      files_read: entry.files_read ?? 0,
      lines_read: entry.lines_read ?? 0,
      findings_count: entry.findings_count ?? 0,
      prs_opened: entry.prs_opened ?? 0,
      turns: entry.turns ?? 0,
      context_tokens: entry.context_tokens ?? 0,
      prompt_version: entry.prompt_version ?? null,
      pi_version: entry.pi_version ?? null,
      extension_version: entry.extension_version ?? null,
      skills: JSON.stringify(entry.skills ?? []),
    })
    .execute();
}

/** Soma de todos os contadores de um job (consumo medido para o débito). */
export async function jobUsage(
  tx: Transaction<Database>,
  tenantId: string,
  jobId: string,
): Promise<UsageSummary> {
  const rows = await tx
    .selectFrom("usage_meter")
    .select([
      "input_tokens",
      "output_tokens",
      "cache_tokens",
      "duration_ms",
      "files_read",
      "lines_read",
      "findings_count",
      "prs_opened",
      "turns",
    ])
    .where("tenant_id", "=", tenantId)
    .where("job_id", "=", jobId)
    .execute();
  return rows.reduce<UsageSummary>(
    (s, r) => ({
      total_input_tokens: s.total_input_tokens + r.input_tokens,
      total_output_tokens: s.total_output_tokens + r.output_tokens,
      total_cache_tokens: s.total_cache_tokens + r.cache_tokens,
      total_duration_ms: s.total_duration_ms + r.duration_ms,
      total_files_read: s.total_files_read + r.files_read,
      total_lines_read: s.total_lines_read + r.lines_read,
      total_findings: s.total_findings + r.findings_count,
      total_prs: s.total_prs + r.prs_opened,
      total_turns: s.total_turns + r.turns,
    }),
    { ...EMPTY_SUMMARY },
  );
}

export interface DateRange {
  from: Date;
  to: Date;
}

export interface TokenTotals {
  input_tokens: number;
  output_tokens: number;
  cache_tokens: number;
}

const zeroTotals = (): TokenTotals => ({
  input_tokens: 0,
  output_tokens: 0,
  cache_tokens: 0,
});

/** Tokens por etapa do job (RF-IA-15: "por job, etapa"). */
export async function usageByStage(
  tx: Transaction<Database>,
  tenantId: string,
  jobId: string,
): Promise<Record<string, TokenTotals>> {
  const rows = await tx
    .selectFrom("usage_meter")
    .select(["stage", "input_tokens", "output_tokens", "cache_tokens"])
    .where("tenant_id", "=", tenantId)
    .where("job_id", "=", jobId)
    .execute();
  const byStage: Record<string, TokenTotals> = {};
  for (const r of rows) {
    byStage[r.stage] ??= zeroTotals();
    const t = byStage[r.stage];
    t.input_tokens += r.input_tokens;
    t.output_tokens += r.output_tokens;
    t.cache_tokens += r.cache_tokens;
  }
  return byStage;
}

/** Tokens por modelo, no período, dentro do tenant (RF-IA-15: "por modelo"). */
export async function usageByModel(
  tx: Transaction<Database>,
  tenantId: string,
  range: DateRange,
): Promise<Record<string, TokenTotals>> {
  const rows = await tx
    .selectFrom("usage_meter")
    .select(["model_id", "input_tokens", "output_tokens", "cache_tokens"])
    .where("tenant_id", "=", tenantId)
    .where("created_at", ">=", range.from)
    .where("created_at", "<", range.to)
    .execute();
  const byModel: Record<string, TokenTotals> = {};
  for (const r of rows) {
    const key = r.model_id ?? "unknown";
    byModel[key] ??= zeroTotals();
    const t = byModel[key];
    t.input_tokens += r.input_tokens;
    t.output_tokens += r.output_tokens;
    t.cache_tokens += r.cache_tokens;
  }
  return byModel;
}

/** Tokens por skill carregada, no período (RF-IA-15: "por skill"). Uma etapa
 * com N skills soma o mesmo total de tokens em cada uma — a métrica é "esta
 * skill participou de uma etapa que custou X", não uma divisão exata do
 * custo entre skills (o provedor não separa por skill). */
export async function usageBySkill(
  tx: Transaction<Database>,
  tenantId: string,
  range: DateRange,
): Promise<Record<string, TokenTotals>> {
  const rows = await tx
    .selectFrom("usage_meter")
    .select(["skills", "input_tokens", "output_tokens", "cache_tokens"])
    .where("tenant_id", "=", tenantId)
    .where("created_at", ">=", range.from)
    .where("created_at", "<", range.to)
    .execute();
  const bySkill: Record<string, TokenTotals> = {};
  for (const r of rows) {
    const skills = Array.isArray(r.skills) ? (r.skills as SkillRef[]) : [];
    for (const skill of skills) {
      const key = `${skill.id}@${skill.version}`;
      bySkill[key] ??= zeroTotals();
      const t = bySkill[key];
      t.input_tokens += r.input_tokens;
      t.output_tokens += r.output_tokens;
      t.cache_tokens += r.cache_tokens;
    }
  }
  return bySkill;
}

/** Tokens por dia (UTC), no período (RF-IA-15: "por dia"). */
export async function usageByDay(
  tx: Transaction<Database>,
  tenantId: string,
  range: DateRange,
): Promise<Record<string, TokenTotals>> {
  const rows = await tx
    .selectFrom("usage_meter")
    .select([
      sql<string>`to_char(date_trunc('day', created_at), 'YYYY-MM-DD')`.as(
        "day",
      ),
      "input_tokens",
      "output_tokens",
      "cache_tokens",
    ])
    .where("tenant_id", "=", tenantId)
    .where("created_at", ">=", range.from)
    .where("created_at", "<", range.to)
    .execute();
  const byDay: Record<string, TokenTotals> = {};
  for (const r of rows) {
    byDay[r.day] ??= zeroTotals();
    const t = byDay[r.day];
    t.input_tokens += r.input_tokens;
    t.output_tokens += r.output_tokens;
    t.cache_tokens += r.cache_tokens;
  }
  return byDay;
}
