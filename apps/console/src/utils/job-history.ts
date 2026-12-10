// Histórico paginado por cursor (GET /api/v1/jobs), sem DOM.
import type { JobPage, JobSummary } from "../api/types";

export interface HistoryState {
  jobs: JobSummary[];
  nextCursor: string | null;
}

export const EMPTY_HISTORY: HistoryState = { jobs: [], nextCursor: null };

/**
 * Anexa a próxima página mantendo a ordem da API (mais recentes primeiro).
 * Um job repetido entre páginas (criado durante a navegação) não duplica.
 */
export function appendPage(state: HistoryState, page: JobPage): HistoryState {
  const seen = new Set(state.jobs.map((j) => j.id));
  return {
    jobs: [...state.jobs, ...page.jobs.filter((j) => !seen.has(j.id))],
    nextCursor: page.nextCursor,
  };
}

/** Data ISO → texto curto em UTC, estável entre navegadores. */
export function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}
