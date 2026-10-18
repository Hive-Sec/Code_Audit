import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";

const dirs = readdirSync("skills", { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name.startsWith("hive-vuln-"))
  .map((d) => d.name);

const read = (id: string) => readFileSync(`skills/${id}/SKILL.md`, "utf8");

const EXPECTED = [
  "hive-vuln-xss",
  "hive-vuln-sqli",
  "hive-vuln-command-injection",
  "hive-vuln-path-traversal",
  "hive-vuln-ssrf",
  "hive-vuln-deserialization",
  "hive-vuln-csrf",
  "hive-vuln-business-logic",
  "hive-vuln-backdoors",
];

describe("hive-vuln-* skills (spec §9.7, D-22)", () => {
  test("every class listed in the spec has a skill directory", () => {
    expect(dirs.sort()).toEqual([...EXPECTED].sort());
  });

  test("each skill declares name/description frontmatter and a Sources section with an identifier", () => {
    for (const id of dirs) {
      const md = read(id);
      expect(md).toMatch(/^---\nname: /);
      expect(md).toContain(`name: ${id}`);
      expect(md).toMatch(/\ndescription: .{30,}/);
      expect(md).toMatch(/## Sources\n/);
      // D-22 regra 2: citação por identificador (ASVS, Top 10, CWE), não um link cru sem número.
      expect(md).toMatch(/CWE-\d+/);
      expect(md).toMatch(/Top\s+10:2025/);
      expect(md).toMatch(/ASVS\s+5\.0\.0/);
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
      // Essas skills descrevem o padrão para revisão estática; o Pi não tem rede nem bash (seção 9.1).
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
