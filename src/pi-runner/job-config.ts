/**
 * Config do job lido pela extensão via HIVE_JOB_CONFIG (KAN-64, KAN-29).
 * Sem segredo: só caminho, modo e teto. Falha fechada — campo ausente ou do
 * tipo errado derruba a extensão inteira antes do Pi rodar qualquer coisa.
 */
import { readFileSync } from "node:fs";

export class JobConfigError extends Error {}

export interface JobLimits {
  maxScanRuns: number;
  maxFileBytes: number;
  maxEvidenceLines: number;
}

export interface JobConfig {
  mode: "scan" | "fix";
  treeRoot: string;
  /** Diretórios do gate 1, relativos à raiz. Vazio = a árvore inteira. */
  include: string[];
  /** Obrigatório em modo fix (único arquivo que o `edit` pode tocar). */
  editTarget: string | null;
  bufferPath: string;
  scanResultsPath: string;
  auditPath: string;
  limits: JobLimits;
}

// Mesmos valores de partida de hive-scanners/handlers.ts (DEFAULT_LIMITS) —
// repetidos aqui porque o config pode sobrescrever, handlers.ts não lê config.
const DEFAULT_LIMITS: JobLimits = {
  maxScanRuns: 6,
  maxFileBytes: 2 * 1024 * 1024,
  maxEvidenceLines: 200,
};

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new JobConfigError(`${field} must be a non-empty string`);
  }
  return value;
}

function stringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) {
    throw new JobConfigError(`${field} must be an array of strings`);
  }
  return value;
}

/** Valida o objeto já desserializado. Lança `JobConfigError` em qualquer problema. */
export function parseJobConfig(raw: unknown): JobConfig {
  if (typeof raw !== "object" || raw === null) {
    throw new JobConfigError("job config must be a JSON object");
  }
  const o = raw as Record<string, unknown>;

  if (o.mode !== "scan" && o.mode !== "fix") {
    throw new JobConfigError('mode must be "scan" or "fix"');
  }
  const mode = o.mode;
  const treeRoot = requiredString(o.treeRoot, "treeRoot");
  const include =
    o.include === undefined ? [] : stringArray(o.include, "include");
  const editTarget =
    o.editTarget === undefined || o.editTarget === null
      ? null
      : requiredString(o.editTarget, "editTarget");
  if (mode === "fix" && editTarget === null) {
    throw new JobConfigError('editTarget is required when mode is "fix"');
  }
  const bufferPath = requiredString(o.bufferPath, "bufferPath");
  const scanResultsPath = requiredString(o.scanResultsPath, "scanResultsPath");
  const auditPath = requiredString(o.auditPath, "auditPath");

  const rawLimits = o.limits;
  if (
    rawLimits !== undefined &&
    (typeof rawLimits !== "object" || rawLimits === null)
  ) {
    throw new JobConfigError("limits must be an object when present");
  }
  const limits: JobLimits = {
    ...DEFAULT_LIMITS,
    ...(rawLimits as Partial<JobLimits>),
  };

  return {
    mode,
    treeRoot,
    include,
    editTarget,
    bufferPath,
    scanResultsPath,
    auditPath,
    limits,
  };
}

/** Lê e valida o arquivo de config. Lança `JobConfigError` se faltar ou for inválido. */
export function loadJobConfig(path: string): JobConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new JobConfigError(
      `cannot read or parse job config at ${path}: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  return parseJobConfig(raw);
}
