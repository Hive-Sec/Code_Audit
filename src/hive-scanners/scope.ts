import { realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { ToolRefusal } from "./errors";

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
 * diretórios do gate 1 e arquivos de credencial.
 */
export function resolveInScope(
  scope: Scope,
  path: string,
  kind: PathKind = "file",
): string {
  if (isAbsolute(path) || path.includes("\0")) {
    throw new ToolRefusal("out_of_scope", "caminho deve ser relativo à árvore");
  }
  const root = realpathSync(scope.root);
  const joined = resolve(root, path);
  if (!inside(root, joined)) {
    throw new ToolRefusal("out_of_scope", "caminho sai da árvore");
  }
  let real: string;
  try {
    real = realpathSync(joined);
  } catch {
    throw new ToolRefusal("out_of_scope", "arquivo inexistente");
  }
  if (!inside(root, real)) {
    throw new ToolRefusal("out_of_scope", "symlink aponta para fora da árvore");
  }
  const st = statSync(real);
  if (kind === "file" && !st.isFile()) {
    throw new ToolRefusal("out_of_scope", "não é um arquivo");
  }
  if (kind === "dir" && !st.isDirectory()) {
    throw new ToolRefusal("out_of_scope", "não é um diretório");
  }
  if (scope.include.length > 0) {
    const ok = scope.include.some((dir) => inside(resolve(root, dir), real));
    if (!ok) {
      throw new ToolRefusal("out_of_scope", "fora dos diretórios do gate 1");
    }
  }
  const rel = relative(root, real).split(sep).join("/");
  if (st.isFile() && isCredentialName(basename(real))) {
    throw new ToolRefusal("credential_file", `arquivo de credencial: ${rel}`);
  }
  return real;
}
