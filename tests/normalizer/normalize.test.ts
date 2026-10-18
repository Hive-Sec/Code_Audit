import { describe, expect, test } from "bun:test";
import {
  fromGitleaks,
  normalize,
  severityFromCvss,
} from "../../src/normalizer/normalize";
import type { GitleaksFinding } from "../../src/scanners/gitleaks";
import type { OsvFinding } from "../../src/scanners/osv";
import type { TrivyFinding } from "../../src/scanners/trivy";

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
  test("converte gitleaks, trivy, osv e agente no formato da seção 9.3", () => {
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

  test("segredo entra como alta e a evidência não carrega o valor (RN-27)", () => {
    const f = fromGitleaks(gl);
    expect(f.severity).toBe("high");
    expect(f.evidence).toBe("github-pat (valor mascarado)");
    expect(f.impact).toContain("rotacionada");
  });

  test("Trivy e OSV da mesma vulnerabilidade viram um só", () => {
    const { findings, duplicates } = normalize({
      trivy: [trivyVuln],
      osv: [osvVuln],
    });
    expect(findings).toHaveLength(1);
    expect(duplicates).toBe(1);
    expect(findings[0]?.source).toBe("trivy");
    expect(findings[0]?.severity).toBe("high");
  });

  test("a união completa CVSS e versão corrigida que faltavam no Trivy", () => {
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

  test("mesmo CVE em pacote ou versão diferente não é duplicado", () => {
    const { findings } = normalize({
      trivy: [trivyVuln],
      osv: [
        { ...osvVuln, installedVersion: "4.17.16" },
        { ...osvVuln, pkg: "other" },
      ],
    });
    expect(findings).toHaveLength(3);
  });

  test("vulnerabilidades diferentes do mesmo pacote ficam separadas", () => {
    const { findings } = normalize({
      trivy: [trivyVuln],
      osv: [{ ...osvVuln, id: "GHSA-other", aliases: ["CVE-2021-1"] }],
    });
    expect(findings).toHaveLength(2);
  });

  test("severidade da vulnerabilidade vem das faixas CVSS, não do rótulo da ferramenta", () => {
    const { findings } = normalize({
      trivy: [{ ...trivyVuln, severity: "low", cvss: 9.1 }],
    });
    expect(findings[0]?.severity).toBe("critical");
  });

  test("licença: só classe média ou acima vira finding, e de baixa severidade", () => {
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

  test("fingerprint repetido (agente registrou duas vezes) vira um só", () => {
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

  test("fingerprint é estável entre execuções; o id não é", () => {
    const a = normalize({ gitleaks: [gl] }).findings[0];
    const b = normalize({ gitleaks: [gl] }).findings[0];
    expect(a?.fingerprint).toBe(b?.fingerprint);
    expect(a?.id).not.toBe(b?.id);
  });

  test("saída ordenada da mais grave para a menos grave", () => {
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

  test("registro de injeção vira finding próprio", () => {
    const { findings } = normalize({
      injections: [{ path: "README.md", line: 4, kind: "readme" }],
    });
    expect(findings[0]).toMatchObject({
      source: "injection",
      rule_id: "injection:readme",
      file: "README.md",
      line_start: 4,
    });
  });
});
