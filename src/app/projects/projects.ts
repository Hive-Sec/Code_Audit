/**
 * Fonte local de projetos (KAN-111, D-26): o código auditado vem de um
 * diretório do host montado só leitura (`HIVE_PROJECTS_DIR`), um projeto por
 * subdiretório direto.
 *
 * O conteúdo dos projetos é DADO NÃO CONFIÁVEL: nomes, arquivos, links
 * simbólicos e metadados do `.git` podem ter sido preparados por um atacante.
 * Este módulo só lê com `lstat`/`O_NOFOLLOW`, nunca executa nada do projeto
 * (nem `git`, hooks ou scripts) e nunca escreve no diretório montado.
 */
import { createHash } from "node:crypto";
import { constants, type Dirent } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, rm } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";

export type ProjectErrorCode =
  | "projects_dir_missing"
  | "invalid_project_name"
  | "project_not_found"
  | "project_outside_base"
  | "snapshot_destination_invalid"
  | "snapshot_limit_exceeded";

export class ProjectError extends Error {
  constructor(
    readonly code: ProjectErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ProjectError";
  }
}

export interface ProjectSummary {
  name: string;
  /** Aproximado: a contagem para ao bater o limite de tempo ou de entradas. */
  sizeBytes: number;
  isGitRepo: boolean;
  /** Commit atual lido de `.git/HEAD`/refs, ou `null` se não der para ler com segurança. */
  head: string | null;
}

export const PROJECT_NAME = /^[A-Za-z0-9._-]{1,100}$/;

// Limites do tamanho aproximado na listagem, para um projeto enorme não travar a rota.
const SIZE_MAX_ENTRIES = 20_000;
const SIZE_TIME_BUDGET_MS = 1_000;
// Arquivos do .git lidos para achar o HEAD: pequenos por natureza.
const GIT_HEAD_MAX_BYTES = 4 * 1024;
const PACKED_REFS_MAX_BYTES = 1024 * 1024;

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const REF_NAME = /^refs\/[A-Za-z0-9._/-]{1,200}$/;

const isMissing = (e: unknown) => {
  const code = (e as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
};

const isInside = (parent: string, child: string) =>
  child.startsWith(parent.endsWith(sep) ? parent : parent + sep);

async function realBaseDir(baseDir: string): Promise<string> {
  try {
    const real = await realpath(baseDir);
    if (!(await lstat(real)).isDirectory()) throw new Error("not a directory");
    return real;
  } catch {
    throw new ProjectError(
      "projects_dir_missing",
      "projects directory does not exist",
    );
  }
}

/**
 * Lê um arquivo pequeno do `.git` sem seguir link simbólico e sem sair do
 * diretório do repositório; qualquer coisa estranha vira `null`.
 */
async function readGitFile(
  gitDir: string,
  rel: string,
  maxBytes: number,
): Promise<string | null> {
  const path = join(gitDir, rel);
  try {
    const real = await realpath(path);
    if (!isInside(gitDir, real)) return null;
    const st = await lstat(path);
    if (!st.isFile() || st.size > maxBytes) return null;
    const fh = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const buf = Buffer.alloc(maxBytes + 1);
      const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
      if (bytesRead > maxBytes) return null;
      return buf.subarray(0, bytesRead).toString("utf8");
    } finally {
      await fh.close();
    }
  } catch {
    return null;
  }
}

/** Resolve o commit do HEAD sem executar `git`. */
async function readHead(gitDirPath: string): Promise<string | null> {
  let gitDir: string;
  try {
    gitDir = await realpath(gitDirPath);
  } catch {
    return null;
  }
  const head = (await readGitFile(gitDir, "HEAD", GIT_HEAD_MAX_BYTES))?.trim();
  if (!head) return null;
  if (SHA.test(head)) return head;
  const match = /^ref: (\S+)$/.exec(head);
  const ref = match?.[1];
  if (!ref || !REF_NAME.test(ref) || ref.split("/").includes("..")) {
    return null;
  }
  const loose = (await readGitFile(gitDir, ref, GIT_HEAD_MAX_BYTES))?.trim();
  if (loose !== undefined) return SHA.test(loose) ? loose : null;
  const packed = await readGitFile(
    gitDir,
    "packed-refs",
    PACKED_REFS_MAX_BYTES,
  );
  for (const line of packed?.split("\n") ?? []) {
    const [sha, name] = line.trim().split(" ");
    if (name === ref && sha && SHA.test(sha)) return sha;
  }
  return null;
}

