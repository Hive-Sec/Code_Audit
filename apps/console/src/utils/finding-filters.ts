import type {
  FindingSeverity,
  FindingSource,
  FindingView,
} from "../types/findings";
import { visibleFindings } from "./findings";

export interface FindingFilters {
  severity: FindingSeverity | "all";
  source: FindingSource | "all";
  file: string;
}

export function filterFindings(
  findings: FindingView[],
  filters: FindingFilters,
): FindingView[] {
  const file = filters.file.trim().toLowerCase();
  return visibleFindings(findings).filter(
    (finding) =>
      (filters.severity === "all" || finding.severity === filters.severity) &&
      (filters.source === "all" || finding.sources.includes(filters.source)) &&
      (file === "" || finding.file.toLowerCase().includes(file)),
  );
}
