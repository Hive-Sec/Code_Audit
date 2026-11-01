import { describe, expect, test } from "bun:test";
import { detectStacks, selectSkills } from "../../src/pi-runner/stack";

// KAN-63 (RF-IA-13, D-06): o worker decide a stack e a skill, nunca o agente.

describe("detectStacks", () => {
  test("package.json means javascript-typescript", () => {
    expect(detectStacks(["package.json", "README.md"])).toEqual([
      "javascript-typescript",
    ]);
  });

  test("tsconfig.json alone is still javascript-typescript", () => {
    expect(detectStacks(["tsconfig.json"])).toEqual(["javascript-typescript"]);
  });

  test("requirements.txt means python", () => {
    expect(detectStacks(["requirements.txt"])).toEqual(["python"]);
  });

  test("pyproject.toml also means python", () => {
    expect(detectStacks(["pyproject.toml"])).toEqual(["python"]);
  });

  test("a monorepo with both manifests detects both stacks", () => {
    expect(detectStacks(["package.json", "requirements.txt"]).sort()).toEqual(
      (["javascript-typescript", "python"] as const).toSorted(),
    );
  });

  test("an unrecognized stack (e.g. Go) detects nothing", () => {
    expect(detectStacks(["go.mod", "go.sum"])).toEqual([]);
  });

  test("an empty root detects nothing", () => {
    expect(detectStacks([])).toEqual([]);
  });
});

describe("selectSkills", () => {
  test("hive-review always comes first", () => {
    const selection = selectSkills([]);
    expect(selection.skillPaths[0]).toBe("skills/hive-review");
    expect(selection.detectedStacks).toEqual([]);
  });

  test("every hive-control-* and hive-vuln-* skill is always included, even with no stack detected", () => {
    const selection = selectSkills([]);
    for (const name of [
      "hive-control-security-pipeline",
      "hive-control-authentication",
      "hive-control-authorization",
      "hive-control-input-validation",
      "hive-vuln-xss",
      "hive-vuln-sqli",
      "hive-vuln-command-injection",
      "hive-vuln-path-traversal",
      "hive-vuln-ssrf",
      "hive-vuln-deserialization",
      "hive-vuln-csrf",
      "hive-vuln-business-logic",
      "hive-vuln-backdoors",
    ]) {
      expect(selection.skillPaths).toContain(`skills/${name}`);
    }
    // Nenhuma skill de linguagem entra sem stack detectada.
    expect(selection.skillPaths).not.toContain("skills/hive-lang-js-ts");
    expect(selection.skillPaths).not.toContain("skills/hive-lang-python");
  });

  test("a detected JS/TS stack adds skills/hive-lang-js-ts at the end", () => {
    const selection = selectSkills(["package.json"]);
    expect(selection.skillPaths.at(-1)).toBe("skills/hive-lang-js-ts");
  });

  test("a detected Python stack adds skills/hive-lang-python at the end", () => {
    const selection = selectSkills(["pyproject.toml"]);
    expect(selection.skillPaths.at(-1)).toBe("skills/hive-lang-python");
  });

  test("a monorepo with both manifests adds both language skills", () => {
    const selection = selectSkills(["package.json", "requirements.txt"]);
    expect(selection.skillPaths.slice(-2)).toEqual([
      "skills/hive-lang-js-ts",
      "skills/hive-lang-python",
    ]);
  });

  test("an unrecognized stack adds no language skill, but the fixed set stays", () => {
    const selection = selectSkills(["go.mod"]);
    expect(
      selection.skillPaths.some((p) => p.startsWith("skills/hive-lang-")),
    ).toBe(false);
    expect(selection.skillPaths).toContain("skills/hive-review");
  });

  test("the same input always produces the same selection (deterministic)", () => {
    const a = selectSkills(["package.json", "requirements.txt"]);
    const b = selectSkills(["package.json", "requirements.txt"]);
    expect(a).toEqual(b);
  });

  test("a custom skills root is honored for every entry", () => {
    const selection = selectSkills(["package.json"], "/pkg/skills");
    expect(selection.skillPaths[0]).toBe("/pkg/skills/hive-review");
    expect(selection.skillPaths.at(-1)).toBe("/pkg/skills/hive-lang-js-ts");
  });

  test("every selected path corresponds to a real SKILL.md in the repository", async () => {
    const { existsSync } = await import("node:fs");
    const { join } = await import("node:path");
    const root = join(import.meta.dir, "..", "..");
    const selection = selectSkills(["package.json", "requirements.txt"]);
    for (const skillPath of selection.skillPaths) {
      expect(existsSync(join(root, skillPath, "SKILL.md"))).toBe(true);
    }
  });
});