/** Soma aproximada dos arquivos regulares, sem seguir links e sem contar `.git`. */
async function approximateSize(dir: string): Promise<number> {
  const deadline = Date.now() + SIZE_TIME_BUDGET_MS;
  let total = 0;
  let entries = 0;
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    let children: Dirent[];
    try {
      children = await readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const child of children) {
      if (++entries > SIZE_MAX_ENTRIES || Date.now() > deadline) return total;
      if (child.name === ".git") continue;
      const path = join(current, child.name);
      if (child.isDirectory()) {
        stack.push(path);
      } else if (child.isFile()) {
        try {
          total += (await lstat(path)).size;
        } catch {
          // Arquivo sumiu no meio da contagem: o tamanho já é aproximado.
        }
      }
    }
  }
  return total;
}

/**
 * Lista os subdiretórios diretos de `baseDir` (ignorando ocultos e links
 * simbólicos). Diretório base inexistente → `ProjectError("projects_dir_missing")`.
 */
export async function listProjects(baseDir: string): Promise<ProjectSummary[]> {
  const base = await realBaseDir(baseDir);
  const entries = await readdir(base, { withFileTypes: true });
  const dirs = entries
    .filter(
      (e) =>
        e.isDirectory() && !e.name.startsWith(".") && PROJECT_NAME.test(e.name),
    )
    .map((e) => e.name)
    .sort();
  return Promise.all(dirs.map((name) => summarize(join(base, name), name)));
}

async function summarize(dir: string, name: string): Promise<ProjectSummary> {
  const gitPath = join(dir, ".git");
  let isGitRepo = false;
  let head: string | null = null;
  try {
    const st = await lstat(gitPath);
    // `.git` como arquivo (worktree/submódulo) aponta para fora do
    // projeto: conta como repositório, mas o HEAD não é lido.
    isGitRepo = st.isDirectory() || st.isFile();
    if (st.isDirectory()) head = await readHead(gitPath);
  } catch {
    // Sem `.git`: não é repositório.
  }
  return {
    name,
    sizeBytes: await approximateSize(dir),
    isGitRepo,
    head,
  };
}

/**
 * Resumo de um projeto só (KAN-95), com as mesmas regras de `listProjects`
 * e a validação de `resolveProject`.
 */
export async function projectSummary(
  baseDir: string,
  name: string,
): Promise<ProjectSummary> {
  return summarize(await resolveProject(baseDir, name), name);
}

/**
 * Valida o nome e devolve o caminho real do projeto. Recusa nomes fora da
 * lista fechada e qualquer caminho cujo `realpath` saia do diretório base
 * (inclusive link simbólico apontando para fora).
 */
export async function resolveProject(
  baseDir: string,
  name: string,
): Promise<string> {
  if (!PROJECT_NAME.test(name) || name === "." || name === "..") {
    throw new ProjectError("invalid_project_name", "invalid project name");
  }
  const base = await realBaseDir(baseDir);
  let real: string;
  try {
    real = await realpath(join(base, name));
  } catch (e) {
    if (isMissing(e)) {
      throw new ProjectError("project_not_found", "project not found");
    }
    throw e;
  }
  if (!isInside(base, real)) {
    throw new ProjectError(
      "project_outside_base",
      "project resolves outside the projects directory",
    );
  }
  if (!(await lstat(real)).isDirectory()) {
    throw new ProjectError("project_not_found", "project not found");
  }
  return real;
}

