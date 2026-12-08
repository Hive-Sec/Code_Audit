import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EXIT_ERROR,
  EXIT_FINDINGS,
  EXIT_OK,
  meetsFailOn,
  runAudit,
} from "../../src/cli/commands/audit";
import { GitleaksError, normalizeGitleaks } from "../../src/scanners/gitleaks";
import { SemgrepError } from "../../src/scanners/semgrep";
import {
  buffer,
  ANSI,
  SECRET,
  deps,
  fakeRunners,
  finding,
  spyProgress,
} from "./fixtures";

let cwd: string;
let repo: string;

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "hive-cli-test-"));
  repo = join(cwd, "repo");
  mkdirSync(repo);
});
afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

const audit = (over: Record<string, unknown> = {}) => ({
  target: "repo",
  ...over,
});

describe("runAudit orchestration", () => {
  test("runs all four scanners by default and normalizes (trivy+osv dedupe)", async () => {
    const { runners, calls } = fakeRunners();
    const d = deps(cwd, { runners });
    const code = await runAudit(audit({ format: "json" }), d);
    expect(code).toBe(EXIT_OK);
    expect(calls).toMatchObject({ gitleaks: 1, semgrep: 1, trivy: 1, osv: 1 });
    const out = JSON.parse(d.stdout.text);
    expect(out.scanners.map((s: { scanner: string }) => s.scanner)).toEqual([
      "gitleaks",
      "semgrep",
      "trivy",
      "osv",
    ]);
    // lodash (trivy) = osv twin → 1 duplicata; total 4 achados
    expect(out.duplicates).toBe(1);
    expect(out.summary).toEqual({
      critical: 1,
      high: 1,
      medium: 1,
      low: 1,
      info: 0,
      total: 4,
    });
  });

  test("--scanner runs only the chosen scanners", async () => {
    const { runners, calls } = fakeRunners();
    const d = deps(cwd, { runners });
    await runAudit(
      audit({ scanner: ["semgrep", "gitleaks"], format: "json" }),
      d,
    );
    expect(calls).toMatchObject({ gitleaks: 1, semgrep: 1, trivy: 0, osv: 0 });
    const out = JSON.parse(d.stdout.text);
    expect(out.scanners.map((s: { scanner: string }) => s.scanner)).toEqual([
      "gitleaks",
      "semgrep",
    ]);
  });

  test("unknown scanner is a usage error (exit 2)", async () => {
    const d = deps(cwd);
    expect(await runAudit(audit({ scanner: ["nope"] }), d)).toBe(EXIT_ERROR);
    expect(d.stderr.text).toContain('unknown scanner "nope"');
  });

  test("invalid --jobs is a usage error", async () => {
    for (const jobs of ["0", "-1", "two", "1.5"]) {
      const d = deps(cwd);
      expect(await runAudit(audit({ jobs }), d)).toBe(EXIT_ERROR);
    }
  });

  test("--jobs bounds concurrency", async () => {
    let active = 0;
    let peak = 0;
    const slow = async <T>(v: T): Promise<T> => {
      active += 1;
      peak = Math.max(peak, active);
      await Bun.sleep(10);
      active -= 1;
      return v;
    };
    const { runners } = fakeRunners({
      gitleaks: () => slow([]),
      semgrep: () => slow([]),
      trivy: () => slow([]),
      osv: () => slow([]),
    });
    await runAudit(audit({ format: "json" }), deps(cwd, { runners }));
    expect(peak).toBe(1);
    peak = 0;
    await runAudit(
      audit({ format: "json", jobs: "2" }),
      deps(cwd, { runners }),
    );
    expect(peak).toBe(2);
  });

  test("target must be an existing directory", async () => {
    const d = deps(cwd);
    expect(await runAudit(audit({ target: "missing" }), d)).toBe(EXIT_ERROR);
    writeFileSync(join(cwd, "file.txt"), "x");
    const d2 = deps(cwd);
    expect(await runAudit(audit({ target: "file.txt" }), d2)).toBe(EXIT_ERROR);
    expect(d2.stderr.text).toContain("not a directory");
  });
});

