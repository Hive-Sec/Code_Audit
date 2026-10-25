import { describe, expect, test } from "bun:test";
import {
  RegressionBlocked,
  assertNoRegression,
  compareRuns,
} from "../../src/benchmark/regression";

// KAN-91 (T-23 contínuo): comparação de qualidade e custo entre versões.

const run = (over: Partial<Parameters<typeof compareRuns>[0]> = {}) => ({
  skillId: "hive-vuln-sqli",
  version: "v1",
  precision: 0.9,
  recall: 0.85,
  totalTokens: 10_000,
  costCents: 50,
  ...over,
});

describe("compareRuns", () => {
  test("an identical run is not a regression", () => {
    const report = compareRuns(run(), run({ version: "v2" }));
    expect(report.isRegression).toBe(false);
    expect(report.reasons).toEqual([]);
  });

  test("an improvement is never flagged as a regression", () => {
    const report = compareRuns(
      run(),
      run({ version: "v2", precision: 0.95, recall: 0.9, costCents: 10 }),
    );
    expect(report.isRegression).toBe(false);
  });

  test("a precision drop beyond the threshold is a regression", () => {
    const report = compareRuns(run(), run({ version: "v2", precision: 0.8 }));
    expect(report.isRegression).toBe(true);
    expect(report.reasons.some((r) => r.includes("precision"))).toBe(true);
  });

  test("a small precision drop within the threshold is tolerated", () => {
    const report = compareRuns(run(), run({ version: "v2", precision: 0.87 }));
    expect(report.isRegression).toBe(false);
  });

  test("a recall drop beyond the threshold is a regression", () => {
    const report = compareRuns(run(), run({ version: "v2", recall: 0.7 }));
    expect(report.isRegression).toBe(true);
    expect(report.reasons.some((r) => r.includes("recall"))).toBe(true);
  });

  test("a cost increase beyond the threshold is a regression even with the same quality", () => {
    const report = compareRuns(run(), run({ version: "v2", costCents: 100 }));
    expect(report.isRegression).toBe(true);
    expect(report.reasons.some((r) => r.includes("cost"))).toBe(true);
  });

  test("a moderate cost increase within the threshold is tolerated", () => {
    const report = compareRuns(run(), run({ version: "v2", costCents: 55 }));
    expect(report.isRegression).toBe(false);
  });

  test("going from zero cost to any cost is flagged without dividing by zero", () => {
    const report = compareRuns(
      run({ costCents: 0 }),
      run({ version: "v2", costCents: 1 }),
    );
    expect(report.costDeltaFraction).toBe(Number.POSITIVE_INFINITY);
    expect(report.isRegression).toBe(true);
  });

  test("zero cost staying zero is not a regression", () => {
    const report = compareRuns(
      run({ costCents: 0 }),
      run({ version: "v2", costCents: 0 }),
    );
    expect(report.costDeltaFraction).toBe(0);
    expect(report.isRegression).toBe(false);
  });
});

describe("assertNoRegression", () => {
  test("passes through a clean report", () => {
    const report = compareRuns(run(), run({ version: "v2" }));
    expect(() => assertNoRegression(report)).not.toThrow();
  });

  test("throws RegressionBlocked, carrying the report, when it regressed", () => {
    const report = compareRuns(run(), run({ version: "v2", precision: 0.5 }));
    try {
      assertNoRegression(report);
      throw new Error("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(RegressionBlocked);
      expect((e as RegressionBlocked).report).toBe(report);
    }
  });
});
