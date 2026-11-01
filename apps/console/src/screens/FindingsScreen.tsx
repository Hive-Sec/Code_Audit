import { sampleFindings } from "../mock/findings-sample";
import type { FindingSource, FindingView } from "../types/findings";
import { visibleFindings } from "../utils/findings";
import { sanitizeText } from "../utils/masking";

const SOURCE_LABEL: Record<FindingSource, string> = {
  gitleaks: "Gitleaks",
  trivy: "Trivy",
  osv: "OSV-Scanner",
  agent: "Own analysis",
};

const SEVERITY_MARK: Record<FindingView["severity"], string> = {
  critical: "◆",
  high: "▲",
  medium: "●",
  low: "■",
};

const SEVERITY_LABEL: Record<FindingView["severity"], string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

export default function FindingsScreen() {
  const { Alert, Badge, FindingCard } = window.HiveUI;
  const findings = visibleFindings(sampleFindings);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-5)",
      }}
    >
      <Alert tone="info" title="Sample job findings">
        Showing verified findings for job job-8f2a1b9c. Findings without tool
        evidence are omitted. Secret values are masked before display.
      </Alert>

      <ul
        aria-label="Findings list"
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-4)",
          listStyle: "none",
          margin: 0,
          padding: 0,
        }}
      >
        {findings.map((finding) => {
          const evidence = sanitizeText(finding.evidence, 4, 2);
          const sourceNames = finding.sources.map(
            (source) => SOURCE_LABEL[source],
          );
          const sourceLabel = sourceNames.join(" + ");

          return (
            <li key={finding.id}>
              <div
                aria-label={`${SEVERITY_LABEL[finding.severity]} severity`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "var(--space-2)",
                  marginBottom: "var(--space-2)",
                  fontWeight: 600,
                }}
              >
                <span aria-hidden="true">
                  {SEVERITY_MARK[finding.severity]}
                </span>
                <span>{SEVERITY_LABEL[finding.severity]}</span>
              </div>
              <FindingCard
                id={finding.id}
                title={sanitizeText(finding.title, 4, 2)}
                severity={finding.severity}
                source={sourceLabel}
                confidence={finding.confidence}
                file={finding.file}
                line={finding.line}
                evidence={evidence}
                masked={finding.secret || evidence !== finding.evidence}
                impact={sanitizeText(finding.impact, 4, 2)}
                fix={sanitizeText(finding.fix, 4, 2)}
              />
              {finding.sources.length > 1 && (
                <p
                  style={{
                    color: "var(--ink-muted)",
                    fontSize: "0.875rem",
                    margin: "var(--space-2) 0 0",
                  }}
                >
                  <Badge tone="neutral">Combined sources (proposal)</Badge>{" "}
                  {sourceNames.join(", ")}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