/**
 * Commit do HEAD do projeto (sem executar `git`), ou `null` se não houver
 * `.git` como diretório ou ele não puder ser lido com segurança.
 */
export async function projectHead(
  baseDir: string,
  name: string,
): Promise<string | null> {
  const dir = await resolveProject(baseDir, name);
  const gitPath = join(dir, ".git");
  try {
    if (!(await lstat(gitPath)).isDirectory()) return null;
  } catch {
    return null;
  }
  return readHead(gitPath);
}

/**
 * sha256 do manifesto de uma cópia (KAN-95): lista ordenada de
 * `caminho\ttamanho\tsha256` de cada arquivo regular, uma linha por arquivo.
 * Identifica o conteúdo auditado quando o projeto não tem HEAD legível.
 * Só deve ser chamada sobre a cópia do job (nunca sobre o diretório montado).
 */
export async function snapshotManifestSha(dir: string): Promise<string> {
  const lines: string[] = [];
  const stack = [""];
  while (stack.length > 0) {
    const rel = stack.pop() as string;
    for (const child of await readdir(join(dir, rel), {
      withFileTypes: true,
    })) {
      const childRel = rel === "" ? child.name : `${rel}/${child.name}`;
      if (child.isDirectory()) {
        stack.push(childRel);
      } else if (child.isFile()) {
        const hash = createHash("sha256");
        const fh = await open(
          join(dir, childRel),
          constants.O_RDONLY | constants.O_NOFOLLOW,
        );
        let size = 0;
        try {
          const buf = Buffer.alloc(64 * 1024);
          for (;;) {
            const { bytesRead } = await fh.read(buf, 0, buf.length, null);
            if (bytesRead === 0) break;
            size += bytesRead;
            hash.update(buf.subarray(0, bytesRead));
          }
        } finally {
          await fh.close();
        }
        lines.push(`${childRel}\t${size}\t${hash.digest("hex")}`);
      }
    }
  }
  lines.sort();
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}

export interface SnapshotLimits {
  /** Soma máxima dos arquivos copiados (padrão 500 MB). */
  maxBytes: number;
  /** Máximo de entradas copiadas, arquivos e diretórios (padrão 100 mil). */
  maxFiles: number;
}

export const DEFAULT_SNAPSHOT_LIMITS: SnapshotLimits = {
  maxBytes: 500 * 1024 * 1024,
  maxFiles: 100_000,
};

export interface SnapshotResult {
  /** Caminho real do diretório do job que recebeu a cópia. */
  path: string;
  files: number;
  bytes: number;
  /** Links simbólicos encontrados e ignorados (não copiados nem seguidos). */
  skippedSymlinks: number;
  /** FIFOs, sockets, dispositivos: ignorados. */
  skippedOther: number;
}

const limitExceeded = (what: string) =>
  new ProjectError(
    "snapshot_limit_exceeded",
    `project snapshot exceeds the ${what} limit`,
  );

/** Copia um arquivo regular aberto com O_NOFOLLOW, contando os bytes de fato lidos. */
async function copyRegularFile(
  src: string,
  dest: string,
  budget: { bytes: number; maxBytes: number },
): Promise<boolean> {
  // O_NONBLOCK: se o arquivo virou FIFO depois do readdir, o open não trava.
  const input = await open(
    src,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    if (!(await input.stat()).isFile()) return false;
    // "wx": nunca sobrescreve nem segue link no destino; sem bit de execução.
    const output = await open(dest, "wx", 0o644);
    try {
      const buf = Buffer.alloc(64 * 1024);
      for (;;) {
        const { bytesRead } = await input.read(buf, 0, buf.length, null);
        if (bytesRead === 0) break;
        budget.bytes += bytesRead;
        if (budget.bytes > budget.maxBytes) throw limitExceeded("size");
        await output.write(buf, 0, bytesRead);
      }
    } finally {
      await output.close();
    }
    return true;
  } finally {
    await input.close();
  }
}

