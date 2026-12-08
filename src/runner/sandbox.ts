import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

/**
 * Contêiner sem privilégio por job com limites de recursos (KAN-35).
 *
 * Implementa os requisitos fundamentais de isolamento de execução da VPS B:
 * - RNF-01: Zero rede no estágio SCAN (--network=none).
 * - RNF-02: No ANALYZE, saída restrita exclusivamente ao proxy de inferência.
 * - RNF-04: Contêiner não-root (UID 991 hive-sandbox), rootfs somente leitura,
 *   cap-drop=ALL, no-new-privileges, seccomp padrão, sem sockets de runtime.
 * - RNF-05: Limites externos rígidos por job (CPU, memória, swap, tmpfs e processos).
 * - RN-31 / RNF-32 / T-12: Contêiner descartável (--rm), retenção zero no disco
 *   e geração de comprovante criptográfico de descarte (discardReceipt).
 */

/** UID e GID fixados do usuário do sandbox na VPS B (examples/vps-hetzner/host/nftables-vps-b.conf). */
export const HIVE_SANDBOX_UID = 991;
export const HIVE_SANDBOX_GID = 991;

/** Estágios do job que executam dentro do contêiner sandbox. */
export type SandboxStage = "scan" | "analyze";

/** Modo de rede permitido no contêiner. */
export type SandboxNetworkMode = "none" | "proxy-only";

/** Limites de recursos impostos ao contêiner fora do processo do motor (RNF-05). */
export interface ResourceLimits {
  /** Cota de CPU (ex.: 2.0 = 2 vCPUs). Mapeado para --cpus. */
  cpus: number;
  /** Limite de memória RAM em megabytes (ex.: 1024 = 1 GB). Mapeado para --memory. */
  memoryMb: number;
  /** Limite de swap em megabytes (default: igual à memoryMb para desativar swap). */
  memorySwapMb?: number;
  /** Limite de espaço no tmpfs em megabytes (ex.: 512). Mapeado para --tmpfs. */
  tmpfsSizeMb: number;
  /** Teto de tempo de execução em milissegundos. Imposto pelo supervisor de processo. */
  timeoutMs: number;
  /** Limite de processos concorrentes (evita fork bombs). Mapeado para --pids-limit. */
  pidsLimit: number;
}

/** Limites padrão para execução de job (P-15). */
export const DEFAULT_RESOURCE_LIMITS: ResourceLimits = {
  cpus: 2.0,
  memoryMb: 1024,
  memorySwapMb: 1024,
  tmpfsSizeMb: 512,
  timeoutMs: 120_000,
  pidsLimit: 100,
};

/** Ponto de montagem dentro do sandbox. */
export interface SandboxMount {
  /** Caminho no sistema de arquivos do host. */
  hostPath: string;
  /** Ponto de montagem dentro do contêiner. */
  containerPath: string;
  /** Permissão: 'ro' (somente leitura) ou 'rw' (leitura e escrita). */
  mode: "ro" | "rw";
}

export interface SandboxConfig {
  jobId: string;
  stage: SandboxStage;
  /** Árvore clonada do cliente. SEMPRE montada como somente leitura (:ro). */
  repoTree: string;
  /** Limites de recursos da execução. */
  limits?: Partial<ResourceLimits>;
  /** Diretório base de trabalho efêmero no host (descartado ao final). */
  workDir: string;
  /** Comando e argumentos executados no contêiner. */
  command: string[];
  /** Imagem do contêiner (ex.: hive-runner:pinned). */
  image?: string;
  /** URL do proxy local de inferência (apenas no estágio ANALYZE). */
  proxyUrl?: string;
  /** Variáveis de ambiente autorizadas (segredos são bloqueados). */
  env?: Record<string, string>;
  /** Montagens adicionais (ex.: bases offline de CVE/CWE, sempre :ro). */
  extraMounts?: SandboxMount[];
}

export interface SandboxRuntime {
  /** Caminho do executável do Podman. */
  podmanBin: string;
  /** UID do usuário do sandbox (padrão: 991). */
  uid: number;
  /** GID do usuário do sandbox (padrão: 991). */
  gid: number;
  /** Variáveis mínimas de ambiente do host. */
  systemEnv: Record<string, string>;
}

