import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const SKILL = readFileSync("skills/hive-fix/SKILL.md", "utf8");
const FLAT = SKILL.replace(/\s+/g, " ");

describe("hive-fix skill (spec §9.7, D-22)", () => {
  test("declares the Fix-mode method in frontmatter", () => {
    expect(SKILL).toMatch(/^---\nname: hive-fix\n/);
    expect(SKILL).toMatch(/\ndescription: .{30,}/);
    expect(FLAT).toContain("HIVE Fix jobs");
  });

  test("requires a high-confidence finding from the exact reviewed commit", () => {
    expect(FLAT).toContain("high confidence");
    expect(FLAT).toContain("exact commit");
    expect(FLAT).toContain("tool-backed evidence");
    expect(FLAT).toContain("authorized");
  });

  test("preserves root-cause analysis and limits edits to authorized files", () => {
    expect(FLAT).toContain("Trace attacker-influenced data");
    expect(FLAT).toContain("Fix the root cause");
    expect(FLAT).toContain("Edit only the worker-authorized finding file(s)");
    expect(FLAT).toContain("If the complete fix needs a wider change, stop");
  });

  test("leaves deterministic post-fix verification to the worker", () => {
    expect(FLAT).toContain(
      "worker—not the model—must calculate and validate the diff",
    );
    expect(FLAT).toContain("rerun the applicable scanner or rule");
    expect(FLAT).toContain("Do not execute repository code");
    expect(FLAT).toContain("Do not create commits, open PRs, or merge");
  });

  test("cites OWASP sources without claiming complete compliance", () => {
    expect(FLAT).toMatch(/OWASP Code Review Guide/);
    expect(FLAT).toMatch(/OWASP Developer Guide/);
    expect(FLAT).toMatch(/ASVS 5\.0\.0/);
    expect(FLAT).toContain("does not claim ASVS compliance");
  });

  test("stays a concise procedure and does not direct live exploitation", () => {
    expect(SKILL.length).toBeGreaterThan(1500);
    expect(SKILL.length).toBeLessThan(7000);
    const lower = SKILL.toLowerCase();
    for (const term of [
      "curl ",
      "wget ",
      "nmap",
      "payload to send",
      "attack the target",
    ]) {
      expect(lower).not.toContain(term);
    }
  });
});
