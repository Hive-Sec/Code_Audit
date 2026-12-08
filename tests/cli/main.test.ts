import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../../src/cli/main";
import { CLI_VERSION } from "../../src/cli/version";
import { ANSI, deps } from "./fixtures";

let cwd: string;
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "hive-main-"));
  mkdirSync(join(cwd, "repo"));
});
afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

const run = (args: string[], d = deps(cwd)) =>
  main(["bun", "hive", ...args], d).then((code) => ({ code, d }));

describe("routing and exit codes", () => {
  test("version matches package.json", async () => {
    const pkg = JSON.parse(
      readFileSync(join(import.meta.dir, "../../package.json"), "utf8"),
    );
    expect(CLI_VERSION).toBe(pkg.version);
    expect(pkg.bin).toEqual({ hive: "./src/cli/main.ts" });
    const { code, d } = await run(["version"]);
    expect(code).toBe(0);
    expect(d.stdout.text).toBe(`hive ${CLI_VERSION}\n`);
  });

  test("--help exits 0", async () => {
    const { code, d } = await run(["--help"]);
    expect(code).toBe(0);
    expect(d.stdout.text).toContain("audit");
    expect(d.stdout.text).toContain("doctor");
  });

  test("usage errors exit 2, never 1", async () => {
    for (const args of [
      [],
      ["nope"],
      ["audit"],
      ["audit", "repo", "--format", "xml"],
      ["audit", "repo", "--fail-on", "severe"],
      ["audit", "repo", "--bogus"],
    ]) {
      const { code } = await run(args);
      expect(code).toBe(2);
    }
  });

  test("audit with repeated --scanner, global flags after the subcommand", async () => {
    const { code, d } = await run([
      "audit",
      "repo",
      "--scanner",
      "gitleaks",
      "--scanner",
      "semgrep",
      "--format",
      "json",
      "--fail-on",
      "high",
      "--no-color",
    ]);
    expect(code).toBe(1);
    const out = JSON.parse(d.stdout.text);
    expect(out.scanners).toHaveLength(2);
    expect(d.stdout.text).not.toMatch(ANSI);
  });

  test("audit --fail-on high with only medium findings exits 0", async () => {
    const { code } = await run([
      "audit",
      "repo",
      "--scanner",
      "semgrep",
      "--fail-on",
      "high",
      "--format",
      "sarif",
    ]);
    expect(code).toBe(0);
  });
});

describe("real process (no scanner binaries installed)", () => {
  test("piped audit with an empty PATH: exit 2, actionable message, no ANSI", () => {
    const proc = Bun.spawnSync(
      [
        process.execPath,
        join(import.meta.dir, "../../src/cli/main.ts"),
        "audit",
        join(cwd, "repo"),
        "--scanner",
        "gitleaks",
      ],
      {
        cwd,
        env: { PATH: "", HOME: cwd, XDG_CONFIG_HOME: join(cwd, "cfg") },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const stderr = proc.stderr.toString();
    expect(proc.exitCode).toBe(2);
    expect(proc.stdout.toString()).toBe("");
    expect(stderr).toContain('binary "gitleaks" not found');
    expect(stderr).not.toMatch(ANSI);
  });
});
