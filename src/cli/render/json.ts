import type { Finding, Severity } from "../../normalizer/normalize";
import type { AuditResult, ScannerRun } from "../types";
import { CLI_VERSION } from "../version";
import { severityCounts } from "./pretty";

/** Contrato estável do `--format json` (§7). */
export interface JsonReport {
  schema: "hive-cli/1";
  tool: { name: "hive"; version: string };
  target: string;
  generated_at: string;
  duration_ms: number;
  scanners: ScannerRun[];
  duplicates: number;
  summary: Record<Severity, number> & { total: number };
  /** `Finding[]` do normalizador; evidência já mascarada por ele (RN-33). */
  findings: Finding[];
}

export function toJsonReport(result: AuditResult): JsonReport {
  return {
    schema: "hive-cli/1",
    tool: { name: "hive", version: CLI_VERSION },
    target: result.target,
    generated_at: result.generatedAt.toISOString(),
    duration_ms: Math.round(result.durationMs),
    scanners: result.scanners,
    duplicates: result.duplicates,
    summary: {
      ...severityCounts(result.findings),
      total: result.findings.length,
    },
    findings: result.findings,
  };
}

export function renderJson(result: AuditResult): string {
  return `${JSON.stringify(toJsonReport(result), null, 2)}\n`;
}
