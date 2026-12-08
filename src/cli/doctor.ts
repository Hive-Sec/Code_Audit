import { constants, accessSync, existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { GITLEAKS_VERSION, assertPinnedGitleaks } from "../scanners/gitleaks";
import { OSV_VERSION, assertPinnedOsv } from "../scanners/osv";
import { SEMGREP_VERSION, assertPinnedSemgrep } from "../scanners/semgrep";
import { TRIVY_VERSION, assertPinnedTrivy } from "../scanners/trivy";
import type { HiveConfig } from "./config";
import type { ScannerName } from "./types";

type Env = Record<string, string | undefined>;

/** Versões fixadas: vêm dos próprios módulos de scanner, não são redeclaradas. */
export const PINNED: Record<ScannerName, string> = {
  gitleaks: GITLEAKS_VERSION,
  semgrep: SEMGREP_VERSION,
  trivy: TRIVY_VERSION,
  osv: OSV_VERSION,
};

/** Nome do executável procurado no PATH quando a config não define caminho. */
export const DEFAULT_BIN: Record<ScannerName, string> = {
  gitleaks: "gitleaks",
  semgrep: "semgrep",
  trivy: "trivy",
  osv: "osv-scanner",
};

/** Nome exibido (o OSV aparece como o binário, conforme §6.3). */
export const DISPLAY_NAME: Record<ScannerName, string> = {
  gitleaks: "gitleaks",
  semgrep: "semgrep",
  trivy: "trivy",
  osv: "osv-scanner",
};

export const INSTALL_HINT: Record<ScannerName, string> = {
  gitleaks: `install gitleaks ${GITLEAKS_VERSION} from https://github.com/gitleaks/gitleaks/releases/tag/v${GITLEAKS_VERSION} (verify the checksum)`,
  semgrep: `pip install semgrep==${SEMGREP_VERSION}`,
  trivy: `install trivy ${TRIVY_VERSION} from https://github.com/aquasecurity/trivy/releases/tag/v${TRIVY_VERSION}`,
  osv: `go install github.com/google/osv-scanner/v2/cmd/osv-scanner@v${OSV_VERSION}`,
};

/** Ambiente mínimo repassado aos scanners: sem credenciais nem variáveis do usuário. */
export function systemEnv(env: Env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of [
    "PATH",
    "HOME",
    "TMPDIR",
    "TEMP",
    "TMP",
    "SystemRoot",
    "USERPROFILE",
    "LANG",
  ]) {
    const v = env[k];
    if (v !== undefined) out[k] = v;
  }
  return out;
}

export function binFor(scanner: ScannerName, config: HiveConfig): string {
  return config.scanners[scanner] ?? DEFAULT_BIN[scanner];
}

/**
 * Localiza o executável. Caminho explícito precisa existir e ser executável;
 * nome simples é procurado no PATH informado. Devolve null se não achar.
 */
export function resolveBinary(
  bin: string,
  pathEnv: string | undefined,
  cwd: string = process.cwd(),
): string | null {
  if (bin.includes("/") || bin.includes("\\") || isAbsolute(bin)) {
    const full = resolve(cwd, bin);
    try {
      if (!statSync(full).isFile()) return null;
      accessSync(full, constants.X_OK);
      return full;
    } catch {
      return null;
    }
  }
  return Bun.which(bin, { PATH: pathEnv ?? "" });
}

export type BinaryStatus = "ok" | "missing" | "wrong-version";

export interface BinaryCheck {
  scanner: ScannerName;
  /** Valor configurado (nome ou caminho). */
  bin: string;
  /** Caminho resolvido; null se não encontrado. */
  path: string | null;
  expected: string;
  /** Versão encontrada quando conhecida. */
  found: string | null;
  status: BinaryStatus;
  /** Mensagem acionável quando status != ok. */
  detail: string;
}

