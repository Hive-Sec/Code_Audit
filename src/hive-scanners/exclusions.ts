import { basename } from "node:path";

/**
 * Categorias de arquivos excluídos da análise (KAN-93, RF-IA-06, P-07).
 *
 * Arquivos sem valor de segurança para análise estática da aplicação:
 * - test: testes unitários, e2e, fixtures e mocks
 * - vendor: bibliotecas de terceiros, node_modules, virtualenvs
 * - lockfile: arquivos de resolução e integridade de dependências
 * - generated: artefatos de build, código compilado ou código gerado
 * - minified: bundles empacotados, arquivos minificados e source maps
 */
export type ExclusionReason =
  | "test"
  | "vendor"
  | "lockfile"
  | "generated"
  | "minified";

export interface ExclusionCheck {
  excluded: boolean;
  reason?: ExclusionReason;
  description?: string;
}

const TEST_DIR_NAMES = new Set([
  "test",
  "tests",
  "__tests__",
  "__test__",
  "spec",
  "specs",
  "e2e",
  "cypress",
  "fixtures",
  "mocks",
  "testdata",
  "testing",
]);

const TEST_FILE_PATTERNS = [
  /\.(test|spec)\.[a-zA-Z0-9]+$/i,
  /^test_.*\.py$/i,
  /.*_test\.py$/i,
  /.*_test\.go$/i,
  /.*tests?\.java$/i,
  /.*testcase\.java$/i,
  /.*tests?\.php$/i,
  /.*testcase\.php$/i,
  /.*spec\.scala$/i,
  /.*suite\.scala$/i,
  /.*_test\.rs$/i,
  /\.test\.(cpp|cc)$/i,
  /.*_unittest\.(cpp|cc)$/i,
];

const VENDOR_DIR_NAMES = new Set([
  "node_modules",
  "vendor",
  "third-party",
  "third_party",
  "thirdparty",
  "bower_components",
  "pods",
  ".venv",
  "venv",
  "env",
  ".env.virtual",
  "site-packages",
  "submodules",
]);

const LOCKFILE_NAMES = new Set([
  "package-lock.json",
  "bun.lock",
  "bun.lockb",
  "yarn.lock",
  "pnpm-lock.yaml",
  "pnpm-lock.yml",
  "gemfile.lock",
  "cargo.lock",
  "poetry.lock",
  "composer.lock",
  "flake.lock",
  "pipfile.lock",
  "packages.lock.json",
  "go.sum",
  "gradle.lockfile",
]);

const GENERATED_DIR_NAMES = new Set([
  "dist",
  "build",
  "out",
  "target",
  "bin",
  "obj",
  ".next",
  ".nuxt",
  ".output",
  ".svelte-kit",
  ".cache",
  ".parcel-cache",
  ".turbo",
  "coverage",
  ".nyc_output",
]);

const GENERATED_FILE_PATTERNS = [
  /\.(generated|gen)\.[a-zA-Z0-9]+$/i,
  /\.g\.dart$/i,
  /\.pb\.(go|cc|h)$/i,
  /.*_pb2(_grpc)?\.py$/i,
];

const MINIFIED_FILE_PATTERNS = [
  /\.min\.(js|mjs|cjs|css)$/i,
  /\.bundle(\.min)?\.js$/i,
  /\.chunk\.js$/i,
  /\.map$/i,
  /\.source-map$/i,
];

/** Normaliza separadores de caminho para / e remove barras excedentes. */
function normalizePath(rawPath: string): string {
  return rawPath.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

/** Divide caminho relativo em segmentos. */
function getPathSegments(normalizedPath: string): string[] {
  return normalizedPath.split("/").map((s) => s.trim().toLowerCase());
}

/** Verifica se um arquivo ou diretório é de teste. */
export function isTestPath(path: string): boolean {
  const norm = normalizePath(path);
  const segments = getPathSegments(norm);
  if (segments.some((seg) => TEST_DIR_NAMES.has(seg))) return true;
  const fileName = basename(norm).toLowerCase();
  return TEST_FILE_PATTERNS.some((pattern) => pattern.test(fileName));
}

/** Verifica se um arquivo ou diretório é código de terceiros / dependência vendored. */
export function isVendorPath(path: string): boolean {
  const norm = normalizePath(path);
  const segments = getPathSegments(norm);
  return segments.some((seg) => VENDOR_DIR_NAMES.has(seg));
}

/** Verifica se um arquivo é um lockfile. */
export function isLockfilePath(path: string): boolean {
  const norm = normalizePath(path);
  const fileName = basename(norm).toLowerCase();
  return LOCKFILE_NAMES.has(fileName);
}

/** Verifica se um arquivo ou diretório é código gerado ou artefato de compilação. */
export function isGeneratedPath(path: string): boolean {
  const norm = normalizePath(path);
  const segments = getPathSegments(norm);
  if (segments.some((seg) => GENERATED_DIR_NAMES.has(seg))) return true;
  const fileName = basename(norm).toLowerCase();
  return GENERATED_FILE_PATTERNS.some((pattern) => pattern.test(fileName));
}

/** Verifica se um arquivo é minificado, empacotado ou mapa de depuração. */
export function isMinifiedPath(path: string): boolean {
  const norm = normalizePath(path);
  const fileName = basename(norm).toLowerCase();
  return MINIFIED_FILE_PATTERNS.some((pattern) => pattern.test(fileName));
}

/**
 * Avalia se o caminho relativo deve ser excluído da análise de segurança.
 *
 * Retorna `{ excluded: true, reason, description }` se pertencer a qualquer categoria
 * excluída, ou `{ excluded: false }` se for elegível para análise.
 */
export function checkFileExclusion(relPath: string): ExclusionCheck {
  if (isVendorPath(relPath)) {
    return {
      excluded: true,
      reason: "vendor",
      description: "third-party vendored code or dependency directory",
    };
  }
  if (isLockfilePath(relPath)) {
    return {
      excluded: true,
      reason: "lockfile",
      description: "dependency lockfile",
    };
  }
  if (isGeneratedPath(relPath)) {
    return {
      excluded: true,
      reason: "generated",
      description: "generated source code or build output",
    };
  }
  if (isMinifiedPath(relPath)) {
    return {
      excluded: true,
      reason: "minified",
      description: "minified code, bundle or source map",
    };
  }
  if (isTestPath(relPath)) {
    return {
      excluded: true,
      reason: "test",
      description: "test file, test suite or test fixtures",
    };
  }
  return { excluded: false };
}

/** Atalho booleano para checagem rápida. */
export function isExcludedFromReview(relPath: string): boolean {
  return checkFileExclusion(relPath).excluded;
}
