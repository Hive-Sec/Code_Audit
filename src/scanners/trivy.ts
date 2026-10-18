import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

/** Versão do Trivy fixada. */
export const TRIVY_VERSION = "0.72.0";

export interface TrivyRuntime {
  bin: string;
  /** Diretório das bases locais, atualizadas fora do job e montadas só para leitura. */
  cacheDir: string;
  /** Diretório de trabalho descartável (fora da árvore): é o cwd do Trivy e guarda o relatório. */
  workDir: string;
  systemEnv: Record<string, string>;
  timeoutMs: number;
}

export type TrivySeverity = "critical" | "high" | "medium" | "low" | "info";

interface Base {
  scanner: "trivy";
  id: string;
  title: string;
  severity: TrivySeverity;
  /** Relativo à raiz da árvore, com `/`. */
  file: string;
}

export interface TrivyVulnerability extends Base {
  kind: "vulnerability";
  /** Outros identificadores do mesmo problema (GHSA, CVE), para deduplicar com o OSV. */
  aliases: string[];
  pkg: string;
  installedVersion: string;
  fixedVersion: string | null;
  cvss: number | null;
}

export interface TrivyMisconfig extends Base {
  kind: "misconfig";
  startLine: number;
  endLine: number;
}

export interface TrivyLicense extends Base {
  kind: "license";
  pkg: string;
}

export type TrivyFinding = TrivyVulnerability | TrivyMisconfig | TrivyLicense;

export class TrivyError extends Error {}

/**
 * Linha de comando fixa. Segredos ficam de fora (M-08: o gitleaks é a única fonte),
 * e nada é baixado: sem atualização de base, de checks nem de VEX.
 */
export function trivyArgs(
  root: string,
  cacheDir: string,
  reportPath: string,
): string[] {
  return [
    "fs",
    root,
    "--cache-dir",
    cacheDir,
    "--cache-backend",
    "memory",
    "--scanners",
    "vuln,misconfig,license",
    "--skip-db-update",
    "--skip-java-db-update",
    "--skip-check-update",
    "--skip-vex-repo-update",
    "--offline-scan",
    "--disable-telemetry",
    "--skip-version-check",
    "--no-progress",
    "--quiet",
    "--format",
    "json",
    "--output",
    reportPath,
  ];
}

const SEVERITY: Record<string, TrivySeverity> = {
  CRITICAL: "critical",
  HIGH: "high",
  MEDIUM: "medium",
  LOW: "low",
  UNKNOWN: "info",
};

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? v : 0;
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const sev = (v: unknown): TrivySeverity => SEVERITY[str(v)] ?? "info";

function bestCvss(v: unknown): number | null {
  if (!isObj(v)) return null;
  const scores = Object.values(v)
    .map((s) => (isObj(s) ? num(s.V3Score) : 0))
    .filter((n) => n > 0);
  return scores.length > 0 ? Math.max(...scores) : null;
}

/**
 * Converte o relatório do Trivy. Só copia campos conhecidos: trechos de código
 * das misconfigurações (`CauseMetadata.Code`) e qualquer campo de segredo ficam de fora.
 */
export function normalizeTrivy(raw: unknown, root: string): TrivyFinding[] {
  if (!isObj(raw)) throw new TrivyError("relatório inválido");
  const prefix = `${root.replace(/\\/g, "/").replace(/\/+$/, "")}/`;
  const rel = (p: string) => {
    const f = p.replace(/\\/g, "/");
    return f.startsWith(prefix) ? f.slice(prefix.length) : f;
  };
  const out: TrivyFinding[] = [];
  // Trivy omite "Results" quando não há nada a reportar
  for (const r of list(raw.Results)) {
    if (!isObj(r)) throw new TrivyError("resultado inválido");
    const file = rel(str(r.Target));
    for (const v of list(r.Vulnerabilities)) {
      if (!isObj(v)) throw new TrivyError("vulnerabilidade inválida");
      out.push({
        scanner: "trivy",
        kind: "vulnerability",
        id: str(v.VulnerabilityID),
        aliases: list(v.VendorIDs)
          .map(str)
          .filter((s) => s !== ""),
        title: str(v.Title) || str(v.VulnerabilityID),
        severity: sev(v.Severity),
        file,
        pkg: str(v.PkgName),
        installedVersion: str(v.InstalledVersion),
        fixedVersion: str(v.FixedVersion) || null,
        cvss: bestCvss(v.CVSS),
      });
    }
    for (const m of list(r.Misconfigurations)) {
      if (!isObj(m)) throw new TrivyError("misconfiguração inválida");
      const cause = isObj(m.CauseMetadata) ? m.CauseMetadata : {};
      out.push({
        scanner: "trivy",
        kind: "misconfig",
        id: str(m.ID),
        title: str(m.Title),
        severity: sev(m.Severity),
        file,
        startLine: num(cause.StartLine),
        endLine: num(cause.EndLine),
      });
    }
    for (const l of list(r.Licenses)) {
      if (!isObj(l)) throw new TrivyError("licença inválida");
      out.push({
        scanner: "trivy",
        kind: "license",
        id: str(l.Name),
        title: str(l.Name),
        severity: sev(l.Severity),
        file: l.FilePath ? rel(str(l.FilePath)) : file,
        pkg: str(l.PkgName),
      });
    }
    // segredos nunca entram: o gitleaks é a única fonte (M-08)
    if (list(r.Secrets).length > 0) {
      throw new TrivyError(
        "o Trivy devolveu segredos: detecção deveria estar desligada",
      );
    }
  }
  return out;
}

/** Confere que o binário é exatamente a versão fixada. */
export async function assertPinnedTrivy(rt: TrivyRuntime): Promise<void> {
  const p = Bun.spawn([rt.bin, "--version"], {
    env: rt.systemEnv,
    stdout: "pipe",
    stderr: "ignore",
  });
  const out = (await new Response(p.stdout).text()).trim();
  await p.exited;
  if (out.split("\n")[0]?.trim() !== `Version: ${TRIVY_VERSION}`) {
    throw new TrivyError(
      `Trivy fora da versão fixada: esperado ${TRIVY_VERSION}, veio "${out.split("\n")[0]}"`,
    );
  }
}

/** Roda o Trivy offline na árvore e devolve achados normalizados. */
export async function runTrivy(
  root: string,
  rt: TrivyRuntime,
): Promise<TrivyFinding[]> {
  await assertPinnedTrivy(rt);
  const dir = mkdtempSync(join(rt.workDir, "trivy-"));
  try {
    const reportPath = join(dir, "report.json");
    const proc = Bun.spawn(
      [rt.bin, ...trivyArgs(root, rt.cacheDir, reportPath)],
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
    if (timedOut) throw new TrivyError("Trivy excedeu o tempo limite");
    if (code !== 0) throw new TrivyError(`Trivy saiu com código ${code}`);
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(reportPath, "utf8"));
    } catch {
      throw new TrivyError("relatório do Trivy ilegível");
    }
    return normalizeTrivy(raw, root);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
