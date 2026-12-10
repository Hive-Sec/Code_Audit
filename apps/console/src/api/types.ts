// Tipos da API web v1 usados pelo console (KAN-16, fase C). Cópia dos campos
// de src/app/jobs/jobs.service.ts (JobSummary, JobDetail, JobStage),
// src/app/jobs/scope.ts (JobScope) e src/app/projects/projects.ts
// (ProjectSummary). O console não importa de `src/` da API: se o contrato
// mudar lá, atualize aqui também.

export type JobStatus =
  | "draft"
  | "awaiting_confirm"
  | "queued"
  | "claimed"
  | "fetching"
  | "scanning"
  | "analyzing"
  | "awaiting_approval"
  | "publishing"
  | "completed"
  | "failed"
  | "canceled"
  | "expired";

export const TERMINAL_JOB_STATUSES: readonly JobStatus[] = [
  "completed",
  "failed",
  "canceled",
  "expired",
];

export type ScopePreset = "full" | "custom";

export interface JobScope {
  preset: ScopePreset;
  include: string[];
  exclude: string[];
}

export interface JobSummary {
  id: string;
  status: JobStatus;
  mode: string;
  project: string;
  band: string;
  /** `null` até o FETCH gravar a identidade do código. */
  commitSha: string | null;
  failureCode: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface JobStage {
  seq: number;
  type: string;
  code: string;
  at: string;
}

export interface JobDetail extends JobSummary {
  /** Gravado como JSON; validado pela API na criação. */
  scope: unknown;
  attempt: number;
  maxAttempts: number;
  stages: JobStage[];
  findingsCount: number;
}

export interface JobPage {
  jobs: JobSummary[];
  nextCursor: string | null;
}

export interface Project {
  name: string;
  /** Aproximado: a API para de contar ao bater o limite de tempo ou de entradas. */
  sizeBytes: number;
  isGitRepo: boolean;
  head: string | null;
}

export interface ProjectList {
  projects: Project[];
  warning?: string;
}
