export type FindingSeverity = "critical" | "high" | "medium" | "low";
export type FindingConfidence = "high" | "medium" | "low";
export type FindingSource = "gitleaks" | "trivy" | "osv" | "agent";

export interface FindingView {
  id: string;
  title: string;
  severity: FindingSeverity;
  sources: FindingSource[];
  file: string;
  line: number;
  evidence: string;
  evidenceKind: "tool" | "none";
  secret: boolean;
  confidence: FindingConfidence;
  impact: string;
  fix: string;
}
