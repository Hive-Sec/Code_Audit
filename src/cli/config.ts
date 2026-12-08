import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  FAIL_ON,
  FORMATS,
  type FailOn,
  type Format,
  SCANNERS,
  type ScannerName,
  isOneOf,
} from "./types";

/**
 * Configuração do §8. Só caminhos de binário/cache e preferências de saída:
 * nenhum segredo vive aqui.
 */
export interface HiveConfig {
  scanners: Partial<Record<ScannerName, string>>;
  trivy: { cacheDir?: string };
  osv: { cacheHome?: string };
  output: { format?: Format; failOn?: FailOn };
}

export class ConfigError extends Error {}

export const emptyConfig = (): HiveConfig => ({
  scanners: {},
  trivy: {},
  osv: {},
  output: {},
});

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Tabela opcional; chave desconhecida é erro (falha fechada contra digitação errada). */
function table(raw: Obj, name: string, keys: string[], source: string): Obj {
  const t = raw[name];
  if (t === undefined) return {};
  if (!isObj(t)) throw new ConfigError(`${source}: [${name}] must be a table`);
  for (const k of Object.keys(t)) {
    if (!keys.includes(k)) {
      throw new ConfigError(`${source}: unknown key "${name}.${k}"`);
    }
  }
  return t;
}

function optString(t: Obj, key: string, where: string): string | undefined {
  const v = t[key];
  if (v === undefined) return undefined;
  if (typeof v !== "string" || v.trim() === "") {
    throw new ConfigError(`${where} must be a non-empty string`);
  }
  return v;
}

/** Valida o TOML com rigor: tipo errado ou chave desconhecida derruba a execução. */
export function parseConfig(text: string, source: string): HiveConfig {
  let raw: unknown;
  try {
    raw = Bun.TOML.parse(text);
  } catch (e) {
    throw new ConfigError(
      `${source}: invalid TOML (${e instanceof Error ? e.message : String(e)})`,
    );
  }
  if (!isObj(raw)) throw new ConfigError(`${source}: invalid TOML`);
  for (const k of Object.keys(raw)) {
    if (!["scanners", "trivy", "osv", "output"].includes(k)) {
      throw new ConfigError(`${source}: unknown table [${k}]`);
    }
  }
  const cfg = emptyConfig();
  const scanners = table(raw, "scanners", [...SCANNERS], source);
  for (const s of SCANNERS) {
    const bin = optString(scanners, s, `${source}: scanners.${s}`);
    if (bin !== undefined) cfg.scanners[s] = bin;
  }
  const trivy = table(raw, "trivy", ["cache_dir"], source);
  cfg.trivy.cacheDir = optString(
    trivy,
    "cache_dir",
    `${source}: trivy.cache_dir`,
  );
  const osv = table(raw, "osv", ["cache_home"], source);
  cfg.osv.cacheHome = optString(osv, "cache_home", `${source}: osv.cache_home`);
  const output = table(raw, "output", ["format", "fail_on"], source);
  if (output.format !== undefined) {
    if (!isOneOf(FORMATS, output.format)) {
      throw new ConfigError(
        `${source}: output.format must be one of ${FORMATS.join(", ")}`,
      );
    }
    cfg.output.format = output.format;
  }
  if (output.fail_on !== undefined) {
    if (!isOneOf(FAIL_ON, output.fail_on)) {
      throw new ConfigError(
        `${source}: output.fail_on must be one of ${FAIL_ON.join(", ")}`,
      );
    }
    cfg.output.failOn = output.fail_on;
  }
  return cfg;
}

/** Arquivo do projeto sobrepõe o do usuário, chave a chave. */
function merge(base: HiveConfig, over: HiveConfig): HiveConfig {
  const pick = <T extends object>(a: T, b: T): T => {
    const out = { ...a };
    for (const [k, v] of Object.entries(b)) {
      if (v !== undefined) (out as Record<string, unknown>)[k] = v;
    }
    return out;
  };
  return {
    scanners: pick(base.scanners, over.scanners),
    trivy: pick(base.trivy, over.trivy),
    osv: pick(base.osv, over.osv),
    output: pick(base.output, over.output),
  };
}

/** Caminhos implícitos: config do usuário (XDG) e `hive.toml` no diretório atual. */
export function defaultConfigPaths(
  env: Record<string, string | undefined>,
  cwd: string,
): string[] {
  const xdg = env.XDG_CONFIG_HOME || join(env.HOME || homedir(), ".config");
  return [join(xdg, "hive", "config.toml"), join(cwd, "hive.toml")];
}

export interface LoadedConfig {
  config: HiveConfig;
  /** Arquivos efetivamente lidos, na ordem de aplicação. */
  sources: string[];
}

/** `--config` explícito precisa existir; os implícitos são opcionais. */
export function loadConfig(
  explicit: string | undefined,
  env: Record<string, string | undefined>,
  cwd: string,
): LoadedConfig {
  const read = (path: string): HiveConfig => {
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch {
      throw new ConfigError(`cannot read config file ${path}`);
    }
    return parseConfig(text, path);
  };
  if (explicit !== undefined) {
    const path = resolve(cwd, explicit);
    return { config: read(path), sources: [path] };
  }
  let config = emptyConfig();
  const sources: string[] = [];
  for (const path of defaultConfigPaths(env, cwd)) {
    if (!existsSync(path)) continue;
    config = merge(config, read(path));
    sources.push(path);
  }
  return { config, sources };
}
