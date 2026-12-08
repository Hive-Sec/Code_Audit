import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  type Finding,
  type NormalizerInput,
  normalize,
} from "../../normalizer/normalize";
import {
  type GitleaksFinding,
  gitleaksArgs,
  runGitleaks,
} from "../../scanners/gitleaks";
import { type OsvFinding, osvArgs, runOsv } from "../../scanners/osv";
import {
  type SemgrepFinding,
  runSemgrep,
  semgrepArgs,
} from "../../scanners/semgrep";
import { type TrivyFinding, runTrivy, trivyArgs } from "../../scanners/trivy";
import { ConfigError, type HiveConfig, loadConfig } from "../config";
import {
  DISPLAY_NAME,
  INSTALL_HINT,
  PINNED,
  binFor,
  osvCacheHome,
  resolveBinary,
  systemEnv,
  trivyCacheDir,
} from "../doctor";
import { type Progress, silentProgress, ttyProgress } from "../progress";
import { renderJson } from "../render/json";
import { renderMarkdown } from "../render/markdown";
import {
  type Colors,
  makeColors,
  renderBanner,
  renderText,
} from "../render/pretty";
import { renderSarif } from "../render/sarif";
import {
  type AuditResult,
  FAIL_ON,
  FORMATS,
  type FailOn,
  type Format,
  type OutStream,
  SCANNERS,
  type ScannerName,
  type ScannerRun,
  isOneOf,
} from "../types";

/** Tempo limite por scanner. */
export const SCANNER_TIMEOUT_MS = 10 * 60 * 1000;

/** §9: códigos de saída estáveis para CI. */
export const EXIT_OK = 0;
export const EXIT_FINDINGS = 1;
export const EXIT_ERROR = 2;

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

/** Opções cruas vindas do parser de argumentos. */
export interface AuditOptions {
  target: string;
  scanner?: string[];
  format?: string;
  output?: string;
  failOn?: string;
  config?: string;
  jobs?: string;
  quiet?: boolean;
  verbose?: boolean;
  color?: boolean;
}

export interface CliContext {
  stdout: OutStream;
  stderr: OutStream;
  env: Record<string, string | undefined>;
  cwd: string;
  now?: () => Date;
  /** Relógio monotônico em ms para durações. */
  clock?: () => number;
}

export interface AuditDeps extends CliContext {
  /** Injetável para teste: scanners fake, sem binário real. */
  runners?: Partial<ScannerRunners>;
  /** Injetável para teste: detecção de binário fake. */
  resolveBinary?: typeof resolveBinary;
  /** Injetável para teste: ids determinísticos dos findings. */
  newId?: () => string;
  /** Injetável para teste: progresso a usar quando o modo TTY está ligado. */
  progress?: Progress;
}

class UsageError extends Error {}

interface Failure {
  scanner: ScannerName;
  message: string;
}

const RANK: Record<Exclude<FailOn, "never">, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

/** Há achado com severidade ≥ `--fail-on`? */
export function meetsFailOn(findings: Finding[], failOn: FailOn): boolean {
  if (failOn === "never") return false;
  const min = RANK[failOn];
  return findings.some((f) => RANK[f.severity] >= min);
}

export interface ResolvedAuditSettings {
  scanners: ScannerName[];
  format: Format;
  failOn: FailOn;
  jobs: number;
}

/** Flag > config > padrão; valores inválidos são erro de uso (exit 2). */
export function resolveSettings(
  opts: AuditOptions,
  config: HiveConfig,
): ResolvedAuditSettings {
  const requested = opts.scanner ?? [];
  for (const s of requested) {
    if (!isOneOf(SCANNERS, s)) {
      throw new UsageError(
        `unknown scanner "${s}" (expected one of: ${SCANNERS.join(", ")})`,
      );
    }
  }
  // mantém a ordem canônica (§6.3) e remove repetição
  const scanners =
    requested.length === 0
      ? [...SCANNERS]
      : SCANNERS.filter((s) => requested.includes(s));
  const format = opts.format ?? config.output.format ?? "pretty";
  if (!isOneOf(FORMATS, format)) {
    throw new UsageError(
      `invalid --format "${format}" (expected one of: ${FORMATS.join(", ")})`,
    );
  }
  const failOn = opts.failOn ?? config.output.failOn ?? "never";
  if (!isOneOf(FAIL_ON, failOn)) {
    throw new UsageError(
      `invalid --fail-on "${failOn}" (expected one of: ${FAIL_ON.join(", ")})`,
    );
  }
  const jobsRaw = opts.jobs ?? "1";
  if (!/^[1-9]\d*$/.test(jobsRaw)) {
    throw new UsageError(
      `invalid --jobs "${jobsRaw}" (expected a positive integer)`,
    );
  }
  return { scanners, format, failOn, jobs: Number(jobsRaw) };
}

