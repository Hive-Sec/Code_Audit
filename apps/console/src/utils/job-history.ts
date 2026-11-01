export type HistoricalJobStatus = "completed" | "failed" | "canceled";

export function canOpenHistoricalJob(status: HistoricalJobStatus): boolean {
  return status === "completed";
}
