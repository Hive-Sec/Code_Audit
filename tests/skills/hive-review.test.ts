import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const SKILL = readFileSync("skills/hive-review/SKILL.md", "utf8");
const CHECKLIST = readFileSync(
  "skills/hive-review/references/surface-checklist.md",
  "utf8",
);

describe("hive-review skill (spec §9.7, KAN-59)", () => {
  test("declares name/description frontmatter", () => {
    expect(SKILL).toMatch(/^---\nname: hive-review\n/);
    expect(SKILL).toMatch(/\ndescription: .{30,}/);
  });

  test("cites the D-22 normative basis by identifier, not by copied text", () => {
    expect(SKILL).toMatch(/OWASP\s+Code\s+Review\s+Guide/);
    expect(SKILL).toMatch(/ASVS\s+5\.0\.0/);
    expect(SKILL).toMatch(/Top\s+10:2025/);
  });

  test("teaches the operational tool calls RF-IA-14 needs, not just prose", () => {
    expect(SKILL).toContain(
      "coverage_record(area, skill_id, skill_version, result)",
    );
    expect(SKILL).toContain("finding_record");
    for (const r of ["finding", "clean", "not_applicable"]) {
      expect(SKILL).toContain(r);
    }
  });

  test("points to support material read on demand, kept out of the short skill body", () => {
    expect(SKILL).toContain("references/surface-checklist.md");
    expect(CHECKLIST.length).toBeGreaterThan(500);
  });

  test("stays short: the method, not a tutorial", () => {
    expect(SKILL.length).toBeGreaterThan(1500);
    expect(SKILL.length).toBeLessThan(6000);
  });

  test("no skill instructs the agent to run a live exploit, a network request, or a shell command", () => {
    const lower = `${SKILL}\n${CHECKLIST}`.toLowerCase();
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