type ScannerOutput =
  | { scanner: "gitleaks"; findings: GitleaksFinding[] }
  | { scanner: "semgrep"; findings: SemgrepFinding[] }
  | { scanner: "trivy"; findings: TrivyFinding[] }
  | { scanner: "osv"; findings: OsvFinding[] };

interface ScanEnv {
  root: string;
  workDir: string;
  config: HiveConfig;
  env: Record<string, string>;
  runners: ScannerRunners;
}

/** Executa um scanner pelo módulo existente; nenhum parsing de relatório acontece aqui. */
async function runOne(
  scanner: ScannerName,
  bin: string,
  s: ScanEnv,
): Promise<ScannerOutput> {
  const base = {
    bin,
    workDir: s.workDir,
    systemEnv: s.env,
    timeoutMs: SCANNER_TIMEOUT_MS,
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
          cacheDir: trivyCacheDir(s.config, s.env),
        }),
      };
    case "osv":
      return {
        scanner,
        findings: await s.runners.osv(s.root, {
          ...base,
          cacheHome: osvCacheHome(s.config, s.env),
        }),
      };
  }
}

/** Linha de comando para `--verbose`; caminhos temporários como marcadores, sem segredo. */
export function describeCommand(
  scanner: ScannerName,
  bin: string,
  root: string,
  config: HiveConfig,
  env: Record<string, string | undefined>,
): string {
  const args =
    scanner === "gitleaks"
      ? gitleaksArgs(root, "<work>/gitleaks.toml", "<work>/report.json", 5)
      : scanner === "semgrep"
        ? semgrepArgs(root, "<work>/rules.yml", "<work>/report.json")
        : scanner === "trivy"
          ? trivyArgs(root, trivyCacheDir(config, env), "<work>/report.json")
          : osvArgs(root, "<work>/report.json");
  return [bin, ...args]
    .map((a) => (/\s/.test(a) ? JSON.stringify(a) : a))
    .join(" ");
}

/** Mensagem acionável para falha de scanner (timeout ganha o limite, versão ganha a dica). */
function failureMessage(scanner: ScannerName, e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/timed out/i.test(msg)) {
    return `${msg} (limit ${SCANNER_TIMEOUT_MS / 1000}s)`;
  }
  if (/pinned version/i.test(msg)) return `${msg}; ${INSTALL_HINT[scanner]}`;
  return msg;
}

/** Pool simples: no máximo `limit` tarefas ao mesmo tempo, na ordem dada. */
async function pool<T>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++] as T;
      await fn(item);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
}

function render(
  format: Format,
  result: AuditResult,
  c: Colors,
  quiet: boolean,
): string {
  switch (format) {
    case "json":
      return renderJson(result);
    case "sarif":
      return renderSarif(result);
    case "markdown":
      return renderMarkdown(result);
    case "pretty":
      return renderText(result, { colors: c, quiet, fancy: true });
    case "table":
      return renderText(result, { colors: c, quiet, fancy: false });
  }
}

