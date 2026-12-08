import type { AuditDeps, ScannerRunners } from "../../src/cli/commands/audit";
import type { Progress } from "../../src/cli/progress";
import type { AuditResult, OutStream } from "../../src/cli/types";
import type { Finding } from "../../src/normalizer/normalize";
import {
  type GitleaksFinding,
  normalizeGitleaks,
} from "../../src/scanners/gitleaks";
import type { OsvFinding } from "../../src/scanners/osv";
import {
  type SemgrepFinding,
  normalizeSemgrep,
} from "../../src/scanners/semgrep";
import type { TrivyFinding } from "../../src/scanners/trivy";

/** Segredo de teste (formato GitHub PAT); nunca pode aparecer em saída. */
export const SECRET = "ghp_R2d9Xk3LmQ7vB5nT8yWc1ZaF4hJ6sPeU0gOi";

// biome-ignore lint/suspicious/noControlCharactersInRegex: detecta ANSI na saída
export const ANSI = /\u001b\[/;

export interface Buffer extends OutStream {
  text: string;
}

export function buffer(isTTY = false): Buffer {
  const b: Buffer = {
    text: "",
    isTTY,
    write(chunk: string) {
      b.text += chunk;
      return true;
    },
  };
  return b;
}

/** Gitleaks fake: passa pelo normalizador real, com relatório já redigido. */
export function gitleaksFindings(root: string): GitleaksFinding[] {
  return normalizeGitleaks(
    [
      {
        RuleID: "github-pat",
        Description: "GitHub Personal Access Token",
        File: `${root}/src/config.py`,
        StartLine: 12,
        EndLine: 12,
        StartColumn: 1,
        EndColumn: 40,
        Entropy: 4.8,
        Secret: "REDACTED",
        Match: "REDACTED",
      },
    ],
    root,
  );
}

/** Semgrep fake com o segredo cru na linha: o normalizador real precisa mascarar. */
export function semgrepFindings(root: string): SemgrepFinding[] {
  return normalizeSemgrep(
    {
      errors: [],
      results: [
        {
          check_id: "hive.lang-js.unsafe-eval",
          path: `${root}/apps/web/src/api.ts`,
          start: { line: 87 },
          end: { line: 87 },
          extra: {
            severity: "WARNING",
            message: "Use of eval",
            lines: `eval(fetch("${SECRET}"))`,
            metadata: { cwe: ["CWE-95: Eval Injection"] },
          },
        },
      ],
    },
    root,
  );
}

export const trivyFindings: TrivyFinding[] = [
  {
    scanner: "trivy",
    kind: "vulnerability",
    id: "CVE-2024-1234",
    aliases: ["GHSA-aaaa-bbbb-cccc"],
    title: "Prototype pollution",
    severity: "critical",
    file: "package-lock.json",
    pkg: "lodash",
    installedVersion: "4.17.20",
    fixedVersion: "4.17.21",
    cvss: 9.8,
  },
];

/** Mesma vulnerabilidade do Trivy (alias em comum) + uma baixa só do OSV. */
export const osvFindings: OsvFinding[] = [
  {
    scanner: "osv",
    kind: "vulnerability",
    id: "GHSA-aaaa-bbbb-cccc",
    aliases: ["CVE-2024-1234"],
    title: "Prototype pollution",
    severity: "critical",
    cvss: 9.8,
    ecosystem: "npm",
    pkg: "lodash",
    installedVersion: "4.17.20",
    fixedVersion: "4.17.21",
    file: "package-lock.json",
  },
  {
    scanner: "osv",
    kind: "vulnerability",
    id: "GHSA-low0-low0-low0",
    aliases: [],
    title: "Minor issue",
    severity: "low",
    cvss: 3.1,
    ecosystem: "Go",
    pkg: "github.com/x/y",
    installedVersion: "1.2.0",
    fixedVersion: null,
    file: "go.mod",
  },
];

export interface Calls {
  gitleaks: number;
  semgrep: number;
  trivy: number;
  osv: number;
  bins: Record<string, string>;
}

/** Runners fake: nenhum binário real é executado. */
export function fakeRunners(over: Partial<ScannerRunners> = {}): {
  runners: ScannerRunners;
  calls: Calls;
} {
  const calls: Calls = { gitleaks: 0, semgrep: 0, trivy: 0, osv: 0, bins: {} };
  const runners: ScannerRunners = {
    gitleaks: async (root, rt) => {
      calls.gitleaks += 1;
      calls.bins.gitleaks = rt.bin;
      return gitleaksFindings(root);
    },
    semgrep: async (root, rt) => {
      calls.semgrep += 1;
      calls.bins.semgrep = rt.bin;
      return semgrepFindings(root);
    },
    trivy: async (_root, rt) => {
      calls.trivy += 1;
      calls.bins.trivy = rt.bin;
      return trivyFindings;
    },
    osv: async (_root, rt) => {
      calls.osv += 1;
      calls.bins.osv = rt.bin;
      return osvFindings;
    },
    ...over,
  };
  return { runners, calls };
}

/** Detecção de binário fake: todo nome resolve para `/fake/bin/<nome>`. */
export const fakeResolve = (bin: string) =>
  bin.startsWith("/") ? bin : `/fake/bin/${bin}`;

export function deps(
  cwd: string,
  over: Partial<AuditDeps> = {},
): AuditDeps & { stdout: Buffer; stderr: Buffer } {
  let n = 0;
  return {
    stdout: buffer(false),
    stderr: buffer(false),
    env: { PATH: "/fake/bin", HOME: cwd, XDG_CONFIG_HOME: `${cwd}/.cfg` },
    cwd,
    now: () => new Date("2026-12-08T14:32:00Z"),
    clock: () => 0,
    runners: fakeRunners().runners,
    resolveBinary: fakeResolve,
    newId: () => `id-${++n}`,
    ...over,
  } as AuditDeps & { stdout: Buffer; stderr: Buffer };
}

export function spyProgress(): Progress & { events: string[] } {
  const events: string[] = [];
  return {
    events,
    begin: (steps) => events.push(`begin:${steps.join(",")}`),
    step: (name) => events.push(`step:${name}`),
    scannerStart: (s) => events.push(`start:${s}`),
    scannerDone: (s, _v, n) => events.push(`done:${s}:${n}`),
    scannerFail: (s) => events.push(`fail:${s}`),
    log: (line) => events.push(`log:${line}`),
    stop: () => events.push("stop"),
  };
}

export function finding(over: Partial<Finding> = {}): Finding {
  return {
    id: "f1",
    fingerprint: "fp1",
    source: "semgrep",
    rule_id: "rule.x",
    title: "Title",
    severity: "medium",
    cvss: null,
    file: "src/a.ts",
    line_start: 3,
    line_end: 3,
    evidence: "x",
    impact: "",
    fix_text: "",
    confidence: "medium",
    patch_id: null,
    ...over,
  };
}

export function result(
  findings: Finding[],
  over: Partial<AuditResult> = {},
): AuditResult {
  return {
    target: "./repo",
    generatedAt: new Date("2026-12-08T14:32:00Z"),
    durationMs: 3900,
    scanners: [
      {
        scanner: "gitleaks",
        version: "8.30.1",
        duration_ms: 1200,
        findings: 1,
      },
    ],
    findings,
    duplicates: 1,
    ...over,
  };
}
