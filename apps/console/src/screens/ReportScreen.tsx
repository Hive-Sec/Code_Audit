import { useState } from "react";
import { sampleFindings } from "../mock/findings-sample";
import type { FindingSource } from "../types/findings";
import { visibleFindings } from "../utils/findings";
import { sanitizeText } from "../utils/masking";
import { summarizeReport } from "../utils/report-summary";

const SOURCE_LABEL: Record<FindingSource, string> = {
  gitleaks: "Gitleaks",
  trivy: "Trivy",
  osv: "OSV-Scanner",
  agent: "Own analysis",
};

const LEVELS = ["critical", "high", "medium", "low"] as const;

export default function ReportScreen() {
  const { Alert, Badge, Button, Card, FindingCard } = window.HiveUI;
  const [level, setLevel] = useState<"executive" | "technical">("executive");
  const findings = visibleFindings(sampleFindings);
  const summary = summarizeReport(sampleFindings);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-5)",
      }}
    >
      <Alert tone="info" title="Sample job report">
        This report uses demonstration data; the report API is not connected to
        the console yet. Compliance assessment is not included.
      </Alert>

      <Card title="Report details">
        <dl>
          <dt>Repository</dt>
          <dd>hive-sec/code-audit</dd>
          <dt>Commit</dt>
          <dd>31c3ca2</dd>
          <dt>Mode</dt>
          <dd>Read-only review</dd>
        </dl>
        <div style={{ display: "flex", gap: "var(--space-2)" }}>
          <Button
            variant={level === "executive" ? "primary" : "secondary"}
            onClick={() => setLevel("executive")}
          >
            Executive
          </Button>
          <Button
            variant={level === "technical" ? "primary" : "secondary"}
            onClick={() => setLevel("technical")}
          >
            Technical
          </Button>
        </div>
      </Card>

      {level === "executive" ? (
        <Card title="Executive summary">
          <p>
            {summary.total} verified findings affect {summary.files} files in
            this sample review. Higher-severity findings are listed first in the
            technical report.
          </p>
          <div
            aria-label="Findings by severity"
            style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-3)" }}
          >
            {LEVELS.map((severity) => (
              <Badge key={severity} tone={severity}>
                {severity}: {summary.bySeverity[severity]}
              </Badge>
            ))}
          </div>
        </Card>
      ) : (
        <Card title="Technical findings">
          <ul
            aria-label="Technical findings"
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-4)",
              listStyle: "none",
              margin: 0,
              padding: 0,
            }}
          >
            {findings.map((finding) => (
              <li key={finding.id}>
                <FindingCard
                  id={finding.id}
                  severity={finding.severity}
                  title={sanitizeText(finding.title, 4, 2)}
                  source={finding.sources
                    .map((source) => SOURCE_LABEL[source])
                    .join(" + ")}
                  confidence={finding.confidence}
                  file={finding.file}
                  line={finding.line}
                  evidence={sanitizeText(finding.evidence, 4, 2)}
                  masked={finding.secret}
                  impact={sanitizeText(finding.impact, 4, 2)}
                  fix={sanitizeText(finding.fix, 4, 2)}
                />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
