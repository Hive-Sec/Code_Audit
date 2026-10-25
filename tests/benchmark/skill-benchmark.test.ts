import { describe, expect, test } from "bun:test";
import {
  DEFAULT_SKILL_THRESHOLDS,
  SkillBenchmarkFailed,
  assertSkillPassesBenchmark,
  scoreFindings,
  verifyFix,
} from "../../src/benchmark/skill-benchmark";

// KAN-62 (T-23): precisão e cobertura por skill, e o portão de promoção.

const vuln = (
  over: Partial<Parameters<typeof scoreFindings>[0][number]> = {},
) => ({
  vulnerabilityClass: "sql-injection",
  file: "src/db.ts",
  lineStart: 10,
  lineEnd: 12,
  ...over,
});

describe("scoreFindings", () => {
  test("a finding inside the expected line range is a true positive", () => {
    const result = scoreFindings(
      [vuln()],
      [{ file: "src/db.ts", lineStart: 11, lineEnd: 11 }],
    );
    expect(result).toEqual({
      precision: 1,
      recall: 1,
      truePositives: 1,
      falsePositives: 0,
      falseNegatives: 0,
    });
  });

  test("a finding in another file never matches", () => {
    const result = scoreFindings(
      [vuln()],
      [{ file: "src/other.ts", lineStart: 11, lineEnd: 11 }],
    );
    expect(result.truePositives).toBe(0);
    expect(result.falsePositives).toBe(1);
    expect(result.falseNegatives).toBe(1);
  });

  test("an extra finding beyond the expected ones lowers precision, not recall", () => {
    const result = scoreFindings(
      [vuln()],
      [
        { file: "src/db.ts", lineStart: 11, lineEnd: 11 },
        { file: "src/unrelated.ts", lineStart: 5, lineEnd: 5 },
      ],
    );
    expect(result.precision).toBe(0.5);
    expect(result.recall).toBe(1);
  });

  test("a missed vulnerability lowers recall, not precision", () => {
    const result = scoreFindings(
      [vuln(), vuln({ file: "src/other.ts", lineStart: 1, lineEnd: 1 })],
      [{ file: "src/db.ts", lineStart: 11, lineEnd: 11 }],
    );
    expect(result.precision).toBe(1);
    expect(result.recall).toBe(0.5);
  });

  test("two findings never both match the same expected vulnerability", () => {
    const result = scoreFindings(
      [vuln()],
      [
        { file: "src/db.ts", lineStart: 10, lineEnd: 10 },
        { file: "src/db.ts", lineStart: 12, lineEnd: 12 },
      ],
    );
    expect(result.truePositives).toBe(1);
    expect(result.falsePositives).toBe(1);
  });

  test("no expected and no actual findings is a perfect (vacuous) score", () => {
    expect(scoreFindings([], [])).toEqual({
      precision: 1,
      recall: 1,
      truePositives: 0,
      falsePositives: 0,
      falseNegatives: 0,
    });
  });

  test("no expected but something reported is pure noise: zero precision", () => {
    const result = scoreFindings(
      [],
      [{ file: "src/db.ts", lineStart: 1, lineEnd: 1 }],
    );
    expect(result.precision).toBe(0);
    expect(result.recall).toBe(1);
  });
});

describe("assertSkillPassesBenchmark", () => {
  test("passes at exactly the threshold", () => {
    expect(() =>
      assertSkillPassesBenchmark("sqli-skill", {
        precision: DEFAULT_SKILL_THRESHOLDS.minPrecision,
        recall: DEFAULT_SKILL_THRESHOLDS.minRecall,
        truePositives: 8,
        falsePositives: 2,
        falseNegatives: 2,
      }),
    ).not.toThrow();
  });

  test("fails below either threshold, and carries the result for reporting", () => {
    const result = {
      precision: 0.5,
      recall: 0.9,
      truePositives: 9,
      falsePositives: 9,
      falseNegatives: 1,
    };
    try {
      assertSkillPassesBenchmark("sqli-skill", result);
      throw new Error("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(SkillBenchmarkFailed);
      expect((e as SkillBenchmarkFailed).skillId).toBe("sqli-skill");
      expect((e as SkillBenchmarkFailed).result).toEqual(result);
    }
  });
});

describe("verifyFix", () => {
  test("the finding is gone and no regression was introduced", () => {
    const target = vuln();
    const before = [{ file: "src/db.ts", lineStart: 11, lineEnd: 11 }];
    const after: typeof before = [];
    expect(verifyFix(before, after, target)).toEqual({
      stillPresent: false,
      introduced: [],
    });
  });

  test("the fix did not actually remove the finding", () => {
    const target = vuln();
    const before = [{ file: "src/db.ts", lineStart: 11, lineEnd: 11 }];
    expect(verifyFix(before, before, target).stillPresent).toBe(true);
  });

  test("a new finding appearing only after the fix is flagged as introduced", () => {
    const target = vuln();
    const before = [{ file: "src/db.ts", lineStart: 11, lineEnd: 11 }];
    const after = [{ file: "src/other.ts", lineStart: 3, lineEnd: 3 }];
    const result = verifyFix(before, after, target);
    expect(result.stillPresent).toBe(false);
    expect(result.introduced).toEqual(after);
  });
});
