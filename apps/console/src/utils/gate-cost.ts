import { decideReservation } from "./credits-dashboard";

export const ESTIMATED_GATE_RESERVATION = 60n;
export const SAMPLE_SUFFICIENT_BALANCE = 100n;
export const SAMPLE_INSUFFICIENT_BALANCE = 42n;

export function evaluateGateReservation(available: bigint) {
  return decideReservation(available, ESTIMATED_GATE_RESERVATION);
}
