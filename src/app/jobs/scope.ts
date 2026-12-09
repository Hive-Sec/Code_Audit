// Escopo do job criado pela API (KAN-95, RF-CON-06): nada de texto livre chega
// ao agente. `mode` e `preset` são listas fechadas; `include`/`exclude` são
// caminhos relativos com alfabeto restrito. A existência dos caminhos só é
// conferida no FETCH, sobre a cópia do projeto (src/worker/scope.ts).

export const SCOPE_PRESETS = ["full", "custom"] as const;
export type ScopePreset = (typeof SCOPE_PRESETS)[number];

export interface JobScope {
  preset: ScopePreset;
  include: string[];
  exclude: string[];
}

export const SCOPE_MAX_PATHS = 200;
const SCOPE_PATH_MAX_LENGTH = 1024;
const SCOPE_PATH = /^[A-Za-z0-9._/-]+$/;

export class ScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScopeError";
  }
}

/**
 * Normaliza um caminho do escopo: relativo, só `[A-Za-z0-9._/-]`, sem
 * segmento vazio, `.` ou `..`. Uma barra final é aceita e removida.
 */
export function normalizeScopePath(raw: unknown): string {
  if (typeof raw !== "string" || raw.length === 0) {
    throw new ScopeError("scope paths must be non-empty strings");
  }
  if (raw.length > SCOPE_PATH_MAX_LENGTH || !SCOPE_PATH.test(raw)) {
    throw new ScopeError("scope path has characters outside [A-Za-z0-9._/-]");
  }
  if (raw.startsWith("/")) {
    throw new ScopeError("scope paths must be relative");
  }
  const path = raw.endsWith("/") ? raw.slice(0, -1) : raw;
  for (const segment of path.split("/")) {
    if (segment === "" || segment === "." || segment === "..") {
      throw new ScopeError("scope path has an empty, '.' or '..' segment");
    }
  }
  return path;
}

function pathList(raw: unknown, field: string): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new ScopeError(`${field} must be an array`);
  if (raw.length > SCOPE_MAX_PATHS) {
    throw new ScopeError(`${field} accepts at most ${SCOPE_MAX_PATHS} paths`);
  }
  return [...new Set(raw.map(normalizeScopePath))].sort();
}

function plainObject(raw: unknown, allowed: readonly string[], what: string) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new ScopeError(`${what} must be an object`);
  }
  for (const key of Object.keys(raw)) {
    if (!allowed.includes(key)) throw new ScopeError(`unexpected field ${key}`);
  }
  return raw as Record<string, unknown>;
}

/** Valida o escopo (também usado para reler `jobs.scope` no worker). */
export function parseScope(raw: unknown): JobScope {
  const fields = plainObject(raw, ["preset", "include", "exclude"], "scope");
  const preset = fields.preset;
  if (!SCOPE_PRESETS.includes(preset as ScopePreset)) {
    throw new ScopeError("scope.preset must be 'full' or 'custom'");
  }
  const include = pathList(fields.include, "scope.include");
  const exclude = pathList(fields.exclude, "scope.exclude");
  if (preset === "full" && (include.length > 0 || exclude.length > 0)) {
    throw new ScopeError("scope.preset 'full' takes no include/exclude");
  }
  if (preset === "custom" && include.length === 0 && exclude.length === 0) {
    throw new ScopeError("scope.preset 'custom' needs include or exclude");
  }
  return { preset: preset as ScopePreset, include, exclude };
}

/** Corpo de `POST /api/v1/projects/:name/jobs`. Fix fica para o KAN-100. */
export function parseCreateJobBody(body: unknown): {
  mode: "scan";
  scope: JobScope;
} {
  const fields = plainObject(body, ["mode", "scope"], "body");
  if (fields.mode !== "scan") throw new ScopeError("mode must be 'scan'");
  return { mode: "scan", scope: parseScope(fields.scope) };
}
