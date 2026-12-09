import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Estágio FETCH (RF-SCN-01, RNF-03, M-15).
 *
 * Roda no host da VPS B sob o UID `hive-fetch`, fora do sandbox do agente, e
 * entrega ao SCAN uma árvore somente leitura. O firewall do host já limita a
 * saída aos hosts do GitHub (examples/vps-hetzner/host/nftables-vps-b.conf); aqui a mesma
 * regra é imposta de dentro: só https para github.com, sem protocolo auxiliar.
 *
 * O token de leitura vive em um arquivo 0600 dentro do diretório descartável —
 * nunca em argv (qualquer processo lê /proc) e nunca no `.git/config` da árvore.
 * O fim do estágio apaga o diretório inteiro (`discardFetch`).
 */

const GITHUB_HOST = "github.com";
const SHA = /^[0-9a-f]{40}$/;
const OWNER_REPO = /^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export interface FetchRuntime {
  gitBin: string;
  /** Diretório de trabalho descartável, fora da árvore do cliente. */
  workDir: string;
  /** Variáveis mínimas do sistema (PATH, SystemRoot...). */
  systemEnv: Record<string, string>;
  timeoutMs: number;
}

export interface FetchRequest {
  /** Sempre `https://github.com/<owner>/<repo>.git` em produção. */
  repoUrl: string;
  commitSha: string;
  /** Token de instalação da GitHub App (KAN-43); vale só para este job. */
  readToken?: string;
  /** Somente teste local: aceita caminho de repositório, sem política de URL. */
  allowLocalPath?: boolean;
}

export interface FetchResult {
  /** Raiz da árvore clonada, para o SCAN. */
  tree: string;
  commitSha: string;
  /** Apagar ao fim do estágio: leva o token junto. */
  root: string;
}

/** Falha do estágio, com código que o runtime grava em `jobs.failure_code`. */
export class FetchError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "FetchError";
  }
}

/**
 * Normaliza e valida a origem. Aceita só repositório do GitHub por https, sem
 * credencial na URL, sem porta, sem query e sem fragmento — uma URL montada a
 * partir do console não pode virar acesso a outro host.
 */
export function parseRepoUrl(repoUrl: string): string {
  let url: URL;
  try {
    url = new URL(repoUrl);
  } catch {
    throw new FetchError("invalid repository url", "fetch_invalid_source");
  }
  if (url.protocol !== "https:") {
    throw new FetchError(
      "repository url must be https",
      "fetch_invalid_source",
    );
  }
  if (url.hostname.toLowerCase() !== GITHUB_HOST) {
    throw new FetchError(
      `repository host must be ${GITHUB_HOST}`,
      "fetch_forbidden_host",
    );
  }
  if (url.port !== "" || url.username !== "" || url.password !== "") {
    throw new FetchError(
      "repository url carries authority",
      "fetch_invalid_source",
    );
  }
  if (url.search !== "" || url.hash !== "") {
    throw new FetchError(
      "repository url carries a query",
      "fetch_invalid_source",
    );
  }
  const path = url.pathname.replace(/\/+$/, "").replace(/\.git$/, "");
  if (!OWNER_REPO.test(path)) {
    throw new FetchError(
      "repository url is not owner/name",
      "fetch_invalid_source",
    );
  }
  return `https://${GITHUB_HOST}${path}.git`;
}

export function assertCommitSha(commitSha: string): string {
  const sha = commitSha.trim().toLowerCase();
  if (!SHA.test(sha)) {
    throw new FetchError("commit must be a full sha", "fetch_invalid_commit");
  }
  return sha;
}

// KAN-95: projeto local identifica a cópia pelo HEAD do git (sha1 ou sha256)
// ou, sem git legível, pelo sha256 do manifesto da cópia com prefixo próprio.
const LOCAL_COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64}|snapshot:[0-9a-f]{64})$/;

/**
 * Valida `jobs.commit_sha` conforme a origem do repositório. O formato
 * `snapshot:<sha256>` só vale para `source = 'local'`; GitHub continua
 * exigindo o sha completo do commit.
 */
export function assertSourceCommitSha(
  commitSha: string,
  source: "github" | "local",
): string {
  if (source === "github") return assertCommitSha(commitSha);
  const sha = commitSha.trim().toLowerCase();
  if (!LOCAL_COMMIT.test(sha)) {
    throw new FetchError(
      "local commit must be a git sha or snapshot:<sha256>",
      "fetch_invalid_commit",
    );
  }
  return sha;
}

