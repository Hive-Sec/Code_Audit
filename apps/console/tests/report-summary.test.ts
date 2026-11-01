import { describe, expect, test } from "bun:test";
import { sampleFindings } from "../src/mock/findings-sample";
import { summarizeReport } from "../src/utils/report-summary";

describe("KAN-74: report executive summary", () => {
  test("counts only verified findings and affected files", () => {
    expect(summarizeReport(sampleFindings)).toEqual({
      total: 3,
      files: 3,
      bySeverity: { critical: 1, high: 1, medium: 1, low: 0 },
    });
  });

  test("empty evidence does not appear in the report summary", () => {
    const summary = summarizeReport(sampleFindings.slice(3));
    expect(summary).toEqual({
      total: 0,
      files: 0,
      bySeverity: { critical: 0, high: 0, medium: 0, low: 0 },
    });
  });

  test("severity counts are derived from findings and never claim compliance", () => {
    const summary = summarizeReport(sampleFindings);
    expect(Object.values(summary.bySeverity).reduce((a, b) => a + b, 0)).toBe(
      summary.total,
    );
    expect("compliance" in summary).toBe(false);
  });
});
