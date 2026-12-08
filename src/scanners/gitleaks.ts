import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Versão do gitleaks fixada (spec v2.0, KAN-31). */
export const GITLEAKS_VERSION = "8.30.1";

/** Config fixa: regras padrão. Impede que um `.gitleaks.toml` da árvore do cliente desligue regras. */
const FIXED_CONFIG = "[extend]\nuseDefault = true\n";
const REDACTED = "REDACTED";

export interface GitleaksRuntime {
  /** Binário do gitleaks. */
  bin: string;
  /** Diretório de trabalho descartável (fora da árvore) para config e relatório. */
  workDir: string;
  /** Variáveis mínimas do sistema (PATH, SystemRoot...). */
  systemEnv: Record<string, string>;
  timeoutMs: number;
  maxTargetMegabytes?: number;
}

/** Achado já normalizado: nunca carrega o valor do segredo nem o trecho que o contém. */
export interface GitleaksFinding {
  scanner: "gitleaks";
  ruleId: string;
  description: string;
  /** Caminho relativo à raiz da árvore, com `/`. */
  file: string;
  startLine: number;
  endLine: number;
  startColumn: number;
  endColumn: number;
  entropy: number;
}

export class GitleaksError extends Error {}

/** Linha de comando fixa. Nenhum parâmetro vem do cliente, do Pi ou do modelo. */
export function gitleaksArgs(
  root: string,
  configPath: string,
  reportPath: string,
  maxMb: number,
): string[] {
  return [
    "dir",
    root,
    "--config",
    configPath,
    "--report-format",
    "json",
    "--report-path",
    reportPath,
    "--redact=100",
    "--no-banner",
    "--no-color",
    "--exit-code",
    "0",
    "--log-level",
    "error",
    "--max-target-megabytes",
    String(maxMb),
  ];
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/**
 * Converte o relatório bruto. Falha fechado se algum valor não vier mascarado:
 * o segredo não pode chegar ao disco do job nem ao Pi (RN-33).
 */
export function normalizeGitleaks(
  raw: unknown,
  root: string,
): GitleaksFinding[] {
  if (!Array.isArray(raw)) throw new GitleaksError("invalid report");
  const prefix = `${root.replace(/\\/g, "/").replace(/\/+$/, "")}/`;
  return raw.map((r) => {
    if (typeof r !== "object" || r === null) {
      throw new GitleaksError("invalid entry in the report");
    }
    const o = r as Record<string, unknown>;
    // O valor do segredo (`Secret`) precisa vir trocado. O `Match` é a linha inteira
    // com contexto (ex.: `highEntropySecret = "REDACTED"`): o --redact=100 troca o
    // segredo também ali, então exigimos a troca sem exigir que o Match seja
    // literalmente "REDACTED". Nenhum dos dois é propagado para o Finding.
    const match = str(o.Match);
    if (
      o.Secret !== REDACTED ||
      (match !== REDACTED && !match.includes(REDACTED))
    ) {
      throw new GitleaksError("unmasked secret in the report");
    }
    let file = str(o.File).replace(/\\/g, "/");
    if (file.startsWith(prefix)) file = file.slice(prefix.length);
    return {
      scanner: "gitleaks",
      ruleId: str(o.RuleID),
      description: str(o.Description),
      file,
      startLine: num(o.StartLine),
      endLine: num(o.EndLine),
      startColumn: num(o.StartColumn),
      endColumn: num(o.EndColumn),
      entropy: num(o.Entropy),
    };
  });
}

/** Confere que o binário é exatamente a versão fixada. */
export async function assertPinnedGitleaks(rt: GitleaksRuntime): Promise<void> {
  const p = Bun.spawn([rt.bin, "version"], {
    env: rt.systemEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const out = (await new Response(p.stdout).text()).trim();
  await p.exited;
  if (out !== GITLEAKS_VERSION) {
    throw new GitleaksError(
      `gitleaks is not the pinned version: expected ${GITLEAKS_VERSION}, got "${out}"`,
    );
  }
}

/** Roda o gitleaks na árvore e devolve achados normalizados e mascarados. */
export async function runGitleaks(
  root: string,
  rt: GitleaksRuntime,
): Promise<GitleaksFinding[]> {
  await assertPinnedGitleaks(rt);
  const dir = mkdtempSync(join(rt.workDir, "gitleaks-"));
  try {
    const configPath = join(dir, "gitleaks.toml");
    const reportPath = join(dir, "report.json");
    writeFileSync(configPath, FIXED_CONFIG, { mode: 0o600 });
    const proc = Bun.spawn(
      [
        rt.bin,
        ...gitleaksArgs(
          root,
          configPath,
          reportPath,
          rt.maxTargetMegabytes ?? 5,
        ),
      ],
      {
        cwd: dir,
        env: rt.systemEnv,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      },
    );
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill();
    }, rt.timeoutMs);
    const code = await proc.exited;
    clearTimeout(timer);
    if (timedOut) throw new GitleaksError("gitleaks timed out");
    if (code !== 0)
      throw new GitleaksError(`gitleaks exited with code ${code}`);
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(reportPath, "utf8"));
    } catch {
      throw new GitleaksError("unreadable gitleaks report");
    }
    return normalizeGitleaks(raw, root);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
