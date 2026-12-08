import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { maskEvidence } from "./mask";

/** Versão da CLI fixada para evitar mudanças silenciosas no motor. */
export const SEMGREP_VERSION = "1.183.0";

// Regras próprias versionadas no pacote; nunca lê configuração do repositório cliente.
const FIXED_RULES = readFileSync(
  join(import.meta.dir, "semgrep-rules.yml"),
  "utf8",
);

export interface SemgrepRuntime {
  /** Caminho do binário fixado pelo provisionamento do worker. */
  bin: string;
  /** Diretório descartável, fora da árvore do cliente. */
  workDir: string;
  /** Ambiente mínimo do worker, sem credenciais de cliente. */
  systemEnv: Record<string, string>;
  timeoutMs: number;
}

export interface SemgrepFinding {
  scanner: "semgrep";
  ruleId: string;
  title: string;
  severity: "high" | "medium" | "low";
  file: string;
  startLine: number;
  endLine: number;
  evidence: string;
  cwe: string | null;
}

export class SemgrepError extends Error {}

/** Argumentos fechados; a opção interna de ignore depende da versão exata fixada. */
export const SEMGREP_EXCLUDES = [
  "node_modules",
  ".git",
  ".history",
  "dist",
  "build",
  "coverage",
  ".next",
  ".nuxt",
  ".venv",
  "venv",
  "__pycache__",
  "target",
] as const;

/**
 * Diretórios de dependência/gerados, nunca alvo da auditoria. São padrão FIXO da
 * HIVE (não vêm do cliente), então não reabrem o vetor de supressão do KAN-94 —
 * o `--no-git-ignore`/`--x-ignore-semgrepignore-files` continuam impedindo o
 * cliente de esconder código próprio via .gitignore/.semgrepignore.
 */
