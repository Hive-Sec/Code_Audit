import type { FindingView } from "../types/findings";

// Dados demonstrativos do console; evidência de segredo já nasce mascarada.
export const sampleFindings: FindingView[] = [
  {
    id: "FND-0042",
    title: "Credential embedded in application configuration",
    severity: "high",
    sources: ["gitleaks"],
    file: "src/config/storage.ts",
    line: 42,
    evidence: "AKIA••••••••••••LE",
    evidenceKind: "tool",
    secret: true,
    confidence: "high",
    impact:
      "The credential could grant access to the storage bucket and may remain in repository history.",
    fix: "Revoke and rotate the credential; load its replacement from the secret manager.",
  },
  {
    id: "FND-0081",
    title:
      "Outdated dependency has a known remote code execution vulnerability",
    severity: "critical",
    sources: ["trivy", "osv"],
    file: "bun.lock",
    line: 118,
    evidence: "example-package@1.2.3 (CVE-2026-12345)",
    evidenceKind: "tool",
    secret: false,
    confidence: "high",
    impact:
      "The affected version is vulnerable when processing untrusted input.",
    fix: "Upgrade to the fixed version reported by the package advisory.",
  },
  {
    id: "FND-0103",
    title: "Authorization check may be bypassed on the fallback path",
    severity: "medium",
    sources: ["agent"],
    file: "src/api/handler.ts",
    line: 87,
    evidence: "if (fallback) return loadRecord(recordId);",
    evidenceKind: "tool",
    secret: false,
    confidence: "low",
    impact: "The fallback may load a record without applying the tenant check.",
    fix: "Confirm the tenant predicate is enforced before loading the record.",
  },
  {
    id: "FND-0999",
    title: "Unverified claim",
    severity: "low",
    sources: ["agent"],
    file: "src/api/other.ts",
    line: 12,
    evidence: "",
    evidenceKind: "none",
    secret: false,
    confidence: "low",
    impact: "No evidence was recorded.",
    fix: "",
  },
];