describe("fail closed (exit 2)", () => {
  test("missing binary: actionable message, no scanner runs, no report", async () => {
    const { runners, calls } = fakeRunners();
    const d = deps(cwd, {
      runners,
      resolveBinary: (bin) => (bin === "trivy" ? null : `/fake/bin/${bin}`),
    });
    expect(await runAudit(audit({ format: "json" }), d)).toBe(EXIT_ERROR);
    expect(calls.gitleaks + calls.semgrep + calls.trivy + calls.osv).toBe(0);
    expect(d.stdout.text).toBe("");
    expect(d.stderr.text).toContain('trivy failed: binary "trivy" not found');
    expect(d.stderr.text).toContain("install trivy 0.72.0");
  });

  test("wrong pinned version: exit 2 with install hint", async () => {
    const { runners } = fakeRunners({
      gitleaks: async () => {
        throw new GitleaksError(
          'gitleaks is not the pinned version: expected 8.30.1, got "8.0.0"',
        );
      },
    });
    const d = deps(cwd, { runners });
    expect(await runAudit(audit({ format: "json" }), d)).toBe(EXIT_ERROR);
    expect(d.stdout.text).toBe("");
    expect(d.stderr.text).toContain("not the pinned version");
    expect(d.stderr.text).toContain("install gitleaks 8.30.1");
  });

  test("timeout: names the scanner and the limit", async () => {
    const { runners } = fakeRunners({
      semgrep: async () => {
        throw new SemgrepError("Semgrep timed out");
      },
    });
    const d = deps(cwd, { runners });
    expect(await runAudit(audit({ format: "table" }), d)).toBe(EXIT_ERROR);
    expect(d.stderr.text).toContain(
      "semgrep failed: Semgrep timed out (limit 600s)",
    );
  });

  test("unmasked report from the normalizer is an error, never 'no findings'", async () => {
    const { runners } = fakeRunners({
      gitleaks: async (root) =>
        normalizeGitleaks(
          [{ RuleID: "r", File: `${root}/a`, Secret: SECRET, Match: SECRET }],
          root,
        ),
    });
    const d = deps(cwd, { runners });
    const code = await runAudit(audit({ format: "json", failOn: "never" }), d);
    expect(code).toBe(EXIT_ERROR);
    expect(d.stdout.text).toBe("");
    expect(d.stderr.text).toContain("unmasked secret");
    expect(d.stderr.text).not.toContain(SECRET);
  });

  test("one failing scanner aborts even if others found nothing", async () => {
    const { runners } = fakeRunners({
      gitleaks: async () => [],
      semgrep: async () => [],
      trivy: async () => [],
      osv: async () => {
        throw new Error("OSV-Scanner exited with code 127");
      },
    });
    const progress = spyProgress();
    const d = deps(cwd, { runners, progress });
    d.stdout.isTTY = true;
    d.stderr.isTTY = true;
    expect(await runAudit(audit({}), d)).toBe(EXIT_ERROR);
    expect(d.stderr.text).toContain("osv-scanner failed");
    expect(d.stderr.text).toContain("no report was produced");
    expect(d.stdout.text).not.toContain("No findings");
    expect(progress.events).toContain("fail:osv");
    expect(progress.events.at(-1)).toBe("stop");
  });
});

describe("--fail-on", () => {
  test("high: 1 with a high/critical finding, 0 otherwise", async () => {
    expect(
      await runAudit(audit({ format: "json", failOn: "high" }), deps(cwd)),
    ).toBe(EXIT_FINDINGS);
    const onlyMedium = fakeRunners({
      gitleaks: async () => [],
      trivy: async () => [],
      osv: async () => [],
    }).runners;
    expect(
      await runAudit(
        audit({ format: "json", failOn: "high" }),
        deps(cwd, { runners: onlyMedium }),
      ),
    ).toBe(EXIT_OK);
  });

  test("default is never", async () => {
    expect(await runAudit(audit({ format: "json" }), deps(cwd))).toBe(EXIT_OK);
  });

  test("meetsFailOn thresholds", () => {
    const low = [finding({ severity: "low" })];
    expect(meetsFailOn(low, "low")).toBe(true);
    expect(meetsFailOn(low, "medium")).toBe(false);
    expect(meetsFailOn(low, "info")).toBe(true);
    expect(meetsFailOn(low, "never")).toBe(false);
    expect(meetsFailOn([], "info")).toBe(false);
    expect(meetsFailOn([finding({ severity: "critical" })], "critical")).toBe(
      true,
    );
  });
});

