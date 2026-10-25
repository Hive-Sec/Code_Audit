/**
 * Spawn de subprocesso por `node:child_process`, não pelo global `Bun`
 * (KAN-64): descoberto rodando os scanners de dentro da extensão real do
 * Pi (`-e`, carregada por jiti) que o global `Bun` não existe nesse
 * contexto de execução, mesmo com o binário do Pi sendo compilado em bun —
 * `Bun.spawn` ali lança `Bun is not defined`. `node:child_process` funciona
 * nos dois lugares (processo de teste e dentro da extensão), então os três
 * scanners passam a usar só isto.
 */
import { type ChildProcess, spawn } from "node:child_process";

export interface SpawnResult {
  code: number | null;
  timedOut: boolean;
  stdout: string;
}

export interface SpawnOptions {
  /** Omitido: herda o cwd do processo atual, igual a não passar `cwd` ao spawn. */
  cwd?: string;
  env: Record<string, string>;
  timeoutMs: number;
  /** Captura stdout como texto (para "--version"); omitido, stdout é descartado. */
  captureStdout?: boolean;
}

/** Roda até sair ou até o timeout, matando o processo no timeout. */
export function spawnAndWait(
  cmd: string[],
  opts: SpawnOptions,
): Promise<SpawnResult> {
  return new Promise((resolve, reject) => {
    const [bin, ...args] = cmd;
    const proc: ChildProcess = spawn(bin as string, args, {
      cwd: opts.cwd,
      env: opts.env,
      stdio: ["ignore", opts.captureStdout ? "pipe" : "ignore", "ignore"],
      // Sem isto, o Windows só resolve um binário no PATH que já traga a
      // extensão exata no primeiro argumento (CreateProcess puro); com
      // shell, a resolução segue PATHEXT como o Bun.spawn anterior já
      // fazia. args/cmd são sempre fixos aqui (scanners/*.ts), nunca texto
      // livre do cliente, do Pi ou do modelo — nada de injeção de shell.
      shell: process.platform === "win32",
    });
    let stdout = "";
    if (opts.captureStdout) {
      proc.stdout?.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });
    }
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill();
    }, opts.timeoutMs);
    proc.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, timedOut, stdout });
    });
  });
}
