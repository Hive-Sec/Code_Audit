import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

/** Versão do OSV-Scanner fixada. */
export const OSV_VERSION = "2.7.0";

export interface OsvRuntime {
  bin: string;
  /**
   * Diretório-base de cache onde ficam as bases (`osv-scalibr/<ecossistema>/all.zip`),
   * atualizadas fora do job e montadas só para leitura.
   */
  cacheHome: string;
  /** Diretório de trabalho descartável (fora da árvore): cwd e relatório. */
  workDir: string;
  systemEnv: Record<string, string>;
  timeoutMs: number;
}

export type OsvSeverity = "critical" | "high" | "medium" | "low" | "info";

export interface OsvFinding {
  scanner: "osv";
  kind: "vulnerability";
  /** Identificador OSV (normalmente GHSA). */
  id: string;
  /** CVE e outros identificadores, para deduplicar com o Trivy. */
  aliases: string[];
  title: string;
  severity: OsvSeverity;
  cvss: number | null;
  ecosystem: string;
  pkg: string;
  installedVersion: string;
  fixedVersion: string | null;
  /** Relativo à raiz da árvore, com `/`. */
  file: string;
}

export class OsvError extends Error {}

/** Linha de comando fixa: sem rede, só base local, sem baixar nada. */
export function osvArgs(root: string, reportPath: string): string[] {
  return [
    "scan",
    "source",
    "--offline",
    "--offline-vulnerabilities",
    "--format",
    "json",
    "--output-file",
    reportPath,
    "--verbosity",
    "error",
    "--recursive",
    root,
  ];
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const LEVELS: Record<string, OsvSeverity> = {
  CRITICAL: "critical",
  HIGH: "high",
  MODERATE: "medium",
  MEDIUM: "medium",
  LOW: "low",
};

function fromScore(n: number | null): OsvSeverity {
  if (n === null) return "info";
  if (n >= 9) return "critical";
  if (n >= 7) return "high";
  if (n >= 4) return "medium";
  return n > 0 ? "low" : "info";
}

function fixedIn(vuln: Obj, pkg: string): string | null {
  for (const a of list(vuln.affected)) {
    if (!isObj(a) || !isObj(a.package) || a.package.name !== pkg) continue;
    for (const r of list(a.ranges)) {
      if (!isObj(r)) continue;
      for (const e of list(r.events)) {
        if (isObj(e) && typeof e.fixed === "string") return e.fixed;
      }
    }
  }
  return null;
}

/** Converte o relatório do OSV-Scanner, copiando só campos conhecidos. */
export function normalizeOsv(raw: unknown, root: string): OsvFinding[] {
  if (!isObj(raw)) throw new OsvError("invalid report");
  const prefix = `${root.replace(/\\/g, "/").replace(/\/+$/, "")}/`;
  const out: OsvFinding[] = [];
  for (const r of list(raw.results)) {
    if (!isObj(r) || !isObj(r.source)) throw new OsvError("invalid result");
    let file = str(r.source.path).replace(/\\/g, "/");
    if (file.startsWith(prefix)) file = file.slice(prefix.length);
    for (const p of list(r.packages)) {
      if (!isObj(p) || !isObj(p.package)) throw new OsvError("invalid package");
      const pkg = str(p.package.name);
      // pontuação máxima por grupo de identificadores equivalentes
      const scores = new Map<string, number>();
      for (const g of list(p.groups)) {
        if (!isObj(g)) continue;
        const score = Number.parseFloat(str(g.max_severity));
        if (Number.isFinite(score)) {
          for (const id of list(g.ids)) scores.set(str(id), score);
        }
      }
      for (const v of list(p.vulnerabilities)) {
        if (!isObj(v)) throw new OsvError("invalid vulnerability");
        const id = str(v.id);
        const cvss = scores.get(id) ?? null;
        const level = isObj(v.database_specific)
          ? LEVELS[str(v.database_specific.severity).toUpperCase()]
          : undefined;
        out.push({
          scanner: "osv",
          kind: "vulnerability",
          id,
          aliases: list(v.aliases)
            .map(str)
            .filter((s) => s !== ""),
          title: str(v.summary) || id,
          severity: level ?? fromScore(cvss),
          cvss,
          ecosystem: str(p.package.ecosystem),
          pkg,
          installedVersion: str(p.package.version),
          fixedVersion: fixedIn(v, pkg),
          file,
        });
      }
    }
  }
  return out;
}

/** Confere que o binário é exatamente a versão fixada. */
export async function assertPinnedOsv(rt: OsvRuntime): Promise<void> {
  const p = Bun.spawn([rt.bin, "--version"], {
    env: rt.systemEnv,
    stdout: "pipe",
    stderr: "ignore",
  });
  const out = (await new Response(p.stdout).text()).trim();
  await p.exited;
  const first = out.split("\n")[0]?.trim() ?? "";
  if (first !== `osv-scanner version: ${OSV_VERSION}`) {
    throw new OsvError(
      `OSV-Scanner is not the pinned version: expected ${OSV_VERSION}, got "${first}"`,
    );
  }
}

/** Roda o OSV-Scanner offline na árvore e devolve achados normalizados. */
export async function runOsv(
  root: string,
  rt: OsvRuntime,
): Promise<OsvFinding[]> {
  await assertPinnedOsv(rt);
  const dir = mkdtempSync(join(rt.workDir, "osv-"));
  try {
    const reportPath = join(dir, "report.json");
    // o cache vem de XDG_CACHE_HOME (Linux) ou LOCALAPPDATA (Windows de desenvolvimento)
    const env = {
      ...rt.systemEnv,
      XDG_CACHE_HOME: rt.cacheHome,
      LOCALAPPDATA: rt.cacheHome,
    };
    const proc = Bun.spawn([rt.bin, ...osvArgs(root, reportPath)], {
      cwd: dir,
      env,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill();
    }, rt.timeoutMs);
    const code = await proc.exited;
    clearTimeout(timer);
    if (timedOut) throw new OsvError("OSV-Scanner timed out");
    // 0 = sem achados, 1 = achados, 128 = nenhum pacote encontrado,
    // 127 = base offline ausente para o ecossistema detectado.
    if (code === 128) return [];
    if (code === 127) {
      throw new OsvError(
        "OSV-Scanner offline database is missing for this ecosystem; download it first: osv-scanner scan source --offline-vulnerabilities --download-offline-databases <dir>",
      );
    }
    if (code !== 0 && code !== 1) {
      throw new OsvError(`OSV-Scanner exited with code ${code}`);
    }
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(reportPath, "utf8"));
    } catch {
      throw new OsvError("unreadable OSV-Scanner report");
    }
    return normalizeOsv(raw, root);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
