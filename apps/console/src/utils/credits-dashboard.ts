export interface CreditJobUsage {
  id: string;
  repository: string;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  filesRead: number;
  linesRead: number;
  findings: number;
  pullRequests: number;
  chargedCredits: number;
}

export type ReservationDecision =
  | { allowed: true }
  | {
      allowed: false;
      available: bigint;
      requested: bigint;
      message: string;
    };

export function decideReservation(
  available: bigint,
  requested: bigint,
): ReservationDecision {
  if (available >= requested) return { allowed: true };
  return {
    allowed: false,
    available,
    requested,
    message: `Insufficient credits: ${available} available, ${requested} required. No credits were charged.`,
  };
}

export const sampleCreditBalance = 42n;
export const sampleRequestedReserve = 60n;

export const sampleCreditUsage: CreditJobUsage[] = [
  {
    id: "job-4a7c2e10-9d12-4c11",
    repository: "hive-sec/code-audit",
    inputTokens: 32_000,
    outputTokens: 8_000,
    durationMs: 186_000,
    filesRead: 214,
    linesRead: 8_240,
    findings: 3,
    pullRequests: 0,
    chargedCredits: 42,
  },
  {
    id: "job-9d82e103-41f4-4860",
    repository: "hive-sec/sample-service",
    inputTokens: 12_400,
    outputTokens: 2_100,
    durationMs: 94_000,
    filesRead: 88,
    linesRead: 2_710,
    findings: 1,
    pullRequests: 0,
    chargedCredits: 17,
  },
];
