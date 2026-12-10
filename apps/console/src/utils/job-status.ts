// Estado do job em palavras e etapas canônicas a partir do JobDetail da API
// (enquanto a fase D não traz SSE). Sem DOM, para testar.
import type { JobDetail, JobStatus } from "../api/types";
import type { JobStep, StepStatus } from "../types/job-execution";
import type { BadgeTone } from "../vendor/hive-ui/types";

export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
  draft: "Draft",
  awaiting_confirm: "Awaiting run confirmation",
  queued: "Queued",
  claimed: "Starting",
  fetching: "Copying project",
  scanning: "Scanning",
  analyzing: "Analyzing",
  awaiting_approval: "Awaiting approval",
  publishing: "Publishing",
  completed: "Completed",
  failed: "Failed",
  canceled: "Canceled",
  expired: "Expired",
};

export function jobStatusLabel(status: string): string {
  return JOB_STATUS_LABEL[status as JobStatus] ?? status;
}

export function jobStatusTone(status: string): BadgeTone {
  if (status === "completed") return "success";
  if (status === "failed" || status === "expired") return "critical";
  if (status === "canceled") return "neutral";
  if (status === "draft" || status === "awaiting_confirm") return "medium";
  return "low";
}

const BEFORE_QUEUE: readonly string[] = ["draft", "awaiting_confirm"];
const SCANNING: readonly string[] = ["claimed", "fetching", "scanning"];

/**
 * Etapas do job para o JobSteps. Modo scan não tem Fix. Uma etapa só fica
 * "Done" com o evento de conclusão gravado (ou o job concluído); job que
 * parou no meio deixa as etapas seguintes em "Waiting" e o motivo vai no
 * `failureCode`, mostrado à parte.
 */
export function jobSteps(
  job: Pick<JobDetail, "status" | "mode" | "stages">,
): JobStep[] {
  const codes = new Set(job.stages.map((s) => s.code));
  const completed = job.status === "completed";
  const step = (done: boolean, active: boolean, gate = false): StepStatus =>
    done || completed ? "done" : gate ? "gate" : active ? "active" : "pending";

  const steps: JobStep[] = [
    {
      label: "Scope",
      status: step(
        !BEFORE_QUEUE.includes(job.status),
        false,
        BEFORE_QUEUE.includes(job.status),
      ),
    },
    {
      label: "Scan",
      status: step(codes.has("scan_done"), SCANNING.includes(job.status)),
    },
    {
      label: "Analysis",
      status: step(
        codes.has("analyze_done") || codes.has("analysis_skipped_no_ai_key"),
        job.status === "analyzing",
      ),
    },
  ];
  if (job.mode === "fix") {
    steps.push({
      label: "Fix",
      status: step(
        false,
        job.status === "publishing",
        job.status === "awaiting_approval",
      ),
    });
  }
  steps.push({ label: "Report", status: step(false, false) });
  return steps;
}