/** Delega a conferência de versão aos `assertPinned*` dos scanners. */
async function assertPinned(
  scanner: ScannerName,
  bin: string,
  env: Record<string, string>,
): Promise<void> {
  // assertPinned* só usa `bin` e `systemEnv`; o restante do runtime não é tocado
  const base = { bin, systemEnv: env, workDir: "", timeoutMs: 0 };
  if (scanner === "gitleaks") return assertPinnedGitleaks(base);
  if (scanner === "semgrep") return assertPinnedSemgrep(base);
  if (scanner === "trivy") return assertPinnedTrivy({ ...base, cacheDir: "" });
  return assertPinnedOsv({ ...base, cacheHome: "" });
}

export interface DetectOptions {
  env: Env;
  cwd: string;
  /** Injetável para teste: localização do binário. */
  resolveBinary?: typeof resolveBinary;
}

export async function checkBinary(
  scanner: ScannerName,
  config: HiveConfig,
  opts: DetectOptions,
): Promise<BinaryCheck> {
  const bin = binFor(scanner, config);
  const expected = PINNED[scanner];
  const find = opts.resolveBinary ?? resolveBinary;
  const path = find(bin, opts.env.PATH, opts.cwd);
  if (path === null) {
    return {
      scanner,
      bin,
      path,
      expected,
      found: null,
      status: "missing",
      detail: `binary "${bin}" not found; ${INSTALL_HINT[scanner]}`,
    };
  }
  try {
    await assertPinned(scanner, path, systemEnv(opts.env));
    return {
      scanner,
      bin,
      path,
      expected,
      found: expected,
      status: "ok",
      detail: "",
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const got = /got "(.*)"$/s.exec(message)?.[1];
    return {
      scanner,
      bin,
      path,
      expected,
      found: got === undefined || got === "" ? null : got,
      status: "wrong-version",
      detail: `${message}; ${INSTALL_HINT[scanner]}`,
    };
  }
}

export function defaultTrivyCacheDir(env: Env): string {
  const base = env.XDG_CACHE_HOME || join(env.HOME || homedir(), ".cache");
  return join(base, "trivy");
}

export function defaultOsvCacheHome(env: Env): string {
  return env.XDG_CACHE_HOME || join(env.HOME || homedir(), ".cache");
}

export function trivyCacheDir(config: HiveConfig, env: Env): string {
  return config.trivy.cacheDir ?? defaultTrivyCacheDir(env);
}

export function osvCacheHome(config: HiveConfig, env: Env): string {
  return config.osv.cacheHome ?? defaultOsvCacheHome(env);
}

export interface CacheCheck {
  name: "trivy-db" | "osv-db";
  path: string;
  ok: boolean;
  detail: string;
}

function readableDir(path: string): boolean {
  try {
    if (!statSync(path).isDirectory()) return false;
    accessSync(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

/** Bases offline: o Trivy e o OSV rodam sem rede, então a base precisa estar no disco. */
export function checkCaches(config: HiveConfig, env: Env): CacheCheck[] {
  const trivyDir = trivyCacheDir(config, env);
  const trivyDb = join(trivyDir, "db", "trivy.db");
  const osvHome = osvCacheHome(config, env);
  const osvDir = join(osvHome, "osv-scalibr");
  return [
    existsSync(trivyDb)
      ? { name: "trivy-db", path: trivyDb, ok: true, detail: "" }
      : {
          name: "trivy-db",
          path: trivyDb,
          ok: false,
          detail: `Trivy DB not found; run: trivy image --download-db-only --cache-dir ${trivyDir}`,
        },
    readableDir(osvDir)
      ? { name: "osv-db", path: osvDir, ok: true, detail: "" }
      : {
          name: "osv-db",
          path: osvDir,
          ok: false,
          detail: `OSV offline databases not found; run with XDG_CACHE_HOME=${osvHome}: osv-scanner scan source --offline-vulnerabilities --download-offline-databases <dir>`,
        },
  ];
}
