// KAN-38 (RF-JOB-10, RNF-19): o sinal de admissão é memória livre, swap, PSI e a
// concorrência que a máquina se declara capaz de atender. Média de carga da CPU
// não decide nada — com CPU ociosa e memória cheia o job novo não entra.
// ponytail: módulo puro, ainda sem consumidor — o laço de claim do worker entra
// com o orquestrador; ligar aqui quando existir.

/** O que o worker manda no `Claim` (message Capacity do proto). */
export interface Capacity {
  free_memory_bytes: number;
  swap_free_bytes: number;
  /** `some avg10`: percentual do tempo em que alguma tarefa esperou recurso. */
  psi_some_avg10: number;
  /** Vagas que o worker se declara capaz de atender agora. */
  slots: number;
}

export interface AdmissionLimits {
  /** Memória livre mínima para aceitar mais um job. */
  min_free_memory_bytes: number;
  /** Abaixo disso o swap já está sendo consumido de verdade. */
  min_swap_free_bytes: number;
  /** Acima disso o host está sob pressão de memória/IO. */
  max_psi_some_avg10: number;
  /** Teto de concorrência medido em teste de saturação (RNF-18/P-17). */
  max_concurrency: number;
}

export interface AdmissionDecision {
  admit: boolean;
  reason:
    | "ok"
    | "at_capacity"
    | "low_memory"
    | "low_swap"
    | "high_psi"
    | "kill_switch";
}

// Valores iniciais de partida. Não são medida: RNF-18 manda definir a
// concorrência por teste de saturação, então cada deployment sobrescreve.
export const DEFAULT_LIMITS: AdmissionLimits = {
  min_free_memory_bytes: 512 * 1024 * 1024,
  min_swap_free_bytes: 256 * 1024 * 1024,
  max_psi_some_avg10: 20,
  max_concurrency: 2,
};

/**
 * Decide se cabe mais um job. O kill switch do operador (KAN-50) vem antes de
 * qualquer sinal de capacidade: estando acionado, nenhum job novo entra,
 * mesmo com a máquina livre. Depois dele, a ordem é a ordem em que os
 * motivos são reportados: concorrência primeiro (barato e definitivo),
 * depois memória, swap e PSI — do mais grosseiro para o mais fino.
 */
export function decideAdmission(
  capacity: Capacity,
  inFlight: number,
  limits: AdmissionLimits = DEFAULT_LIMITS,
  killSwitchEngaged = false,
): AdmissionDecision {
  if (killSwitchEngaged) return { admit: false, reason: "kill_switch" };
  const slots = Math.min(capacity.slots, limits.max_concurrency);
  if (inFlight >= slots) return { admit: false, reason: "at_capacity" };
  if (capacity.free_memory_bytes < limits.min_free_memory_bytes) {
    return { admit: false, reason: "low_memory" };
  }
  if (capacity.swap_free_bytes < limits.min_swap_free_bytes) {
    return { admit: false, reason: "low_swap" };
  }
  if (capacity.psi_some_avg10 > limits.max_psi_some_avg10) {
    return { admit: false, reason: "high_psi" };
  }
  return { admit: true, reason: "ok" };
}
