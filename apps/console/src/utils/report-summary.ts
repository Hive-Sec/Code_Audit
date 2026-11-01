import type { FindingSeverity, FindingView } from "../types/findings";
import { visibleFindings } from "./findings";

export interface ReportSummary {
  total: number;
  bySeverity: Record<FindingSeverity, number>;
  files: number;
}

export function summarizeReport(findings: FindingView[]): ReportSummary {
  const visible = visibleFindings(findings);
  const bySeverity: ReportSummary["bySeverity"] = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  };
  const files = new Set<string>();

  for (const finding of visible) {
    bySeverity[finding.severity] += 1;
    files.add(finding.file);
  }

  return { total: visible.length, bySeverity, files: files.size };
}
