import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigError, loadConfig, parseConfig } from "../../src/cli/config";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hive-config-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("parseConfig (§8)", () => {
  test("reads every documented key", () => {
    const cfg = parseConfig(
      `[scanners]
gitleaks = "/usr/local/bin/gitleaks"
semgrep  = "/usr/local/bin/semgrep"
[trivy]
cache_dir = "/var/lib/hive/trivy-db"
[osv]
cache_home = "/var/lib/hive/osv-cache"
[output]
format = "pretty"
fail_on = "high"
`,
      "t",
    );
    expect(cfg).toEqual({
      scanners: {
        gitleaks: "/usr/local/bin/gitleaks",
        semgrep: "/usr/local/bin/semgrep",
      },
      trivy: { cacheDir: "/var/lib/hive/trivy-db" },
      osv: { cacheHome: "/var/lib/hive/osv-cache" },
      output: { format: "pretty", failOn: "high" },
    });
  });

  test("rejects unknown tables/keys, wrong types and invalid enums", () => {
    for (const bad of [
      '[secrets]\ntoken = "x"',
      '[scanners]\nnuclei = "/bin/nuclei"',
      "[scanners]\ngitleaks = 1",
      '[scanners]\ngitleaks = ""',
      '[output]\nfail_on = "severe"',
      '[output]\nformat = "xml"',
      'scanners = "x"',
      "not toml [",
    ]) {
      expect(() => parseConfig(bad, "t")).toThrow(ConfigError);
    }
  });
});

describe("loadConfig", () => {
  test("explicit file must exist", () => {
    expect(() => loadConfig("missing.toml", {}, dir)).toThrow(
      "cannot read config file",
    );
  });

  test("project hive.toml overrides user config key by key", () => {
    mkdirSync(join(dir, "cfg", "hive"), { recursive: true });
    writeFileSync(
      join(dir, "cfg", "hive", "config.toml"),
      '[scanners]\ngitleaks = "/user/gl"\nsemgrep = "/user/sg"\n[output]\nfail_on = "low"\n',
    );
    writeFileSync(
      join(dir, "hive.toml"),
      '[scanners]\ngitleaks = "/proj/gl"\n',
    );
    const { config, sources } = loadConfig(
      undefined,
      { XDG_CONFIG_HOME: join(dir, "cfg") },
      dir,
    );
    expect(config.scanners).toEqual({
      gitleaks: "/proj/gl",
      semgrep: "/user/sg",
    });
    expect(config.output.failOn).toBe("low");
    expect(sources).toHaveLength(2);
  });

  test("no files: empty config", () => {
    const { config, sources } = loadConfig(
      undefined,
      { XDG_CONFIG_HOME: join(dir, "none") },
      dir,
    );
    expect(sources).toEqual([]);
    expect(config.scanners).toEqual({});
  });
});
