import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXIT_ERROR, EXIT_OK } from "../../src/cli/commands/audit";
import { runDoctor } from "../../src/cli/commands/doctor";
import { emptyConfig } from "../../src/cli/config";
import { checkBinary, checkCaches, resolveBinary } from "../../src/cli/doctor";
import { buffer, ANSI } from "./fixtures";

// Binários fake: scripts de shell que só imprimem a versão (nenhum scanner real).
const describeUnix = process.platform === "win32" ? describe.skip : describe;

let dir: string;

function fakeBin(name: string, versionOutput: string): string {
  const path = join(dir, "bin", name);
  writeFileSync(path, `#!/bin/sh\nprintf '%s\\n' '${versionOutput}'\n`);
  chmodSync(path, 0o755);
  return path;
}

function caches() {
  mkdirSync(join(dir, "trivy", "db"), { recursive: true });
  writeFileSync(join(dir, "trivy", "db", "trivy.db"), "");
  mkdirSync(join(dir, "osvhome", "osv-scalibr"), { recursive: true });
}

function writeConfig(bins: Record<string, string>): string {
  const path = join(dir, "hive.toml");
  writeFileSync(
    path,
    `[scanners]\n${Object.entries(bins)
      .map(([k, v]) => `${k} = "${v}"`)
      .join(
        "\n",
      )}\n[trivy]\ncache_dir = "${join(dir, "trivy")}"\n[osv]\ncache_home = "${join(dir, "osvhome")}"\n`,
  );
  return path;
}

const ctx = () => ({
  stdout: buffer(false),
  stderr: buffer(false),
  env: { PATH: join(dir, "bin"), HOME: dir, XDG_CONFIG_HOME: join(dir, "cfg") },
  cwd: dir,
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hive-doctor-"));
  mkdirSync(join(dir, "bin"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describeUnix("hive doctor with fake binaries", () => {
  test("all pinned versions and caches present: exit 0", async () => {
    caches();
    const config = writeConfig({
      gitleaks: fakeBin("gitleaks", "8.30.1"),
      semgrep: fakeBin("semgrep", "1.183.0"),
      trivy: fakeBin("trivy", "Version: 0.72.0"),
      osv: fakeBin("osv", "osv-scanner version: 2.7.0"),
    });
    const c = ctx();
    expect(await runDoctor({ config }, c)).toBe(EXIT_OK);
    expect(c.stdout.text).toContain("All prerequisites satisfied.");
    expect(c.stdout.text).toMatch(/✔ ok {4}gitleaks {5}8\.30\.1 {4}8\.30\.1/);
    expect(c.stdout.text).not.toMatch(ANSI);
  });

  test("binaries found via PATH by default name", async () => {
    fakeBin("gitleaks", "8.30.1");
    const c = ctx();
    const check = await checkBinary("gitleaks", emptyConfig(), c);
    expect(check.status).toBe("ok");
    expect(check.path).toBe(join(dir, "bin", "gitleaks"));
  });

  test("wrong version: shows expected × found and exits 2", async () => {
    caches();
    const config = writeConfig({
      gitleaks: fakeBin("gitleaks", "8.18.0"),
      semgrep: fakeBin("semgrep", "1.183.0"),
      trivy: fakeBin("trivy", "Version: 0.72.0"),
      osv: fakeBin("osv", "osv-scanner version: 2.7.0"),
    });
    const c = ctx();
    expect(await runDoctor({ config }, c)).toBe(EXIT_ERROR);
    expect(c.stdout.text).toMatch(/✖ fail {2}gitleaks {5}8\.30\.1 {4}8\.18\.0/);
    expect(c.stdout.text).toContain("1 problem found.");
  });

  test("missing binary and caches: install hints, exit 2", async () => {
    const c = ctx();
    expect(await runDoctor({}, c)).toBe(EXIT_ERROR);
    expect(c.stdout.text).toContain(
      'binary "osv-scanner" not found; go install',
    );
    expect(c.stdout.text).toContain("pip install semgrep==1.183.0");
    expect(c.stdout.text).toContain("Trivy DB not found");
    expect(c.stdout.text).toContain("6 problems found.");
  });

  test("colored ok/fail on a TTY", async () => {
    const c = ctx();
    c.stdout.isTTY = true;
    await runDoctor({}, c);
    expect(c.stdout.text).toContain("\u001b[31m✖ fail");
    const c2 = ctx();
    c2.stdout.isTTY = true;
    await runDoctor({ color: false }, c2);
    expect(c2.stdout.text).not.toMatch(ANSI);
  });

  test("injected fake detection is honored", async () => {
    const c = { ...ctx(), resolveBinary: () => null };
    fakeBin("gitleaks", "8.30.1");
    await runDoctor({}, c);
    expect(c.stdout.text).toContain('binary "gitleaks" not found');
  });

  test("invalid config: exit 2", async () => {
    writeFileSync(join(dir, "bad.toml"), '[output]\nformat = "xml"\n');
    const c = ctx();
    expect(await runDoctor({ config: "bad.toml" }, c)).toBe(EXIT_ERROR);
    expect(c.stderr.text).toContain("output.format must be one of");
  });
});

describeUnix("resolveBinary", () => {
  test("explicit path must exist and be executable", () => {
    const exe = fakeBin("x", "1");
    const plain = join(dir, "bin", "plain");
    writeFileSync(plain, "");
    chmodSync(plain, 0o644);
    expect(resolveBinary(exe, "")).toBe(exe);
    expect(resolveBinary(plain, "")).toBeNull();
    expect(resolveBinary(join(dir, "nope"), "")).toBeNull();
    expect(resolveBinary(join(dir, "bin"), "")).toBeNull();
  });

  test("bare name is looked up only in the given PATH", () => {
    fakeBin("tool", "1");
    expect(resolveBinary("tool", join(dir, "bin"))).toBe(
      join(dir, "bin", "tool"),
    );
    expect(resolveBinary("tool", "")).toBeNull();
  });
});

describe("checkCaches", () => {
  test("defaults follow XDG_CACHE_HOME", () => {
    const [trivy, osv] = checkCaches(emptyConfig(), {
      XDG_CACHE_HOME: "/nonexistent-x",
    });
    expect(trivy?.path).toBe("/nonexistent-x/trivy/db/trivy.db");
    expect(trivy?.ok).toBe(false);
    expect(osv?.path).toBe("/nonexistent-x/osv-scalibr");
    expect(osv?.ok).toBe(false);
  });
});
