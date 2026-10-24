import type {
  ActivityItem,
  ActivityStep,
  JobStep,
  RunLogLine,
} from "../vendor/hive-ui/types";

export type StepStatus = "done" | "active" | "pending" | "gate";

/**
 * Mapeamento dos 4 status do HiveUI para os termos textuais em português
 * exigidos pelo critério de aceite do KAN-66:
 * (concluído, em execução, aguardando, aguardando aprovação).
 */
export const STEP_STATUS_LABEL_PT: Record<StepStatus, string> = {
  done: "Concluído",
  active: "Em execução",
  pending: "Aguardando",
  gate: "Aguardando aprovação",
};

/**
 * Os 5 nomes canônicos de etapas definidos no KAN-66.
 */
export const CANONICAL_STEP_LABELS = [
  "Escopo",
  "Varredura",
  "Análise",
  "Correção",
  "Relatório",
] as const;

export type CanonicalStepLabel = (typeof CANONICAL_STEP_LABELS)[number];

export interface JobExecutionStage {
  label: CanonicalStepLabel;
  status: StepStatus;
  items?: ActivityItem[];
}

export interface JobHeaderInfo {
  id: string;
  repository: string;
  branch: string;
  commitSha: string;
  mode: "scan" | "fix";
  startedAt?: string;
  isLive: boolean;
}

export interface JobExecutionData {
  job: JobHeaderInfo;
  stages: JobExecutionStage[];
  logs: RunLogLine[];
}

export type { ActivityItem, ActivityStep, JobStep, RunLogLine };
