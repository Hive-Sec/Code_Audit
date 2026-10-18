import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";

const dirs = readdirSync("skills", { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name.startsWith("hive-lang-"))
  .map((d) => d.name);

const read = (id: string) => readFileSync(`skills/${id}/SKILL.md`, "utf8");

const EXPECTED = ["hive-lang-python", "hive-lang-js-ts"];

describe("hive-lang-* skills (spec §9.7, D-06, D-22/D-23, KAN-61)", () => {
  test("has a skill for both D-06 stacks (JS/TS and Python)", () => {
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
      expect(md).toMatch(/Top\s+10:2025/);
      expect(md).toMatch(/ASVS\s+5\.0\.0/);
    }
  });

  test("teaches the framework-specific idiom, not just the generic class", () => {
    for (const id of dirs) {
      const md = read(id);
      expect(md).toMatch(/## Framework-specific idiom/);
      expect(md).toMatch(/## Common false positive/);
      expect(md.length).toBeGreaterThan(1500);
    }
  });

  test("cites the generic hive-vuln-*/hive-control-* layer instead of repeating it", () => {
    for (const id of dirs) {
      const md = read(id);
      expect(md).toMatch(/hive-vuln-/);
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
