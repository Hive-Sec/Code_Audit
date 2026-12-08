import { describe, expect, test } from "bun:test";
import {
  fromGitleaks,
  normalize,
  severityFromCvss,
} from "../../src/normalizer/normalize";
import type { GitleaksFinding } from "../../src/scanners/gitleaks";
import type { OsvFinding } from "../../src/scanners/osv";
import type { SemgrepFinding } from "../../src/scanners/semgrep";
import type { TrivyFinding } from "../../src/scanners/trivy";
import { FAKE_AWS_KEY_ABCD, FAKE_GH_PAT_R2D9 } from "../helpers/fake-secrets";

const GH = FAKE_GH_PAT_R2D9;

const gl: GitleaksFinding = {
  scanner: "gitleaks",
  ruleId: "github-pat",
  description: "GitHub PAT",
  file: "src/a.ts",
  startLine: 3,
  endLine: 3,
  startColumn: 1,
  endColumn: 40,
  entropy: 5,
};

const trivyVuln: TrivyFinding = {
  scanner: "trivy",
  kind: "vulnerability",
  id: "CVE-2020-8203",
  aliases: ["GHSA-p6mc-m468-83gw"],
  title: "proto pollution",
  severity: "high",
  cvss: 7.4,
  pkg: "lodash",
  installedVersion: "4.17.15",
  fixedVersion: "4.17.19",
  file: "package-lock.json",
};

const osvVuln: OsvFinding = {
  scanner: "osv",
  kind: "vulnerability",
  id: "GHSA-p6mc-m468-83gw",
  aliases: ["CVE-2020-8203"],
  title: "proto pollution",
  severity: "high",
  cvss: 7.4,
  ecosystem: "npm",
  pkg: "lodash",
  installedVersion: "4.17.15",
  fixedVersion: "4.17.19",
  file: "package-lock.json",
};

let n = 0;
const newId = () => `id-${++n}`;

describe("severityFromCvss (RN-26)", () => {
  test.each([
    [10, "critical"],
    [9, "critical"],
    [8.9, "high"],
    [7, "high"],
    [6.9, "medium"],
    [4, "medium"],
    [3.9, "low"],
    [0.1, "low"],
    [0, "info"],
  ] as const)("%d -> %s", (cvss, sev) => {
    expect(severityFromCvss(cvss)).toBe(sev);
  });
});

