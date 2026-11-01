import { describe, expect, test } from "bun:test";
import {
  ESTIMATED_GATE_RESERVATION,
  evaluateGateReservation,
} from "../src/utils/gate-cost";

describe("KAN-79: estimated gate reservation", () => {
  test("the estimate is shown before either approval gate", () => {
    expect(ESTIMATED_GATE_RESERVATION).toBe(60n);
  });

  test("insufficient balance blocks Gate 2 with a no-charge error", () => {
    const decision = evaluateGateReservation(42n);
    expect(decision.allowed).toBe(false);
    if (!decision.allowed) {
      expect(decision.message).toContain("42 available, 60 required");
      expect(decision.message).toContain("No credits were charged");
    }
  });

  test("a sufficient balance allows Gate 2 to expose its explicit approval", () => {
    expect(evaluateGateReservation(100n)).toEqual({ allowed: true });
  });
});