/** `hive audit <path>`: scanners → normalize → render (§12). Devolve o exit code. */
export async function runAudit(
  opts: AuditOptions,
  deps: AuditDeps,
): Promise<number> {
  const now = deps.now ?? (() => new Date());
  const clock = deps.clock ?? (() => performance.now());
  const err = (line: string) => deps.stderr.write(`${line}\n`);
  const startedAt = clock();

  let config: HiveConfig;
  let settings: ResolvedAuditSettings;
  try {
    config = loadConfig(opts.config, deps.env, deps.cwd).config;
    settings = resolveSettings(opts, config);
  } catch (e) {
    if (e instanceof ConfigError || e instanceof UsageError) {
      err(`error: ${e.message}`);
      return EXIT_ERROR;
    }
    throw e;
  }

  // §6.6: cor, banner e progresso só em TTY sem --no-color; arquivo nunca leva ANSI
  const colorAllowed =
    opts.color !== false &&
    !deps.env.NO_COLOR &&
    deps.stdout.isTTY === true &&
    opts.output === undefined;
  const format: Format =
    settings.format === "pretty" && !colorAllowed ? "table" : settings.format;
  const c = makeColors(format === "pretty");
  const quiet = opts.quiet === true;
  const progress: Progress =
    format === "pretty" && !quiet && deps.stderr.isTTY === true
      ? (deps.progress ??
        ttyProgress(deps.stderr as NodeJS.WritableStream, makeColors(true)))
      : silentProgress(deps.stderr);

  // 3. alvo precisa ser um diretório legível
  const root = resolve(deps.cwd, opts.target);
  try {
    if (!statSync(root).isDirectory()) {
      err(`error: target is not a directory: ${opts.target}`);
      return EXIT_ERROR;
    }
  } catch {
    err(`error: target not found or not readable: ${opts.target}`);
    return EXIT_ERROR;
  }

  if (format === "pretty" && !quiet) {
    deps.stdout.write(
      renderBanner(opts.target, settings.scanners.length, now(), c),
    );
  }

  const runners: ScannerRunners = { ...REAL_RUNNERS, ...deps.runners };
  const find = deps.resolveBinary ?? resolveBinary;
  const env = systemEnv(deps.env);
  const failures: Failure[] = [];
  const outputs = new Map<ScannerName, ScannerOutput>();
  const runs = new Map<ScannerName, ScannerRun>();

  // falha fechada (§9): scanner com erro nunca vira "sem achados"; nenhum relatório parcial
  const abort = (list: Failure[]): number => {
    progress.stop();
    for (const scanner of settings.scanners) {
      for (const f of list.filter((x) => x.scanner === scanner)) {
        err(`error: ${DISPLAY_NAME[f.scanner]} failed: ${f.message}`);
      }
    }
    err(
      `error: audit aborted — ${list.length} scanner${list.length === 1 ? "" : "s"} failed; no report was produced`,
    );
    return EXIT_ERROR;
  };

  progress.begin(["check", ...settings.scanners, "normalize", "report"]);

  // check: binário presente antes de qualquer execução (mensagem com instalação)
  const bins = new Map<ScannerName, string>();
  for (const scanner of settings.scanners) {
    const bin = binFor(scanner, config);
    const path = find(bin, deps.env.PATH, deps.cwd);
    if (path === null) {
      failures.push({
        scanner,
        message: `binary "${bin}" not found; ${INSTALL_HINT[scanner]}`,
      });
    } else {
      bins.set(scanner, path);
    }
  }
  progress.step("check");
  if (failures.length > 0) {
    for (const f of failures)
      progress.scannerFail(f.scanner, "binary not found");
    return abort(failures);
  }

  const workDir = mkdtempSync(join(tmpdir(), "hive-cli-"));
  try {
    await pool(settings.scanners, settings.jobs, async (scanner) => {
      const bin = bins.get(scanner) as string;
      const version = PINNED[scanner];
      if (opts.verbose) {
        progress.log(
          `debug: ${DISPLAY_NAME[scanner]}: ${describeCommand(scanner, bin, root, config, deps.env)}`,
        );
      }
      progress.scannerStart(scanner, version);
      const t0 = clock();
      try {
        const out = await runOne(scanner, bin, {
          root,
          workDir,
          config,
          env,
          runners,
        });
        const ms = clock() - t0;
        outputs.set(scanner, out);
        runs.set(scanner, {
          scanner,
          version,
          duration_ms: Math.round(ms),
          findings: out.findings.length,
        });
        progress.scannerDone(scanner, version, out.findings.length, ms);
      } catch (e) {
        const message = failureMessage(scanner, e);
        failures.push({ scanner, message });
        progress.scannerFail(scanner, message);
      }
    });
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }

  if (failures.length > 0) return abort(failures);

  let result: AuditResult;
  let text: string;
  try {
    const input: NormalizerInput = {};
    for (const out of outputs.values()) {
      if (out.scanner === "gitleaks") input.gitleaks = out.findings;
      else if (out.scanner === "semgrep") input.semgrep = out.findings;
      else if (out.scanner === "trivy") input.trivy = out.findings;
      else input.osv = out.findings;
    }
    const normalized = normalize(
      input,
      deps.newId ? { newId: deps.newId } : {},
    );
    progress.step("normalize");
    result = {
      target: opts.target,
      generatedAt: now(),
      durationMs: clock() - startedAt,
      scanners: settings.scanners.map((s) => runs.get(s) as ScannerRun),
      findings: normalized.findings,
      duplicates: normalized.duplicates,
    };
    text = render(format, result, c, quiet);
    progress.step("report");
  } catch (e) {
    progress.stop();
    err(`error: ${e instanceof Error ? e.message : String(e)}`);
    return EXIT_ERROR;
  }
  progress.stop();

  if (opts.output !== undefined) {
    try {
      writeFileSync(resolve(deps.cwd, opts.output), text, { mode: 0o644 });
    } catch (e) {
      err(
        `error: cannot write ${opts.output}: ${e instanceof Error ? e.message : String(e)}`,
      );
      return EXIT_ERROR;
    }
  } else {
    deps.stdout.write(text);
  }

  return meetsFailOn(result.findings, settings.failOn)
    ? EXIT_FINDINGS
    : EXIT_OK;
}