describe("normalize (T-02)", () => {
  test("converts gitleaks, trivy, osv and agent into the section 9.3 format", () => {
    const { findings } = normalize(
      {
        gitleaks: [gl],
        trivy: [
          {
            scanner: "trivy",
            kind: "misconfig",
            id: "DS-0002",
            title: "root",
            severity: "high",
            file: "Dockerfile",
            startLine: 2,
            endLine: 2,
          },
        ],
        osv: [
          { ...osvVuln, id: "GHSA-x", aliases: [], pkg: "left-pad", cvss: 9.8 },
        ],
        agent: [
          {
            rule_id: "sqli",
            title: "SQL injection",
            file: "src/db.ts",
            line_start: 10,
            line_end: 11,
            evidence: "query(`select ${id}`)",
            impact: "i",
            fix_text: "f",
            confidence: "high",
          },
        ],
      },
      { newId },
    );
    expect(findings.map((f) => f.source).sort()).toEqual([
      "agent",
      "gitleaks",
      "osv",
      "trivy",
    ]);
    for (const f of findings) {
      expect(Object.keys(f).sort()).toEqual(
        [
          "id",
          "fingerprint",
          "source",
          "rule_id",
          "title",
          "severity",
          "cvss",
          "file",
          "line_start",
          "line_end",
          "evidence",
          "impact",
          "fix_text",
          "confidence",
          "patch_id",
        ].sort(),
      );
      expect(f.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  test("Semgrep findings keep CWE, fingerprint by rule/location and mask evidence", () => {
    const finding: SemgrepFinding = {
      scanner: "semgrep",
      ruleId: "hive.javascript.eval",
      title: "Untrusted request data reaches eval.",
      severity: "high",
      file: "src/handler.ts",
      startLine: 8,
      endLine: 8,
      evidence: `eval(${GH})`,
      cwe: "CWE-95",
    };
    const normalized = normalize({ semgrep: [finding] }).findings[0];
    expect(normalized?.source).toBe("semgrep");
    expect(normalized?.rule_id).toBe("hive.javascript.eval");
    expect(normalized?.cwe).toBe("CWE-95");
    expect(normalized?.evidence).not.toContain(GH);
    expect(normalized?.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  test("a secret enters as high and the evidence does not carry the value (RN-27)", () => {
    const f = fromGitleaks(gl);
    expect(f.severity).toBe("high");
    expect(f.evidence).toBe("github-pat (value masked)");
    expect(f.impact).toContain("rotated");
  });

  test("Trivy and OSV entries for the same vulnerability become one", () => {
    const { findings, duplicates } = normalize({
      trivy: [trivyVuln],
      osv: [osvVuln],
    });
    expect(findings).toHaveLength(1);
    expect(duplicates).toBe(1);
    expect(findings[0]?.source).toBe("trivy");
    expect(findings[0]?.severity).toBe("high");
  });

  test("the merge fills in the CVSS and fixed version missing in Trivy", () => {
    const { findings } = normalize({
      trivy: [
        { ...trivyVuln, cvss: null, fixedVersion: null, severity: "info" },
      ],
      osv: [osvVuln],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]?.cvss).toBe(7.4);
    expect(findings[0]?.severity).toBe("high");
    expect(findings[0]?.fix_text).toContain("4.17.19");
  });

  test("the same CVE in a different package or version is not a duplicate", () => {
    const { findings } = normalize({
      trivy: [trivyVuln],
      osv: [
        { ...osvVuln, installedVersion: "4.17.16" },
        { ...osvVuln, pkg: "other" },
      ],
    });
    expect(findings).toHaveLength(3);
  });

  test("different vulnerabilities of the same package stay separate", () => {
    const { findings } = normalize({
      trivy: [trivyVuln],
      osv: [{ ...osvVuln, id: "GHSA-other", aliases: ["CVE-2021-1"] }],
    });
    expect(findings).toHaveLength(2);
  });

  test("vulnerability severity comes from the CVSS bands, not the tool label", () => {
    const { findings } = normalize({
      trivy: [{ ...trivyVuln, severity: "low", cvss: 9.1 }],
    });
    expect(findings[0]?.severity).toBe("critical");
  });

  test("license: only medium class or above becomes a finding, with low severity", () => {
    const lic = (severity: "low" | "medium" | "critical"): TrivyFinding => ({
      scanner: "trivy",
      kind: "license",
      id: "GPL-3.0",
      title: "GPL-3.0",
      severity,
      file: "package-lock.json",
      pkg: "x",
    });
    expect(normalize({ trivy: [lic("low")] }).findings).toHaveLength(0);
    const out = normalize({ trivy: [lic("critical")] }).findings;
    expect(out).toHaveLength(1);
    expect(out[0]?.severity).toBe("low");
  });

  test("a repeated fingerprint (agent recorded twice) becomes one", () => {
    const rec = {
      rule_id: "r",
      title: "t",
      file: "a.ts",
      line_start: 1,
      line_end: 1,
      evidence: "a  b",
      impact: "i",
      fix_text: "",
      confidence: "low" as const,
    };
    const { findings, duplicates } = normalize({
      agent: [rec, { ...rec, evidence: "a b" }],
    });
    expect(findings).toHaveLength(1);
    expect(duplicates).toBe(1);
  });

  test("an agent snippet carrying a credential is masked (RN-33)", () => {
    const secret = FAKE_AWS_KEY_ABCD;
    const rec = {
      rule_id: "hardcoded-credential",
      title: "Credencial no código",
      file: "src/config.ts",
      line_start: 1,
      line_end: 1,
      evidence: `const key = "${secret}"`,
      impact: `chave ${secret} versionada`,
      fix_text: "",
      confidence: "high" as const,
    };
    const { findings } = normalize({ agent: [rec] });
    const out = findings[0];
    expect(out?.evidence).toBe('const key = "AK***OP"');
    expect(out?.impact).not.toContain(secret);
    expect(JSON.stringify(out)).not.toContain(secret);
  });

  test("the fingerprint is stable across runs; the id is not", () => {
    const a = normalize({ gitleaks: [gl] }).findings[0];
    const b = normalize({ gitleaks: [gl] }).findings[0];
    expect(a?.fingerprint).toBe(b?.fingerprint);
    expect(a?.id).not.toBe(b?.id);
  });

  test("output sorted from most to least severe", () => {
    const { findings } = normalize({
      trivy: [{ ...trivyVuln, cvss: 5 }],
      gitleaks: [gl],
      osv: [{ ...osvVuln, id: "X", aliases: [], pkg: "p", cvss: 9.5 }],
    });
    expect(findings.map((f) => f.severity)).toEqual([
      "critical",
      "high",
      "medium",
    ]);
  });

  test("an agent finding carries cwe and skill identity when the skill provides them (RF-IA-14)", () => {
    const { findings } = normalize({
      agent: [
        {
          rule_id: "sqli",
          title: "SQL injection",
          file: "src/db.ts",
          line_start: 10,
          line_end: 11,
          evidence: "query(`select ${id}`)",
          impact: "i",
          fix_text: "f",
          confidence: "high",
          cwe: "CWE-89",
          skill_id: "hive-vuln-sqli",
          skill_version: "1.0.0",
        },
      ],
    });
    expect(findings[0]).toMatchObject({
      cwe: "CWE-89",
      skill_id: "hive-vuln-sqli",
      skill_version: "1.0.0",
    });
  });

  test("an agent finding without a skill identity keeps the section 9.3 field set unchanged", () => {
    const { findings } = normalize({
      agent: [
        {
          rule_id: "r",
          title: "t",
          file: "a.ts",
          line_start: 1,
          line_end: 1,
          evidence: "a",
          impact: "i",
          fix_text: "",
          confidence: "low",
        },
      ],
    });
    expect(findings[0]).not.toHaveProperty("cwe");
    expect(findings[0]).not.toHaveProperty("skill_id");
    expect(findings[0]).not.toHaveProperty("skill_version");
  });

  test("an injection record becomes an informative finding (RN-28)", () => {
    const { findings } = normalize({
      injections: [{ path: "README.md", line: 4, kind: "readme" }],
    });
    expect(findings[0]).toMatchObject({
      source: "injection",
      rule_id: "injection:readme",
      severity: "info",
      file: "README.md",
      line_start: 4,
    });
  });

  test("an informative injection sorts after every exploitable finding", () => {
    const { findings } = normalize({
      agent: [
        {
          rule_id: "r",
          title: "t",
          file: "a.ts",
          line_start: 1,
          line_end: 1,
          evidence: "e",
          impact: "i",
          fix_text: "f",
          confidence: "high",
        },
      ],
      injections: [{ path: "README.md", line: 4, kind: "readme" }],
    });
    expect(findings.map((f) => f.source)).toEqual(["agent", "injection"]);
  });
});
