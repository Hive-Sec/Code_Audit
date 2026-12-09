import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { type JobMode, allowedTools } from "../hive-scanners/guard";

/** Versão do Pi fixada (D-20, RNF-42). */
export const PI_VERSION = "1.3.0";
export const PROXY_PROVIDER = "hive-proxy";
/** Valor sem significado: a chave real fica no proxy de inferência (RNF-02). */
const DUMMY_API_KEY = "dummy-not-a-real-key";

export interface PiJob {
  mode: JobMode;
  /** Árvore clonada do cliente. Só leitura; nunca é o cwd do Pi. */
  treeRoot: string;
  /** Prompt do job, montado pelo worker a partir de campos fechados. */
  prompt: string;
  systemPrompt: string;
  /** Skills escolhidas pelo worker (RF-IA-13), por caminho explícito do pacote da HIVE. */
  skills: string[];
  model: string;
  proxyUrl: string;
  /** Entrada da extensão da HIVE (hive-scanners + guard). */
  extensionEntry: string;
  /** Arquivo de configuração do job lido pela extensão. Não contém segredo. */
  jobConfigPath: string;
}

export interface PiRuntime {
  /** Binário do Pi do pacote fixado. */
  piBin: string;
  /** Diretório base onde ficam os diretórios descartáveis do job. */
  sandboxBase: string;
  /** Variáveis mínimas do sistema que o Pi precisa para iniciar (PATH, SystemRoot...). */
  systemEnv: Record<string, string>;
}

export interface SandboxDirs {
  workDir: string;
  agentDir: string;
  homeDir: string;
  cleanup(): void;
}

export interface Invocation {
  cmd: string[];
  env: Record<string, string>;
  cwd: string;
}

const SENSITIVE_ENV = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH)/i;

function inside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * Cria os diretórios descartáveis do job: cwd vazio, diretório de dados do Pi
 * com `models.json` apontando para o proxy, e um HOME vazio. Nenhum deles pode
 * estar dentro da árvore do cliente nem conter a árvore.
 */
export function prepareSandbox(job: PiJob, rt: PiRuntime): SandboxDirs {
  mkdirSync(rt.sandboxBase, { recursive: true });
  const base = realpathSync(rt.sandboxBase);
  const tree = realpathSync(job.treeRoot);
  if (inside(tree, base) || inside(base, tree)) {
    throw new Error(
      "sandboxBase must not contain or sit inside the client tree",
    );
  }
  const root = mkdtempSync(join(base, "job-"));
  const workDir = join(root, "work");
  const agentDir = join(root, "agent");
  const homeDir = join(root, "home");
  for (const d of [workDir, agentDir, homeDir]) mkdirSync(d);
  writeFileSync(
    join(agentDir, "models.json"),
    JSON.stringify({
      providers: {
        [PROXY_PROVIDER]: {
          baseUrl: job.proxyUrl,
          api: "openai-completions",
          apiKey: DUMMY_API_KEY,
          models: [{ id: job.model }],
        },
      },
    }),
    { mode: 0o600 },
  );
  writeFileSync(join(agentDir, "auth.json"), "{}", { mode: 0o600 });
  return {
    workDir,
    agentDir,
    homeDir,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

/**
 * Monta o comando do Pi. O ambiente é construído do zero: nada herda de
 * `process.env`, então nenhuma chave de provedor chega ao Pi (M-20, RNF-02).
 */
export function buildInvocation(
  job: PiJob,
  rt: PiRuntime,
  dirs: SandboxDirs,
): Invocation {
  const env: Record<string, string> = {
    ...rt.systemEnv,
    HOME: dirs.homeDir,
    USERPROFILE: dirs.homeDir,
    PI_OFFLINE: "1",
    PI_CODING_AGENT_DIR: dirs.agentDir,
    HIVE_JOB_CONFIG: job.jobConfigPath,
  };
  for (const name of Object.keys(env)) {
    if (SENSITIVE_ENV.test(name)) {
      throw new Error(`sensitive environment variable in Pi: ${name}`);
    }
  }
  if (inside(realpathSync(job.treeRoot), resolve(dirs.workDir))) {
    throw new Error("Pi cwd inside the client tree");
  }
  const cmd = [
    rt.piBin,
    "-p",
    "--mode",
    "json",
    "--no-session",
    "--no-extensions",
    "-e",
    job.extensionEntry,
    "--no-skills",
    ...job.skills.flatMap((s) => ["--skill", s]),
    "--no-context-files",
    "--no-prompt-templates",
    "--no-themes",
    "--no-mcp",
    "--no-approve",
    "--offline",
    "--tools",
    [...allowedTools(job.mode)].join(","),
    "--provider",
    PROXY_PROVIDER,
    "--model",
    job.model,
    "--system-prompt",
    job.systemPrompt,
    "--",
    job.prompt,
  ];
  return { cmd, env, cwd: dirs.workDir };
}

export interface RunOptions {
  timeoutMs: number;
  onEvent?: (event: unknown) => void;
  /** Cancelamento externo (heartbeat com continue=false, KAN-95): mata o Pi. */
  signal?: AbortSignal;
}

export interface RunResult {
  exitCode: number | null;
  timedOut: boolean;
  events: number;
}

/** Confere que o binário é exatamente a versão fixada. */
export async function assertPinnedPi(rt: PiRuntime): Promise<void> {
  const p = Bun.spawn([rt.piBin, "--version"], {
    env: { ...rt.systemEnv, PI_OFFLINE: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const out = (await new Response(p.stdout).text()).trim();
  const err = (await new Response(p.stderr).text()).trim();
  await p.exited;
  if (!`${out} ${err}`.includes(PI_VERSION)) {
    throw new Error(
      `Pi is not the pinned version: expected ${PI_VERSION}, got "${out || err}"`,
    );
  }
}

/** Executa o Pi isolado, entrega os eventos linha a linha e sempre limpa os diretórios. */
export async function runPi(
  job: PiJob,
  rt: PiRuntime,
  opts: RunOptions,
): Promise<RunResult> {
  await assertPinnedPi(rt);
  const dirs = prepareSandbox(job, rt);
  try {
    const inv = buildInvocation(job, rt, dirs);
    const proc = Bun.spawn(inv.cmd, {
      cwd: inv.cwd,
      env: inv.env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill();
    }, opts.timeoutMs);
    const onAbort = () => proc.kill();
    if (opts.signal?.aborted) proc.kill();
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    let events = 0;
    const decoder = new TextDecoder();
    let pending = "";
    for await (const chunk of proc.stdout) {
      pending += decoder.decode(chunk, { stream: true });
      let nl = pending.indexOf("\n");
      while (nl >= 0) {
        const line = pending.slice(0, nl).trim();
        pending = pending.slice(nl + 1);
        if (line !== "") {
          try {
            opts.onEvent?.(JSON.parse(line));
            events += 1;
          } catch {
            // linha que não é JSON não é evento; ignora
          }
        }
        nl = pending.indexOf("\n");
      }
    }
    const exitCode = await proc.exited;
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
    return { exitCode, timedOut, events };
  } finally {
    dirs.cleanup();
  }
}