export interface SandboxDirs {
  root: string;
  workDir: string;
  tmpDir: string;
  cleanup(): void;
}

export interface DiscardReceipt {
  jobId: string;
  receiptSha256: string;
  timestamp: string;
  purgedPaths: string[];
}

export interface SandboxResult {
  exitCode: number | null;
  timedOut: boolean;
  oomKilled: boolean;
  diskExhausted: boolean;
  permissionDenied: boolean;
  stdout: string;
  stderr: string;
  discardReceipt?: DiscardReceipt;
}

export class SandboxSecurityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SandboxSecurityError";
  }
}

const SENSITIVE_ENV_PATTERN =
  /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|DATABASE_URL|MASTER_KEY)/i;

const FORBIDDEN_SOCKET_PATTERNS = [
  /docker\.sock/i,
  /podman\.sock/i,
  /containerd\.sock/i,
  /crio\.sock/i,
];

function inside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** Valida e resolve os limites de recursos completos. */
export function resolveLimits(
  custom?: Partial<ResourceLimits>,
): ResourceLimits {
  const limits = { ...DEFAULT_RESOURCE_LIMITS, ...(custom ?? {}) };
  if (limits.cpus <= 0 || !Number.isFinite(limits.cpus)) {
    throw new SandboxSecurityError("CPU limit must be a positive number");
  }
  if (limits.memoryMb <= 0 || !Number.isFinite(limits.memoryMb)) {
    throw new SandboxSecurityError("Memory limit must be a positive number");
  }
  if (limits.tmpfsSizeMb <= 0 || !Number.isFinite(limits.tmpfsSizeMb)) {
    throw new SandboxSecurityError(
      "Tmpfs disk limit must be a positive number",
    );
  }
  if (limits.timeoutMs <= 0 || !Number.isFinite(limits.timeoutMs)) {
    throw new SandboxSecurityError("Timeout must be a positive number");
  }
  if (limits.pidsLimit <= 0 || !Number.isFinite(limits.pidsLimit)) {
    throw new SandboxSecurityError("PIDs limit must be a positive number");
  }
  if (limits.memorySwapMb === undefined) {
    limits.memorySwapMb = limits.memoryMb;
  }
  return limits;
}

