// Configuração do worker em processo (KAN-95, D-26). Validada na subida, como
// src/app/config/config.ts: valor inválido derruba o processo antes de pegar
// job. A chave de IA nunca é guardada aqui — só o jeito de lê-la, a cada
// chamada, pelo proxy de inferência (revogar na fonte vale na hora).
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export interface WorkerAiConfig {
  baseUrl: string;
  model: string;
  /** Lida a cada chamada; nunca entra no ambiente do Pi. */
  apiKey: () => string | undefined;
}

export interface WorkerConfig {
  enabled: boolean;
  pollMs: number;
  concurrency: number;
  heartbeatMs: number;
  /** Diretório efêmero dos jobs, fora de HIVE_PROJECTS_DIR. */
  workDir: string;
  projectsDir: string;
  /** `null` = modo só scanners (ANALYZE pulado). */
  ai: WorkerAiConfig | null;
  /** Binário do Pi fixado (node_modules/.bin/pi). */
  piBin: string;
  /** Pacote de skills da HIVE. */
  skillsRoot: string;
}

type Env = Record<string, string | undefined>;

function positiveInt(
  raw: string | undefined,
  name: string,
  fallback: number,
  problems: string[],
): number {
  if (raw === undefined || raw === "") return fallback;
  if (!/^[1-9]\d*$/.test(raw)) {
    problems.push(`${name} must be a positive integer`);
    return fallback;
  }
  return Number(raw);
}

/** Chave de IA: `HIVE_AI_API_KEY__FILE` (preferida) ou `HIVE_AI_API_KEY`. */
export function aiKeyReader(env: Env): (() => string | undefined) | null {
  const file = env.HIVE_AI_API_KEY__FILE;
  if (file) {
    return () => {
      try {
        const v = readFileSync(file, "utf8").trim();
        return v === "" ? undefined : v;
      } catch {
        return undefined;
      }
    };
  }
  if (env.HIVE_AI_API_KEY) {
    // Lida do ambiente a cada chamada, não copiada para cá.
    return () => env.HIVE_AI_API_KEY || undefined;
  }
  return null;
}

const ROOT = resolve(import.meta.dir, "..", "..");

export function loadWorkerConfig(env: Env, projectsDir: string): WorkerConfig {
  const problems: string[] = [];
  const enabledRaw = env.HIVE_WORKER_ENABLED;
  let enabled = true;
  if (enabledRaw === "false") enabled = false;
  else if (
    enabledRaw !== undefined &&
    enabledRaw !== "" &&
    enabledRaw !== "true"
  ) {
    problems.push('HIVE_WORKER_ENABLED must be "true" or "false"');
  }
  const pollMs = positiveInt(
    env.HIVE_WORKER_POLL_MS,
    "HIVE_WORKER_POLL_MS",
    2000,
    problems,
  );
  const concurrency = positiveInt(
    env.HIVE_WORKER_CONCURRENCY,
    "HIVE_WORKER_CONCURRENCY",
    1,
    problems,
  );
  const heartbeatMs = positiveInt(
    env.HIVE_WORKER_HEARTBEAT_MS,
    "HIVE_WORKER_HEARTBEAT_MS",
    10_000,
    problems,
  );
  const workDir = resolve(env.HIVE_WORK_DIR || "/var/lib/hive/work");

  let ai: WorkerAiConfig | null = null;
  const key = aiKeyReader(env);
  if (key) {
    const baseUrl = env.HIVE_AI_BASE_URL ?? "";
    const model = env.HIVE_AI_MODEL ?? "";
    if (!/^https?:\/\/[^\s]+$/.test(baseUrl)) {
      problems.push("HIVE_AI_BASE_URL must be an http(s) URL");
    }
    if (model === "" || !/^[A-Za-z0-9._:/@-]{1,200}$/.test(model)) {
      problems.push("HIVE_AI_MODEL is required");
    }
    ai = { baseUrl, model, apiKey: key };
  }

  // Lista os problemas sem ecoar valores (podem ser segredos).
  if (problems.length > 0) {
    throw new Error(`invalid worker configuration: ${problems.join("; ")}`);
  }
  return {
    enabled,
    pollMs,
    concurrency,
    heartbeatMs,
    workDir,
    projectsDir,
    ai,
    piBin: env.HIVE_PI_BIN || join(ROOT, "node_modules", ".bin", "pi"),
    skillsRoot: env.HIVE_SKILLS_DIR || join(ROOT, "skills"),
  };
}