/** Linha de comando fixa: nenhum parâmetro vem do cliente. */
export function gitHardening(
  hooksDir: string,
  allowLocalPath: boolean,
): string[] {
  const cfg = (k: string, v: string) => ["-c", `${k}=${v}`];
  return [
    ...cfg("core.hooksPath", hooksDir),
    ...cfg("core.fsmonitor", "false"),
    ...cfg("submodule.recurse", "false"),
    ...cfg("advice.detachedHead", "false"),
    ...cfg("credential.helper", ""),
    ...cfg("http.followRedirects", "false"),
    // Filtros do LFS desligados: o ponteiro fica ponteiro, nada é baixado.
    ...cfg("filter.lfs.process", ""),
    ...cfg("filter.lfs.smudge", ""),
    ...cfg("filter.lfs.clean", ""),
    ...cfg("filter.lfs.required", "false"),
    ...(allowLocalPath
      ? []
      : [
          ...cfg("protocol.ext.allow", "never"),
          ...cfg("protocol.file.allow", "never"),
        ]),
  ];
}

function gitEnv(
  rt: FetchRuntime,
  home: string,
  configPath: string,
  allowLocalPath: boolean,
): Record<string, string> {
  return {
    ...rt.systemEnv,
    // Sem ~/.gitconfig, sem /etc/gitconfig: nada de insteadOf, hooksPath ou
    // credential.helper herdado do host.
    HOME: home,
    XDG_CONFIG_HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: configPath,
    GIT_ALLOW_PROTOCOL: allowLocalPath ? "file:https" : "https",
    GIT_TERMINAL_PROMPT: "0",
    GIT_ASKPASS: "",
    SSH_ASKPASS: "",
    GIT_LFS_SKIP_SMUDGE: "1",
  };
}

async function git(
  args: string[],
  opts: {
    rt: FetchRuntime;
    cwd: string;
    env: Record<string, string>;
    deadline: number;
  },
): Promise<string> {
  const left = opts.deadline - Date.now();
  if (left <= 0) throw new FetchError("fetch timed out", "fetch_timeout");
  const proc = Bun.spawn([opts.rt.gitBin, ...args], {
    cwd: opts.cwd,
    env: opts.env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill();
  }, left);
  const [out, code] = await Promise.all([
    new Response(proc.stdout).text(),
    proc.exited,
  ]);
  clearTimeout(timer);
  if (timedOut) throw new FetchError("fetch timed out", "fetch_timeout");
  if (code !== 0) {
    const err = await new Response(proc.stderr).text();
    throw new FetchError(
      `git ${args[0]} failed: ${err.trim().slice(0, 300)}`,
      "fetch_failed",
    );
  }
  return out;
}

/**
 * Clone raso do commit alvo, sem submódulos, sem hooks e sem LFS.
 *
 * O `--depth 1` do clone não busca um sha arbitrário, então o caminho é init +
 * fetch do sha. `checkout` não recursiona submódulo e não executa hook do
 * cliente: `core.hooksPath` aponta para um diretório vazio do próprio job.
 */
export async function fetchCommit(
  req: FetchRequest,
  rt: FetchRuntime,
): Promise<FetchResult> {
  const local = req.allowLocalPath === true;
  const source = local ? req.repoUrl : parseRepoUrl(req.repoUrl);
  const commitSha = assertCommitSha(req.commitSha);
  if (!local && !req.readToken) {
    throw new FetchError("read token is required", "fetch_no_token");
  }

  mkdirSync(rt.workDir, { recursive: true });
  const root = mkdtempSync(join(rt.workDir, "fetch-"));
  const tree = join(root, "tree");
  const home = join(root, "home");
  const hooks = join(root, "hooks");
  const configPath = join(root, "gitconfig");
  mkdirSync(tree);
  mkdirSync(home);
  mkdirSync(hooks);

  if (req.readToken) {
    // Só aqui o token existe: arquivo 0600 no diretório que morre com o estágio.
    const basic = Buffer.from(`x-access-token:${req.readToken}`).toString(
      "base64",
    );
    writeFileSync(
      configPath,
      `[http]\n\textraheader = AUTHORIZATION: basic ${basic}\n`,
      { mode: 0o600 },
    );
  } else {
    writeFileSync(configPath, "", { mode: 0o600 });
  }

  const env = gitEnv(rt, home, configPath, local);
  const hard = gitHardening(hooks, local);
  const deadline = Date.now() + rt.timeoutMs;
  const at = (args: string[], cwd = tree) =>
    git(args, { rt, cwd, env, deadline });

  try {
    await at(["init", "--quiet", tree], root);
    await at([...hard, "remote", "add", "origin", source]);
    await at([
      ...hard,
      "fetch",
      "--quiet",
      "--depth",
      "1",
      "--no-tags",
      "origin",
      commitSha,
    ]);
    await at([...hard, "checkout", "--quiet", "--detach", commitSha]);

    const head = (await at(["rev-parse", "HEAD"])).trim().toLowerCase();
    if (head !== commitSha) {
      throw new FetchError(
        "clone is not at the requested commit",
        "fetch_wrong_commit",
      );
    }
    return { tree, commitSha, root };
  } catch (err) {
    rmSync(root, { recursive: true, force: true });
    throw err;
  }
}

/** Fim do estágio: árvore e token deixam de existir juntos. */
export function discardFetch(result: FetchResult): void {
  rmSync(result.root, { recursive: true, force: true });
}
