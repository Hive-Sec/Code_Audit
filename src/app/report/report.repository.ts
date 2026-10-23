import type { Transaction } from "kysely";
import type { Database } from "../database/database";
import { openEvidence } from "../findings/evidence";
import {
  type CoverageEntry,
  type ReportFinding,
  type ReportMeta,
  type ReportModel,
  type ReportOptions,
  buildReport,
} from "./sarif";

export interface ReportContext {
  tenantId: string;
  jobId: string;
  /** Chave mestra da evidência (RN-32); só serve para abrir o que já está mascarado. */
  masterKey: Buffer;
}

export interface LoadReportOptions extends Omit<ReportOptions, "meta"> {
  meta: ReportMeta;
  locale?: ReportOptions["locale"];
  coverage?: CoverageEntry[];
}

/**
 * Monta o relatório a partir da linha de `jobs` e das linhas de `findings` do job.
 * A evidência é aberta aqui e sai mascarada (o mascaramento aconteceu na origem,
 * KAN-34); o módulo de relatório nunca toca em crypto (RF-RPT-07).
 */
export async function loadReport(
  tx: Transaction<Database>,
  ctx: ReportContext,
  opts: LoadReportOptions,
): Promise<ReportModel> {
  const job = await tx
    .selectFrom("jobs")
    .select([
      "id",
      "commit_sha",
      "mode",
      "band",
      "prompt_version",
      "catalog_version",
      "tool_versions",
      "model_ids",
    ])
    .where("id", "=", ctx.jobId)
    .executeTakeFirstOrThrow();

  const rows = await tx
    .selectFrom("findings")
    .select([
      "fingerprint",
      "source",
      "rule_id",
      "title",
      "severity",
      "cvss",
      "file_path",
      "line_start",
      "line_end",
      "evidence_enc",
      "impact",
      "fix_text",
      "confidence",
      "status",
    ])
    .where("job_id", "=", ctx.jobId)
    .execute();

  const findings: ReportFinding[] = rows.map((r) => ({
    fingerprint: r.fingerprint,
    source: r.source,
    rule_id: r.rule_id ?? null,
    title: r.title,
    severity: r.severity,
    cvss: r.cvss ?? null,
    file_path: r.file_path,
    line_start: r.line_start,
    line_end: r.line_end,
    evidence: openEvidence(
      ctx.masterKey,
      ctx.tenantId,
      r.fingerprint,
      r.evidence_enc,
    ),
    impact: r.impact ?? null,
    fix_text: r.fix_text ?? null,
    confidence: r.confidence,
    status: r.status,
  }));

  return buildReport(job, findings, opts.coverage ?? [], opts);
}
