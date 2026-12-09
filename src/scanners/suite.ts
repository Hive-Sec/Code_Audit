// Orquestração comum dos 4 scanners fixados (KAN-95): usada pelo `hive audit`
// (src/cli/commands/audit.ts) e pelo worker em processo (src/worker). Só chama
// os módulos de scanner existentes; nenhum parsing de relatório acontece aqui.
import type { NormalizerInput } from "../normalizer/normalize";
import { type GitleaksFinding, runGitleaks } from "./gitleaks";
import { type OsvFinding, runOsv } from "./osv";
import { type SemgrepFinding, runSemgrep } from "./semgrep";
import { type TrivyFinding, runTrivy } from "./trivy";

export const SCANNERS = ["gitleaks", "semgrep", "trivy", "osv"] as const;
export type ScannerName = (typeof SCANNERS)[number];

export interface ScannerRunners {
  gitleaks: typeof runGitleaks;
  semgrep: typeof runSemgrep;
  trivy: typeof runTrivy;
  osv: typeof runOsv;
}

export const REAL_RUNNERS: ScannerRunners = {
  gitleaks: runGitleaks,
  semgrep: runSemgrep,
  trivy: runTrivy,
  osv: runOsv,
};

export type ScannerOutput =
  | { scanner: "gitleaks"; findings: GitleaksFinding[] }
  | { scanner: "semgrep"; findings: SemgrepFinding[] }
  | { scanner: "trivy"; findings: TrivyFinding[] }
  | { scanner: "osv"; findings: OsvFinding[] };

export interface ScanRun {
  /** Árvore a varrer (cópia do job ou alvo do CLI). */
  root: string;
  /** Diretório descartável para config e relatório, fora da árvore. */
  workDir: string;
  /** Ambiente mínimo, sem credenciais. */
  systemEnv: Record<string, string>;
  timeoutMs: number;
  trivyCacheDir: string;
  osvCacheHome: string;
  runners: ScannerRunners;
}

/** Executa um scanner pelo módulo existente. Erro sobe: falha fechada. */
export async function runScanner(
  scanner: ScannerName,
  bin: string,
  s: ScanRun,
): Promise<ScannerOutput> {
  const base = {
    bin,
    workDir: s.workDir,
    systemEnv: s.systemEnv,
    timeoutMs: s.timeoutMs,
  };
  switch (scanner) {
    case "gitleaks":
      return { scanner, findings: await s.runners.gitleaks(s.root, base) };
    case "semgrep":
      return { scanner, findings: await s.runners.semgrep(s.root, base) };
    case "trivy":
      return {
        scanner,
        findings: await s.runners.trivy(s.root, {
          ...base,
          cacheDir: s.trivyCacheDir,
        }),
      };
    case "osv":
      return {
        scanner,
        findings: await s.runners.osv(s.root, {
          ...base,
          cacheHome: s.osvCacheHome,
        }),
      };
  }
}

/** Saídas dos scanners → entrada do normalizador. */
export function toNormalizerInput(
  outputs: Iterable<ScannerOutput>,
): NormalizerInput {
  const input: NormalizerInput = {};
  for (const out of outputs) {
    if (out.scanner === "gitleaks") input.gitleaks = out.findings;
    else if (out.scanner === "semgrep") input.semgrep = out.findings;
    else if (out.scanner === "trivy") input.trivy = out.findings;
    else input.osv = out.findings;
  }
  return input;
}
