import type { FindingView } from "../types/findings";

/** Evidência ausente não vira uma afirmação visível no console. */
export function visibleFindings(findings: FindingView[]): FindingView[] {
  return findings.filter(
    (finding) =>
      finding.evidenceKind === "tool" && finding.evidence.trim().length > 0,
  );
}