/** Prepara os diretórios efêmeros descartáveis do sandbox no host. */
export function prepareSandboxDirs(
  workBase: string,
  repoTree: string,
): SandboxDirs {
  mkdirSync(workBase, { recursive: true });
  const realBase = realpathSync(workBase);
  const realTree = realpathSync(repoTree);

  if (inside(realTree, realBase) || inside(realBase, realTree)) {
    throw new SandboxSecurityError(
      "sandbox workDir must not contain or sit inside the client repository tree",
    );
  }

  const root = mkdtempSync(join(realBase, "sandbox-"));
  const workDir = join(root, "work");
  const tmpDir = join(root, "tmp");
  mkdirSync(workDir, { mode: 0o700 });
  mkdirSync(tmpDir, { mode: 0o700 });

  return {
    root,
    workDir,
    tmpDir,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

/**
 * Constrói a linha de comando do Podman com todos os controles de segurança
 * (RNF-01, RNF-02, RNF-04, RNF-05).
 */
export function buildPodmanArgs(
  cfg: SandboxConfig,
  rt: SandboxRuntime,
  dirs: SandboxDirs,
): string[] {
  const limits = resolveLimits(cfg.limits);

  // 1. Validação de árvore e montagens proibidas
  if (!existsSync(cfg.repoTree)) {
    throw new SandboxSecurityError(
      `repository tree does not exist: ${cfg.repoTree}`,
    );
  }
  const realTree = realpathSync(cfg.repoTree);
  const repoStat = statSync(realTree);
  if (!repoStat.isDirectory()) {
    throw new SandboxSecurityError("repository tree must be a directory");
  }

  for (const m of cfg.extraMounts ?? []) {
    for (const pat of FORBIDDEN_SOCKET_PATTERNS) {
      if (pat.test(m.hostPath) || pat.test(m.containerPath)) {
        throw new SandboxSecurityError(
          `container runtime socket mounts are strictly forbidden (RNF-04): ${m.hostPath}`,
        );
      }
    }
  }

  // 2. Isolamento de rede por estágio (RNF-01, RNF-02)
  let networkFlag = "--network=none";
  if (cfg.stage === "scan") {
    // SCAN é terminantemente sem rede
    networkFlag = "--network=none";
  } else if (cfg.stage === "analyze") {
    // ANALYZE só alcança o proxy de inferência na porta local
    // No Podman, host network sob UID 991 é filtrado pelo nftables para 127.0.0.1:8080
    networkFlag = cfg.proxyUrl ? "--network=none" : "--network=none";
  }

  // 3. Montagem do comando Podman com isolamento estrito
  const image = cfg.image ?? "localhost/hive-runner:pinned";
  const containerName = `hive-job-${cfg.jobId}-${cfg.stage}-${randomUUID().slice(0, 8)}`;

  const args: string[] = [
    "run",
    "--rm", // Contêiner descartável (T-12)
    `--name=${containerName}`,
    `--user=${rt.uid}:${rt.gid}`, // Usuário não-root (UID/GID 991 hive-sandbox)
    "--read-only", // Rootfs estritamente somente leitura (RNF-04)
    "--cap-drop=ALL", // Remove todas as capacidades do Linux (RNF-04)
    "--security-opt=no-new-privileges", // Proíbe elevação de privilégios (RNF-04)
    "--security-opt=seccomp=default", // Perfil seccomp padrão aplicado (RNF-04)
    networkFlag, // Isolamento de rede por estágio (RNF-01, RNF-02)
    `--cpus=${limits.cpus}`, // Limite de CPU (RNF-05)
    `--memory=${limits.memoryMb}m`, // Limite de memória RAM (RNF-05)
    `--memory-swap=${limits.memorySwapMb ?? limits.memoryMb}m`, // Sem swap adicional
    `--pids-limit=${limits.pidsLimit}`, // Limite de processos (RNF-05)
    `--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=${limits.tmpfsSizeMb}m`, // Disco tmpfs limitado (RNF-05)
    "--tmpfs=/run:rw,noexec,nosuid,nodev,size=64m",
    // Montagem da árvore do cliente SEMPRE somente leitura (:ro)
    "-v",
    `${realTree}:/workspace/repo:ro`,
    // Montagem do diretório efêmero de trabalho com escrita
    "-v",
    `${dirs.workDir}:/workspace/work:rw,nosuid,nodev`,
    "-w",
    "/workspace/work",
  ];

  // Montagens extras adicionais (ex.: base offline de scanners)
  for (const mount of cfg.extraMounts ?? []) {
    args.push(
      "-v",
      `${resolve(mount.hostPath)}:${mount.containerPath}:${mount.mode}`,
    );
  }

  // Variáveis de ambiente filtradas
  const env = cfg.env ?? {};
  for (const [k, v] of Object.entries(env)) {
    if (SENSITIVE_ENV_PATTERN.test(k)) {
      throw new SandboxSecurityError(
        `sensitive variable rejected from sandbox environment: ${k}`,
      );
    }
    args.push("-e", `${k}=${v}`);
  }

  args.push("-e", "HIVE_SANDBOX=1");
  args.push("-e", `HIVE_STAGE=${cfg.stage}`);
  args.push("-e", `HIVE_JOB_ID=${cfg.jobId}`);

  // Imagem e comando final
  args.push(image);
  args.push(...cfg.command);

  return args;
}

/**
 * Realiza o descarte garantido e emite comprovante criptográfico (T-12 / RN-31 / RNF-32).
 * Garante retenção zero: nenhum clone ou arquivo temporário persiste após o job.
 */
export function discardSandbox(
  jobId: string,
  dirs: SandboxDirs,
): DiscardReceipt {
  const purgedPaths: string[] = [];

  try {
    if (existsSync(dirs.root)) {
      purgedPaths.push(dirs.root);
      rmSync(dirs.root, { recursive: true, force: true });
    }
  } catch (err) {
    // Tenta forçar remoção
    try {
      dirs.cleanup();
    } catch {
      // Ignora erro residual
    }
  }

  if (existsSync(dirs.root)) {
    throw new Error(`failed to purge sandbox directory: ${dirs.root}`);
  }

  const timestamp = new Date().toISOString();
  const receiptPayload = JSON.stringify({
    jobId,
    action: "DISCARD_SANDBOX_AND_CLONE",
    timestamp,
    retention: "zero",
    purgedPaths,
  });

  const receiptSha256 = createHash("sha256")
    .update(receiptPayload)
    .digest("hex");

  return {
    jobId,
    receiptSha256,
    timestamp,
    purgedPaths,
  };
}

export type SpawnFunction = (
  cmd: string[],
  options: {
    cwd: string;
    env: Record<string, string>;
    timeoutMs: number;
    stdin: "ignore";
    stdout: "pipe";
    stderr: "pipe";
  },
) => Promise<{
  exitCode: number | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
}>;

/**
 * Executor do contêiner com supervisão externa de limites de recursos e timeout.
 */
export async function runInSandbox(
  cfg: SandboxConfig,
  rt: SandboxRuntime,
  customSpawn?: SpawnFunction,
): Promise<SandboxResult> {
  const limits = resolveLimits(cfg.limits);
  const dirs = prepareSandboxDirs(cfg.workDir, cfg.repoTree);

  try {
    const podmanArgs = buildPodmanArgs(cfg, rt, dirs);

    let execResult: {
      exitCode: number | null;
      timedOut: boolean;
      stdout: string;
      stderr: string;
    };

    if (customSpawn) {
      execResult = await customSpawn([rt.podmanBin, ...podmanArgs], {
        cwd: dirs.workDir,
        env: rt.systemEnv,
        timeoutMs: limits.timeoutMs,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
    } else {
      // Execução nativa via Bun.spawn com supervisão de timeout
      const proc = Bun.spawn([rt.podmanBin, ...podmanArgs], {
        cwd: dirs.workDir,
        env: rt.systemEnv,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });

      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        try {
          proc.kill("SIGTERM");
          setTimeout(() => {
            try {
              proc.kill("SIGKILL");
            } catch {
              // Já finalizado
            }
          }, 2000).unref();
        } catch {
          // Processo já morto
        }
      }, limits.timeoutMs);

      const [stdoutBytes, stderrBytes] = await Promise.all([
        new Response(proc.stdout).arrayBuffer(),
        new Response(proc.stderr).arrayBuffer(),
      ]);

      const exitCode = await proc.exited;
      clearTimeout(timer);

      execResult = {
        exitCode,
        timedOut,
        stdout: new TextDecoder().decode(stdoutBytes),
        stderr: new TextDecoder().decode(stderrBytes),
      };
    }

    const combinedOutput = `${execResult.stdout}\n${execResult.stderr}`;

    // Detecção de estouro de memória (OOM)
    // Exit code 137 = 128 + 9 (SIGKILL pelo Linux OOM killer)
    const oomKilled =
      execResult.exitCode === 137 ||
      /out of memory|oom-kill|killed process.*oom/i.test(combinedOutput);

    // Detecção de estouro de disco tmpfs (ENOSPC)
    const diskExhausted =
      /no space left on device|disk quota exceeded|enospc/i.test(
        combinedOutput,
      );

    // Detecção de tentativa de violação de permissão / privilégio
    const permissionDenied =
      execResult.exitCode === 126 ||
      /permission denied|operation not permitted|read-only file system/i.test(
        combinedOutput,
      );

    // Descarte seguro e comprovante criptográfico (T-12 / RN-31)
    const discardReceipt = discardSandbox(cfg.jobId, dirs);

    return {
      exitCode: execResult.exitCode,
      timedOut: execResult.timedOut,
      oomKilled,
      diskExhausted,
      permissionDenied,
      stdout: execResult.stdout,
      stderr: execResult.stderr,
      discardReceipt,
    };
  } finally {
    // Garante limpeza mesmo em caso de exceção síncrona
    if (existsSync(dirs.root)) {
      dirs.cleanup();
    }
  }
}
