import type {
  ActivityItem,
  ActivityStep,
  JobStep,
  RunLogLine,
} from "../vendor/hive-ui/types";

export type StepStatus = "done" | "active" | "pending" | "gate";

/**
 * Mapeamento dos 4 status do HiveUI para o estado em palavra (KAN-66). Em
 * inglês desde o KAN-16, alinhado ao STATE_LABEL do bundle HiveUI.
 */
export const STEP_STATUS_LABEL: Record<StepStatus, string> = {
  done: "Done",
  active: "Running",
  pending: "Waiting",
  gate: "Waiting for approval",
};

/**
 * Os 5 nomes canônicos de etapas definidos no KAN-66 (em inglês desde o KAN-16).
 */
export const CANONICAL_STEP_LABELS = [
  "Scope",
  "Scan",
  "Analysis",
  "Fix",
  "Report",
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
