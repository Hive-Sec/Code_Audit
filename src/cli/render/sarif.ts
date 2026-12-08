import {
  type ReportFinding,
  type SarifLog,
  buildReport,
  toSarif,
} from "../../app/report/sarif";
import type { Finding } from "../../normalizer/normalize";
import type { AuditResult } from "../types";
import { CLI_VERSION } from "../version";

/** Adapta o `Finding` do normalizador ao formato de linha do relatório. */
function toReportFinding(f: Finding): ReportFinding {
  return {
    fingerprint: f.fingerprint,
    source: f.source,
    rule_id: f.rule_id,
    title: f.title,
    severity: f.severity,
    cvss: f.cvss,
    file_path: f.file,
    line_start: f.line_start,
    line_end: f.line_end,
    evidence: f.evidence,
    impact: f.impact,
    fix_text: f.fix_text,
    confidence: f.confidence,
    status: "open",
  };
}

/** Delega em `buildReport` + `toSarif`: o CLI não monta SARIF por conta própria. */
export function toCliSarif(result: AuditResult): SarifLog {
  const tool_versions = Object.fromEntries(
    result.scanners.map((s) => [s.scanner, s.version]),
  );
  const model = buildReport(
    {
      id: `hive-cli-${result.generatedAt.toISOString()}`,
      commit_sha: "",
      mode: "cli",
      band: "deterministic",
      prompt_version: null,
      catalog_version: null,
      tool_versions,
      model_ids: [],
    },
    result.findings.map(toReportFinding),
    [],
    {
      locale: "en-US",
      meta: { pi_version: "none", extension_schema_version: CLI_VERSION },
      now: () => result.generatedAt,
    },
  );
  return toSarif(model);
}

export function renderSarif(result: AuditResult): string {
  return `${JSON.stringify(toCliSarif(result), null, 2)}\n`;
}
