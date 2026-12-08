import type { Finding, Severity } from "../normalizer/normalize";

export const SCANNERS = ["gitleaks", "semgrep", "trivy", "osv"] as const;
export type ScannerName = (typeof SCANNERS)[number];

export const FORMATS = [
  "pretty",
  "table",
  "json",
  "sarif",
  "markdown",
] as const;
export type Format = (typeof FORMATS)[number];

export const FAIL_ON = [
  "critical",
  "high",
  "medium",
  "low",
  "info",
  "never",
] as const;
export type FailOn = (typeof FAIL_ON)[number];

export const SEVERITIES: readonly Severity[] = [
  "critical",
  "high",
  "medium",
  "low",
  "info",
];

/** Destino de escrita mínimo: `process.stdout`/`stderr` ou um buffer de teste. */
export interface OutStream {
  write(chunk: string): unknown;
  isTTY?: boolean;
}

/** Resultado de um scanner que concluiu (scanner com erro nunca chega aqui). */
export interface ScannerRun {
  scanner: ScannerName;
  version: string;
  duration_ms: number;
  findings: number;
}

/** Tudo o que os renderizadores precisam; nada aqui carrega evidência em claro. */
export interface AuditResult {
  /** Alvo como o usuário digitou (exibição). */
  target: string;
  generatedAt: Date;
  durationMs: number;
  scanners: ScannerRun[];
  findings: Finding[];
  duplicates: number;
}

export function isOneOf<T extends string>(
  list: readonly T[],
  value: unknown,
): value is T {
  return (
    typeof value === "string" && (list as readonly string[]).includes(value)
  );
}
