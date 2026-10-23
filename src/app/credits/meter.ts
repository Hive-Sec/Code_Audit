// Medição de uso por job e etapa (RF-CRD-04, KAN-48). Cada etapa grava uma
// linha com tokens, duração, arquivos, linhas, achados e PRs abertos. A soma
// dos tokens é o consumo medido que alimenta o débito no ledger (RN-11).
import type { Transaction } from "kysely";
import type { Database } from "../database/database";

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
    }),
    { ...EMPTY_SUMMARY },
  );
}
