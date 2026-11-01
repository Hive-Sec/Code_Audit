import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";

const dirs = readdirSync("skills", { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name.startsWith("hive-control-"))
  .map((d) => d.name);

const read = (id: string) => readFileSync(`skills/${id}/SKILL.md`, "utf8");

const EXPECTED = [
  "hive-control-security-pipeline",
  "hive-control-authentication",
  "hive-control-authorization",
  "hive-control-input-validation",
];

describe("hive-control-* skills (spec §9.7, D-22, KAN-60)", () => {
  test("every control listed in the ticket has a skill directory", () => {
    expect(dirs.sort()).toEqual([...EXPECTED].sort());
  });

  test("each skill declares name/description frontmatter and a Sources section with an identifier", () => {
    for (const id of dirs) {
      const md = read(id);
      expect(md).toMatch(/^---\nname: /);
      expect(md).toContain(`name: ${id}`);
      expect(md).toMatch(/\ndescription: .{30,}/);
      expect(md).toMatch(/## Sources\n/);
      expect(md).toMatch(/CWE-\d+/);
      if (id === "hive-control-security-pipeline") {
        expect(md).toContain("OWASP Top 10 CI/CD Security Risks (2023)");
      } else {
        expect(md).toMatch(/Top\s+10:2025/);
        expect(md).toMatch(/ASVS\s+5\.0\.0/);
      }
    }
  });

  test("each skill distinguishes the insecure pattern from a common false positive", () => {
    for (const id of dirs) {
      const md = read(id);
      expect(md).toMatch(/## Common false positive/);
      expect(md.length).toBeGreaterThan(1500);
    }
  });

  test("no skill instructs the agent to run a live exploit, a network request, or a shell command", () => {
    for (const id of dirs) {
      const md = read(id).toLowerCase();
      for (const term of [
        "curl ",
        "wget ",
        "nmap",
        "payload to send",
        "attack the target",
      ]) {
        expect(md).not.toContain(term);
      }
    }
  });
});
