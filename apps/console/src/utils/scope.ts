// Validação do escopo no cliente, com as mesmas regras do backend
// (src/app/jobs/scope.ts): caminhos relativos, só `[A-Za-z0-9._/-]`, sem
// segmento vazio, `.` ou `..`, até 200 por lista. O servidor continua sendo a
// fonte de verdade; aqui só evitamos ida e volta com erro óbvio.
import type { JobScope, ScopePreset } from "../api/types";
import { en } from "../i18n/en";

export const SCOPE_MAX_PATHS = 200;
const SCOPE_PATH_MAX_LENGTH = 1024;
const SCOPE_PATH = /^[A-Za-z0-9._/-]+$/;

export interface ScopeForm {
  preset: ScopePreset;
  /** Um caminho por linha. */
  include: string;
  exclude: string;
}

export interface ScopeErrors {
  include?: string;
  exclude?: string;
  form?: string;
}

export type ScopeValidation =
  | { ok: true; scope: JobScope }
  | { ok: false; errors: ScopeErrors };

/** Caminho normalizado, ou a mensagem do erro. */
export function checkScopePath(
  raw: string,
): { path: string } | { error: string } {
  const t = en.review.scopeErrors;
  if (raw.length === 0) return { error: t.empty };
  if (raw.length > SCOPE_PATH_MAX_LENGTH || !SCOPE_PATH.test(raw)) {
    return { error: t.characters(raw) };
  }
  if (raw.startsWith("/")) return { error: t.absolute(raw) };
  const path = raw.endsWith("/") ? raw.slice(0, -1) : raw;
  for (const segment of path.split("/")) {
    if (segment === "" || segment === "." || segment === "..") {
      return { error: t.segment(raw) };
    }
  }
  return { path };
}

export function splitPathLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function checkList(text: string): { paths: string[] } | { error: string } {
  const lines = splitPathLines(text);
  if (lines.length > SCOPE_MAX_PATHS) {
    return { error: en.review.scopeErrors.tooMany(SCOPE_MAX_PATHS) };
  }
  const paths: string[] = [];
  for (const line of lines) {
    const checked = checkScopePath(line);
    if ("error" in checked) return { error: checked.error };
    paths.push(checked.path);
  }
  return { paths: [...new Set(paths)].sort() };
}

export function validateScopeForm(form: ScopeForm): ScopeValidation {
  if (form.preset === "full") {
    return { ok: true, scope: { preset: "full", include: [], exclude: [] } };
  }
  const include = checkList(form.include);
  const exclude = checkList(form.exclude);
  const errors: ScopeErrors = {};
  if ("error" in include) errors.include = include.error;
  if ("error" in exclude) errors.exclude = exclude.error;
  if ("paths" in include && "paths" in exclude) {
    if (include.paths.length === 0 && exclude.paths.length === 0) {
      errors.form = en.review.scopeErrors.customEmpty;
    } else {
      return {
        ok: true,
        scope: {
          preset: "custom",
          include: include.paths,
          exclude: exclude.paths,
        },
      };
    }
  }
  return { ok: false, errors };
}

/** Lê o `scope` devolvido pela API sem confiar no formato. */
export function readJobScope(raw: unknown): JobScope | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const list = (v: unknown) =>
    Array.isArray(v) && v.every((p) => typeof p === "string")
      ? (v as string[])
      : null;
  const include = list(r.include ?? []);
  const exclude = list(r.exclude ?? []);
  if ((r.preset !== "full" && r.preset !== "custom") || !include || !exclude) {
    return null;
  }
  return { preset: r.preset, include, exclude };
}
