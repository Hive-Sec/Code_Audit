import { describe, expect, test } from "bun:test";
import {
  falsePositiveRate,
  qualityBySkill,
} from "../../src/app/findings/quality-metrics";

// KAN-90 (RF-FND-05): taxa de falso positivo geral e por skill.

describe("falsePositiveRate", () => {
  test("an open finding does not count toward the rate yet (no decision made)", () => {
    expect(falsePositiveRate([{ status: "open", skill_id: null }])).toEqual({
      total: 1,
      falsePositives: 0,
      riskAccepted: 0,
      falsePositiveRate: 0,
    });
  });

  test("mixes of fixed and false_positive compute the rate over decided findings", () => {
    const rows = [
      { status: "fixed", skill_id: null },
      { status: "false_positive", skill_id: null },
      { status: "false_positive", skill_id: null },
      { status: "open", skill_id: null },
    ];
    const result = falsePositiveRate(rows);
    expect(result.total).toBe(4);
    expect(result.falsePositives).toBe(2);
    // denominador: 3 decididos (fixed + 2 false_positive), open não entra
    expect(result.falsePositiveRate).toBeCloseTo(2 / 3, 6);
  });

  test("risk_accepted counts as decided but not as a false positive", () => {
    const rows = [
      { status: "risk_accepted", skill_id: null },
      { status: "false_positive", skill_id: null },
    ];
    expect(falsePositiveRate(rows).falsePositiveRate).toBeCloseTo(0.5, 6);
  });

  test("no findings at all is a zero rate, not a division by zero", () => {
    expect(falsePositiveRate([]).falsePositiveRate).toBe(0);
  });
});

describe("qualityBySkill", () => {
  test("groups by skill_id and ignores findings with no skill attributed", () => {
    const rows = [
      { status: "false_positive", skill_id: "hive-vuln-sqli" },
      { status: "fixed", skill_id: "hive-vuln-sqli" },
      { status: "fixed", skill_id: "hive-vuln-xss" },
      { status: "false_positive", skill_id: null },
    ];
    const bySkill = qualityBySkill(rows);
    expect(bySkill["hive-vuln-sqli"]?.falsePositiveRate).toBeCloseTo(0.5, 6);
    expect(bySkill["hive-vuln-xss"]?.falsePositiveRate).toBe(0);
    expect(Object.keys(bySkill)).not.toContain("null");
  });

  test("an empty list groups into nothing", () => {
    expect(qualityBySkill([])).toEqual({});
  });
});
