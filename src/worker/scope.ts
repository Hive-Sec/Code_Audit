// Escopo do job aplicado na cópia (KAN-95): roda no FETCH, depois da cópia e
// do registro do commit. Os caminhos de `include`/`exclude` precisam existir
// na cópia; senão o job falha com `invalid_scope` (falha fechada, nunca
// "escopo vazio"). O que fica fora do escopo é apagado da CÓPIA — o diretório
// montado nunca é tocado — e os scanners e o Pi só veem o que sobrou.
import { lstat, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { type JobScope, parseScope } from "../app/jobs/scope";

export class InvalidScope extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidScope";
  }
}

/** Relê o escopo gravado no job com as mesmas regras da API. */
export function scopeFromJson(json: string): JobScope {
  try {
    return parseScope(JSON.parse(json));
  } catch {
    throw new InvalidScope("job scope is not valid");
  }
}

const within = (rel: string, list: readonly string[]) =>
  list.some((p) => rel === p || rel.startsWith(`${p}/`));

const ancestorOf = (rel: string, list: readonly string[]) =>
  list.some((p) => p.startsWith(`${rel}/`));

/** Confere os caminhos e poda a cópia em `root` conforme o escopo. */
export async function applyScope(root: string, scope: JobScope): Promise<void> {
  if (scope.preset === "full") return;
  for (const p of [...scope.include, ...scope.exclude]) {
    try {
      // A cópia não tem links simbólicos; `lstat` não segue nenhum.
      const st = await lstat(join(root, p));
      if (!st.isFile() && !st.isDirectory()) throw new Error("not a file");
    } catch {
      throw new InvalidScope("scope path not found in the project copy");
    }
  }
  const { include, exclude } = scope;
  const walk = async (relDir: string): Promise<void> => {
    for (const child of await readdir(join(root, relDir), {
      withFileTypes: true,
    })) {
      const rel = relDir === "" ? child.name : `${relDir}/${child.name}`;
      const abs = join(root, rel);
      if (within(rel, exclude)) {
        await rm(abs, { recursive: true, force: true });
        continue;
      }
      const included = include.length === 0 || within(rel, include);
      if (child.isDirectory() && (included || ancestorOf(rel, include))) {
        // Desce para podar exclusões internas ou achar o incluído.
        if (!included || ancestorOf(rel, exclude)) await walk(rel);
        continue;
      }
      if (!included) await rm(abs, { recursive: true, force: true });
    }
  };
  await walk("");
}