describe("TTY handling", () => {
  test("json/sarif never emit ANSI or progress, even on a TTY", async () => {
    for (const format of ["json", "sarif"]) {
      const progress = spyProgress();
      const d = deps(cwd, { progress });
      d.stdout.isTTY = true;
      d.stderr.isTTY = true;
      await runAudit(audit({ format }), d);
      expect(d.stdout.text).not.toMatch(ANSI);
      expect(d.stderr.text).not.toMatch(ANSI);
      expect(progress.events).toEqual([]);
      JSON.parse(d.stdout.text);
    }
  });

  test("pretty in a pipe degrades to plain table (no ANSI, no banner)", async () => {
    const progress = spyProgress();
    const d = deps(cwd, { progress });
    await runAudit(audit({}), d);
    expect(d.stdout.text).not.toMatch(ANSI);
    expect(d.stdout.text.startsWith("hive 0.1.0 — repo\n")).toBe(true);
    expect(d.stdout.text).toContain("│ SEV │ FILE:LINE");
    expect(d.stdout.text).toContain("Summary — 4 findings across 4 scanners");
    expect(d.stdout.text).not.toContain("██");
    expect(progress.events).toEqual([]);
  });

  test("pretty on a TTY: banner, colors, progress steps in order", async () => {
    const progress = spyProgress();
    const d = deps(cwd, { progress });
    d.stdout.isTTY = true;
    d.stderr.isTTY = true;
    expect(await runAudit(audit({}), d)).toBe(EXIT_OK);
    expect(d.stdout.text).toContain("██╗  ██╗");
    expect(d.stdout.text).toContain("4 scanners · 2026-12-08 14:32 UTC");
    expect(d.stdout.text).toMatch(ANSI);
    expect(progress.events).toEqual([
      "begin:check,gitleaks,semgrep,trivy,osv,normalize,report",
      "step:check",
      "start:gitleaks",
      "done:gitleaks:1",
      "start:semgrep",
      "done:semgrep:1",
      "start:trivy",
      "done:trivy:1",
      "start:osv",
      "done:osv:2",
      "step:normalize",
      "step:report",
      "stop",
    ]);
  });

  test("--no-color and NO_COLOR turn off ANSI and progress on a TTY", async () => {
    for (const setup of [
      { color: false, env: {} },
      { color: true, env: { NO_COLOR: "1" } },
    ]) {
      const progress = spyProgress();
      const d = deps(cwd, { progress });
      d.env = { ...d.env, ...setup.env };
      d.stdout.isTTY = true;
      d.stderr.isTTY = true;
      await runAudit(audit({ color: setup.color }), d);
      expect(d.stdout.text).not.toMatch(ANSI);
      expect(progress.events).toEqual([]);
    }
  });

  test("--quiet prints only the findings table", async () => {
    const d = deps(cwd);
    await runAudit(audit({ quiet: true }), d);
    expect(d.stdout.text).not.toContain("hive 0.1.0");
    expect(d.stdout.text).not.toContain("Summary");
    expect(d.stdout.text).toContain("github-pat");
    const empty = fakeRunners({
      gitleaks: async () => [],
      semgrep: async () => [],
      trivy: async () => [],
      osv: async () => [],
    }).runners;
    const d2 = deps(cwd, { runners: empty });
    await runAudit(audit({ quiet: true }), d2);
    expect(d2.stdout.text).toBe("");
  });

  test("--verbose logs the exact scanner command to stderr", async () => {
    const d = deps(cwd);
    await runAudit(
      audit({ format: "json", verbose: true, scanner: ["gitleaks"] }),
      d,
    );
    expect(d.stderr.text).toContain("debug: gitleaks: /fake/bin/gitleaks dir ");
    expect(d.stderr.text).toContain("--redact=100");
  });
});

describe("output and config", () => {
  test("--output writes the file without ANSI and leaves stdout empty", async () => {
    const d = deps(cwd);
    d.stdout.isTTY = true;
    await runAudit(audit({ output: "out.txt" }), d);
    expect(d.stdout.text).toBe("");
    const written = readFileSync(join(cwd, "out.txt"), "utf8");
    expect(written).not.toMatch(ANSI);
    expect(written).toContain("github-pat");
  });

  test("config supplies binaries, format and fail_on; flags win", async () => {
    writeFileSync(
      join(cwd, "hive.toml"),
      '[scanners]\ngitleaks = "/opt/gl"\n[output]\nformat = "json"\nfail_on = "critical"\n',
    );
    const { runners, calls } = fakeRunners();
    const d = deps(cwd, { runners });
    expect(await runAudit(audit({}), d)).toBe(EXIT_FINDINGS);
    expect(calls.bins.gitleaks).toBe("/opt/gl");
    expect(calls.bins.semgrep).toBe("/fake/bin/semgrep");
    JSON.parse(d.stdout.text);
    const d2 = deps(cwd, { runners });
    expect(
      await runAudit(audit({ format: "markdown", failOn: "never" }), d2),
    ).toBe(EXIT_OK);
    expect(d2.stdout.text).toContain("## HIVE audit");
  });

  test("invalid config fails with exit 2", async () => {
    writeFileSync(join(cwd, "bad.toml"), "[scanners]\nfoo = 1\n");
    const d = deps(cwd);
    expect(await runAudit(audit({ config: "bad.toml" }), d)).toBe(EXIT_ERROR);
    expect(d.stderr.text).toContain('unknown key "scanners.foo"');
  });
});

describe("secret masking (RN-33 regression)", () => {
  test("no format ever prints the raw secret", async () => {
    for (const format of ["pretty", "table", "json", "sarif", "markdown"]) {
      const d = deps(cwd);
      d.stdout.isTTY = format === "pretty";
      d.stderr = buffer(format === "pretty");
      d.progress = spyProgress();
      await runAudit(audit({ format, verbose: true }), d);
      expect(d.stdout.text.length).toBeGreaterThan(0);
      expect(d.stdout.text).not.toContain(SECRET);
      expect(d.stderr.text).not.toContain(SECRET);
    }
  });

  test("json carries the masked evidence from the normalizer", async () => {
    const d = deps(cwd);
    await runAudit(audit({ format: "json", scanner: ["semgrep"] }), d);
    const out = JSON.parse(d.stdout.text);
    expect(out.findings[0].evidence).toContain("gh***Oi");
  });
});
