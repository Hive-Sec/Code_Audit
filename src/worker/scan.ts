// Etapa SCAN do worker (KAN-95): os 4 scanners com versão fixada sobre a
// cópia do job, pela mesma orquestração do `hive audit`
// (src/scanners/suite.ts). Erro de qualquer scanner é falha fechada: nunca
// vira "sem achados".
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_BIN,
  PINNED,
  defaultOsvCacheHome,
  defaultTrivyCacheDir,
  resolveBinary,
  systemEnv,
} from "../cli/doctor";
import type { NormalizerInput } from "../normalizer/normalize";
import {
  REAL_RUNNERS,
  SCANNERS,
  type ScannerName,
  type ScannerOutput,
  type ScannerRunners,
  runScanner,
  toNormalizerInput,
} from "../scanners/suite";

export class ScannerFailure extends Error {
  constructor(
    readonly scanner: ScannerName,
    message: string,
  ) {
    super(`${scanner} failed: ${message}`);
    this.name = "ScannerFailure";
  }
}

export interface ScanContext {
  /** Diretório descartável para relatórios, fora da árvore. */
  scratchDir: string;
  timeoutMs: number;
  signal: AbortSignal;
}

export interface ScanOutcome {
  input: NormalizerInput;
  toolVersions: Record<string, string>;
}

/** Etapa SCAN injetável: o teste troca por scanners falsos. */
export type ScanStage = (
  root: string,
  ctx: ScanContext,
) => Promise<ScanOutcome>;

export interface ScanStageOptions {
  env?: Record<string, string | undefined>;
  runners?: Partial<ScannerRunners>;
  /** Localiza o binário; padrão: PATH do processo. */
  resolve?: (bin: string) => string | null;
}

/** SCAN real: binários do PATH, ambiente mínimo e caches padrão do host. */
export function createScanStage(opts: ScanStageOptions = {}): ScanStage {
  const env = opts.env ?? process.env;
  const runners: ScannerRunners = { ...REAL_RUNNERS, ...opts.runners };
  const find =
    opts.resolve ??
    ((bin: string) => resolveBinary(bin, env.PATH, process.cwd()));
  return async (root, ctx) => {
    const outputs: ScannerOutput[] = [];
    const toolVersions: Record<string, string> = {};
    const sysEnv = systemEnv(env);
    mkdirSync(ctx.scratchDir, { recursive: true, mode: 0o700 });
    // Em série: o container é único e divide CPU/memória com a API.
    for (const scanner of SCANNERS) {
      if (ctx.signal.aborted) throw ctx.signal.reason;
      const bin = find(DEFAULT_BIN[scanner]);
      if (bin === null) {
        throw new ScannerFailure(scanner, "binary not found");
      }
      try {
        outputs.push(
          await runScanner(scanner, bin, {
            root,
            workDir: ctx.scratchDir,
            systemEnv: sysEnv,
            timeoutMs: ctx.timeoutMs,
            trivyCacheDir: defaultTrivyCacheDir(env),
            osvCacheHome: defaultOsvCacheHome(env),
            runners,
          }),
        );
      } catch (e) {
        throw new ScannerFailure(
          scanner,
          e instanceof Error ? e.message : String(e),
        );
      }
      toolVersions[scanner] = PINNED[scanner];
    }
    return { input: toNormalizerInput(outputs), toolVersions };
  };
}

/** Subdiretório de relatórios dos scanners dentro do diretório do job. */
export const scanScratch = (jobDir: string) => join(jobDir, "scan");
