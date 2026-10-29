import { realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { ToolRefusal } from "./errors";
import { checkFileExclusion } from "./exclusions";

const CREDENTIAL_NAMES = [
  /^\.env(\..*)?$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)$/i,
  /^\.npmrc$/i,
  /^\.netrc$/i,
  /^credentials$/i,
  /\.(pem|key|p12|pfx|jks|keystore)$/i,
];

export const isCredentialName = (name: string): boolean =>
  CREDENTIAL_NAMES.some((re) => re.test(name));

export type PathKind = "file" | "dir" | "any";

export interface Scope {
  /** Raiz da árvore clonada. */
  root: string;
  /** Diretórios incluídos no gate 1, relativos à raiz. Vazio = a árvore inteira. */
  include: string[];
}

function inside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * Resolve um caminho do agente para um arquivo real dentro do escopo.
 * Recusa caminho absoluto, `..`, symlink que sai da árvore, fora dos
 * diretórios do gate 1, arquivos de credencial e arquivos excluídos
 * (testes, vendor, lockfiles, gerados e minificados - KAN-93).
 */
export function resolveInScope(
  scope: Scope,
  path: string,
  kind: PathKind = "file",
): string {
  if (isAbsolute(path) || path.includes("\0")) {
    throw new ToolRefusal("out_of_scope", "path must be relative to the tree");
  }
  const root = realpathSync(scope.root);
  const joined = resolve(root, path);
  if (!inside(root, joined)) {
    throw new ToolRefusal("out_of_scope", "path escapes the tree");
  }
  let real: string;
  try {
    real = realpathSync(joined);
  } catch {
    throw new ToolRefusal("out_of_scope", "file does not exist");
  }
  if (!inside(root, real)) {
    throw new ToolRefusal("out_of_scope", "symlink points outside the tree");
  }
  const st = statSync(real);
  if (kind === "file" && !st.isFile()) {
    throw new ToolRefusal("out_of_scope", "not a file");
  }
  if (kind === "dir" && !st.isDirectory()) {
    throw new ToolRefusal("out_of_scope", "not a directory");
  }
  if (scope.include.length > 0) {
    const ok = scope.include.some((dir) => inside(resolve(root, dir), real));
    if (!ok) {
      throw new ToolRefusal("out_of_scope", "outside the gate 1 directories");
    }
  }
  const rel = relative(root, real).split(sep).join("/");
  if (st.isFile() && isCredentialName(basename(real))) {
    throw new ToolRefusal("credential_file", `credential file: ${rel}`);
  }
  // Exclusão de arquivos e diretórios sem valor de segurança (KAN-93, P-07, RF-IA-06)
  if (rel !== "" && rel !== ".") {
    const exclusion = checkFileExclusion(rel);
    if (exclusion.excluded) {
      throw new ToolRefusal(
        "excluded_file",
        `excluded ${exclusion.reason} path: ${rel}`,
      );
    }
  }
  return real;
}
