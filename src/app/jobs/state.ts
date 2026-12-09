// Seção 8.1 da spec: máquina de estados do job com 3 gates e um laço de retry.
// Regra única deste módulo: só as transições listadas aqui são aceitas, e cada
// uma diz o que acontece com a reserva de crédito (RN-10, RN-11, RN-12).
// Usado pelos gates da API (KAN-95, jobs.service.ts) e por cancelar/retomar
// (control.ts).

export const JOB_STATUSES = [
  "draft",
  "awaiting_confirm",
  "queued",
  "claimed",
  "fetching",
  "scanning",
  "analyzing",
  "awaiting_approval",
  "publishing",
  "completed",
  "failed",
  "canceled",
  "expired",
] as const;

export type JobStatus = (typeof JOB_STATUSES)[number];

/** Estados sem saída: a máquina de estados termina aqui. */
export const TERMINAL_STATUSES: readonly JobStatus[] = [
  "completed",
  "failed",
  "canceled",
  "expired",
];

// Saídas da tabela da seção 8.1. `canceled` aparece em todo estado não terminal
// porque o usuário e o kill switch podem interromper o job; `queued` reaparece
// nos estados de execução porque a perda de heartbeat devolve o job à fila
// (T-10, runtime_requeue_stale), e `failed` porque tentativas podem esgotar.
export const TRANSITIONS: Readonly<Record<JobStatus, readonly JobStatus[]>> = {
  draft: ["awaiting_confirm", "canceled"],
  awaiting_confirm: ["queued", "canceled"],
  queued: ["claimed", "canceled"],
  claimed: ["fetching", "queued", "failed", "canceled"],
  fetching: ["scanning", "queued", "failed", "canceled"],
  // KAN-95: sem chave de IA (modo só scanners) o ANALYZE é pulado e o job
  // conclui direto do SCAN.
  scanning: ["analyzing", "completed", "queued", "failed", "canceled"],
  // No modo varredura a análise vai direto para completed, sem gate 3.
  analyzing: ["awaiting_approval", "completed", "queued", "failed", "canceled"],
  awaiting_approval: ["publishing", "canceled", "expired"],
  publishing: ["completed", "failed", "canceled"],
  completed: [],
  failed: [],
  canceled: [],
  expired: [],
};

export class InvalidTransition extends Error {
  constructor(from: JobStatus, to: JobStatus) {
    super(`invalid transition ${from} -> ${to}`);
    this.name = "InvalidTransition";
  }
}

export const canTransition = (from: JobStatus, to: JobStatus): boolean =>
  TRANSITIONS[from].includes(to);

export const assertTransition = (from: JobStatus, to: JobStatus): void => {
  if (!canTransition(from, to)) throw new InvalidTransition(from, to);
};

/**
 * Efeito no crédito ao entrar em `to` vindo de `from`.
 * - reserve: reserva o teto da faixa (RN-10).
 * - measure: mede tokens e tempo, sem debitar ainda.
 * - charge: debita o consumo já medido.
 * - settle: debita o consumo medido e devolve o que sobrou da reserva (RN-11).
 * - release: libera a reserva inteira (RN-12).
 */
export type CreditEffect =
  | "none"
  | "reserve"
  | "measure"
  | "charge"
  | "settle"
  | "release";

const BEFORE_ANALYZING: readonly JobStatus[] = [
  "draft",
  "awaiting_confirm",
  "queued",
  "claimed",
  "fetching",
  "scanning",
];

export function creditEffect(from: JobStatus, to: JobStatus): CreditEffect {
  assertTransition(from, to);
  switch (to) {
    case "queued":
      // Gate 2 confirmado reserva; perder o heartbeat não reserva de novo.
      return from === "awaiting_confirm" ? "reserve" : "none";
    case "analyzing":
      return "measure";
    case "awaiting_approval":
      return "charge";
    case "completed":
    case "expired":
      return "settle";
    case "failed":
      return "release";
    case "canceled":
      // Antes de analyzing libera tudo; depois debita o que já foi consumido.
      return BEFORE_ANALYZING.includes(from) ? "release" : "settle";
    default:
      return "none";
  }
}

/**
 * KAN-103: efeito no crédito que de fato se aplica. Com créditos desligados
 * (instância self-hosted, `HIVE_CREDITS_ENABLED=false`) todo efeito vira no-op;
 * a transição continua validada e a medição de uso continua sendo gravada.
 */
export function appliedCreditEffect(
  from: JobStatus,
  to: JobStatus,
  creditsEnabled: boolean,
): CreditEffect {
  const effect = creditEffect(from, to);
  return creditsEnabled ? effect : "none";
}