export function semgrepArgs(
  root: string,
  rulesPath: string,
  reportPath: string,
): string[] {
  const excludes = SEMGREP_EXCLUDES.flatMap((dir) => ["--exclude", dir]);
  return [
    "scan",
    "--config",
    rulesPath,
    "--json",
    "--output",
    reportPath,
    "--metrics",
    "off",
    "--no-git-ignore",
    "--x-ignore-semgrepignore-files",
    ...excludes,
    "--jobs",
    "1",
    root,
  ];
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

function safeRelativePath(file: string, root: string): string {
  const normalizedRoot = root.replace(/\\/g, "/").replace(/\/+$/, "");
  let normalizedFile = file.replace(/\\/g, "/");
  const prefix = `${normalizedRoot}/`;
  if (normalizedFile.startsWith(prefix)) {
    normalizedFile = normalizedFile.slice(prefix.length);
  } else if (isAbsolute(file) || /^[A-Za-z]:\//.test(normalizedFile)) {
    throw new SemgrepError("finding path is outside the scan root");
  }
  const rel = relative(".", normalizedFile).split(sep).join("/");
  if (
    rel === "" ||
    rel === "." ||
    rel === ".." ||
    rel.startsWith("../") ||
    normalizedFile.startsWith("/") ||
    isAbsolute(normalizedFile) ||
    /^[A-Za-z]:/.test(rel)
  ) {
    throw new SemgrepError("invalid finding path");
  }
  return rel;
}

function cweFrom(metadata: unknown): string | null {
  if (!isObj(metadata)) return null;
  const candidates = Array.isArray(metadata.cwe)
    ? metadata.cwe
    : [metadata.cwe];
  for (const candidate of candidates) {
    const match = str(candidate).match(/\bCWE-\d{1,5}\b/);
    if (match) return match[0];
  }
  return null;
}

/** Extrai o tipo do erro do Semgrep (string ou `["PartialParsing", spans]`). */
function errorKind(err: unknown): string {
  if (!isObj(err)) return "unknown";
  const t = err.type;
  return Array.isArray(t)
    ? String(t[0])
    : typeof t === "string"
      ? t
      : "unknown";
}

/** Converte JSON do Semgrep, recusando relatórios parciais e caminhos fora do escopo. */
export function normalizeSemgrep(raw: unknown, root: string): SemgrepFinding[] {
  if (
    !isObj(raw) ||
    !Array.isArray(raw.results) ||
    !Array.isArray(raw.errors)
  ) {
    throw new SemgrepError("invalid report");
  }
  // "PartialParsing" é aviso do parser: o arquivo ainda foi varrido, só um trecho
  // (ex.: `import("typebox").Static<T>` válido) não fechou no tree-sitter. Não é
  // falha de cobertura de segurança — não derruba o scan. Erro duro (Syntax error
  // etc.) continua fatal, falha fechada.
  const fatal = raw.errors.filter((e) => errorKind(e) !== "PartialParsing");
  if (fatal.length > 0) throw new SemgrepError("Semgrep reported scan errors");
  return raw.results.map((item) => {
    if (
      !isObj(item) ||
      !isObj(item.extra) ||
      !isObj(item.start) ||
      !isObj(item.end)
    ) {
      throw new SemgrepError("invalid finding in the report");
    }
    const startLine = item.start.line;
    const endLine = item.end.line;
    const level = str(item.extra.severity).toUpperCase();
    const severity =
      level === "ERROR"
        ? "high"
        : level === "WARNING"
          ? "medium"
          : level === "INFO"
            ? "low"
            : null;
    const ruleId = str(item.check_id);
    const title = str(item.extra.message).trim();
    const evidence = maskEvidence(str(item.extra.lines)).slice(0, 2000);
    if (
      !Number.isInteger(startLine) ||
      (startLine as number) < 1 ||
      !Number.isInteger(endLine) ||
      (endLine as number) < (startLine as number) ||
      severity === null ||
      ruleId === "" ||
      title === "" ||
      evidence === ""
    ) {
      throw new SemgrepError("invalid finding fields");
    }
    return {
      scanner: "semgrep",
      ruleId,
      title,
      severity,
      file: safeRelativePath(str(item.path), root),
      startLine: startLine as number,
      endLine: endLine as number,
      evidence,
      cwe: cweFrom(item.extra.metadata),
    };
  });
}

export async function assertPinnedSemgrep(rt: SemgrepRuntime): Promise<void> {
  const proc = Bun.spawn([rt.bin, "--version"], {
    env: rt.systemEnv,
    stdout: "pipe",
    stderr: "ignore",
  });
  const output = (await new Response(proc.stdout).text()).trim();
  const code = await proc.exited;
  if (code !== 0 || output !== SEMGREP_VERSION) {
    throw new SemgrepError(
      `Semgrep is not the pinned version: expected ${SEMGREP_VERSION}, got "${output}"`,
    );
  }
}

/** Executa regras HIVE locais, sem métricas; falha fechado em timeout ou erro. */
export async function runSemgrep(
  root: string,
  rt: SemgrepRuntime,
): Promise<SemgrepFinding[]> {
  await assertPinnedSemgrep(rt);
  const dir = mkdtempSync(join(rt.workDir, "semgrep-"));
  try {
    const rulesPath = join(dir, "rules.yml");
    const reportPath = join(dir, "report.json");
    writeFileSync(rulesPath, FIXED_RULES, { mode: 0o600 });
    const proc = Bun.spawn(
      [rt.bin, ...semgrepArgs(root, rulesPath, reportPath)],
      {
        cwd: dir,
        env: {
          ...rt.systemEnv,
          SEMGREP_SEND_METRICS: "off",
          SEMGREP_ENABLE_VERSION_CHECK: "0",
        },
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
    if (timedOut) throw new SemgrepError("Semgrep timed out");
    // A CLI pode retornar 1 por findings; outros códigos falham fechado.
    if (code !== 0 && code !== 1) {
      throw new SemgrepError(`Semgrep exited with code ${code}`);
    }
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(reportPath, "utf8"));
    } catch {
      throw new SemgrepError("unreadable Semgrep report");
    }
    return normalizeSemgrep(raw, root);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