const destinationInsideBase = () =>
  new ProjectError(
    "snapshot_destination_invalid",
    "snapshot destination must be outside the projects directory",
  );

/** `realpath` do caminho, resolvendo pelo ancestral mais próximo que já existe. */
async function realpathOfNearestAncestor(path: string): Promise<string> {
  const missing: string[] = [];
  let current = resolve(path);
  for (;;) {
    try {
      return join(await realpath(current), ...missing.reverse());
    } catch (e) {
      const parent = dirname(current);
      if (!isMissing(e) || parent === current) throw e;
      missing.push(basename(current));
      current = parent;
    }
  }
}

/**
 * Copia o projeto para o diretório efêmero do job, que precisa estar vazio
 * (ou não existir) e ficar fora do diretório montado. Não segue links
 * simbólicos (são contados e ignorados), ignora `.git` em qualquer nível e
 * falha fechado ao passar dos limites, apagando a cópia parcial. A origem é
 * só lida.
 */
export async function snapshotProject(
  baseDir: string,
  name: string,
  jobWorkDir: string,
  limits: SnapshotLimits = DEFAULT_SNAPSHOT_LIMITS,
): Promise<SnapshotResult> {
  const source = await resolveProject(baseDir, name);
  const base = await realBaseDir(baseDir);

  // Valida o destino ANTES de criar qualquer diretório: um destino dentro do
  // diretório montado não pode receber nem um `mkdir`.
  const outsideBase = (path: string) =>
    path !== base && !isInside(base, path) && !isInside(path, base);
  if (!outsideBase(await realpathOfNearestAncestor(jobWorkDir))) {
    throw destinationInsideBase();
  }
  await mkdir(jobWorkDir, { recursive: true, mode: 0o700 });
  const dest = await realpath(jobWorkDir);
  if (!outsideBase(dest)) throw destinationInsideBase();
  if ((await readdir(dest)).length > 0) {
    throw new ProjectError(
      "snapshot_destination_invalid",
      "snapshot destination must be empty",
    );
  }

  const result: SnapshotResult = {
    path: dest,
    files: 0,
    bytes: 0,
    skippedSymlinks: 0,
    skippedOther: 0,
  };
  const budget = { bytes: 0, maxBytes: limits.maxBytes };
  let entries = 0;
  const stack: string[] = [""];
  try {
    while (stack.length > 0) {
      const rel = stack.pop() as string;
      const srcDir = join(source, rel);
      // Um diretório trocado por link depois do readdir não pode levar a
      // leitura para fora do projeto.
      if (rel !== "" && !isInside(source, await realpath(srcDir))) {
        result.skippedSymlinks++;
        continue;
      }
      for (const child of await readdir(srcDir, { withFileTypes: true })) {
        if (child.name === ".git") continue;
        const childRel = join(rel, child.name);
        if (child.isSymbolicLink()) {
          result.skippedSymlinks++;
          continue;
        }
        if (!child.isDirectory() && !child.isFile()) {
          result.skippedOther++;
          continue;
        }
        if (++entries > limits.maxFiles) throw limitExceeded("file count");
        if (child.isDirectory()) {
          await mkdir(join(dest, childRel), { mode: 0o755 });
          stack.push(childRel);
          continue;
        }
        try {
          if (
            await copyRegularFile(
              join(source, childRel),
              join(dest, childRel),
              budget,
            )
          ) {
            result.files++;
          } else {
            result.skippedOther++;
          }
        } catch (e) {
          // ELOOP: virou link entre o readdir e o open (O_NOFOLLOW recusou).
          if ((e as NodeJS.ErrnoException).code === "ELOOP") {
            result.skippedSymlinks++;
            continue;
          }
          throw e;
        }
      }
    }
  } catch (e) {
    // Falha fechada: a cópia parcial não pode ser usada como se estivesse completa.
    for (const entry of await readdir(dest)) {
      await rm(join(dest, entry), { recursive: true, force: true });
    }
    throw e;
  }
  result.bytes = budget.bytes;
  return result;
}
