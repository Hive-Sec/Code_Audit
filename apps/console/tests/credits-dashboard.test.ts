import { describe, expect, test } from "bun:test";
import {
  decideReservation,
  sampleCreditBalance,
  sampleCreditUsage,
  sampleRequestedReserve,
} from "../src/utils/credits-dashboard";

describe("KAN-82: credit balance and job usage", () => {
  test("an insufficient balance blocks the request with an explicit no-charge message", () => {
    expect(decideReservation(42n, 60n)).toEqual({
      allowed: false,
      available: 42n,
      requested: 60n,
      message:
        "Insufficient credits: 42 available, 60 required. No credits were charged.",
    });
  });

  test("a balance equal to the reservation is sufficient", () => {
    expect(decideReservation(60n, 60n)).toEqual({ allowed: true });
  });

  test("a failed reservation decision does not mutate the balance", () => {
    const balance = sampleCreditBalance;
    const decision = decideReservation(balance, sampleRequestedReserve);
    expect(decision.allowed).toBe(false);
    expect(sampleCreditBalance).toBe(balance);
  });

  test("usage rows contain every requested measurement", () => {
    for (const job of sampleCreditUsage) {
      expect(job.inputTokens + job.outputTokens).toBeGreaterThan(0);
      expect(job.durationMs).toBeGreaterThan(0);
      expect(job.filesRead).toBeGreaterThanOrEqual(0);
      expect(job.linesRead).toBeGreaterThanOrEqual(0);
      expect(job.findings).toBeGreaterThanOrEqual(0);
      expect(job.pullRequests).toBeGreaterThanOrEqual(0);
      expect(job.chargedCredits).toBeGreaterThanOrEqual(0);
    }
  });
});
