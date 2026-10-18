import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  OsvError,
  type OsvRuntime,
  normalizeOsv,
  osvArgs,
  runOsv,
} from "../../src/scanners/osv";

const WINGET = join(
  process.env.LOCALAPPDATA ?? "",
  "Microsoft/WinGet/Packages/Google.OSVScanner_Microsoft.Winget.Source_8wekyb3d8bbwe/osv-scanner.exe",
);
const BIN = existsSync(WINGET) ? WINGET : "osv-scanner";
const CACHE = process.env.LOCALAPPDATA ?? "";
const hasDb = existsSync(join(CACHE, "osv-scalibr", "npm", "all.zip"));

let tree: string;
let work: string;

const rt = (over: Partial<OsvRuntime> = {}): OsvRuntime => ({
  bin: BIN,
  cacheHome: CACHE,
  workDir: work,
  systemEnv: {
    PATH: process.env.PATH ?? "",
    SystemRoot: process.env.SystemRoot ?? "",
    TEMP: process.env.TEMP ?? "",
    TMP: process.env.TMP ?? "",
  },
  timeoutMs: 120000,
  ...over,
});

beforeEach(() => {
  tree = mkdtempSync(join(tmpdir(), "hive-osv-tree-"));
  work = mkdtempSync(join(tmpdir(), "hive-osv-work-"));
});
afterEach(() => {
  rmSync(tree, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
});

describe("osvArgs", () => {
  test("offline, local database only, no download", () => {
    const a = osvArgs("/t", "/r.json");
    expect(a).toContain("--offline");
    expect(a).toContain("--offline-vulnerabilities");
    expect(a).not.toContain("--download-offline-databases");
  });
});

describe("normalizeOsv", () => {
  const report = {
    results: [
      {
        source: { path: "/t/package-lock.json", type: "lockfile" },
        packages: [
          {
            package: { name: "lodash", version: "4.17.15", ecosystem: "npm" },
            groups: [{ ids: ["GHSA-1"], max_severity: "7.4" }],
            vulnerabilities: [
              {
                id: "GHSA-1",
                aliases: ["CVE-2020-8203"],
                summary: "proto",
                database_specific: { severity: "HIGH" },
                affected: [
                  {
                    package: { name: "lodash" },
                    ranges: [
                      { events: [{ introduced: "0" }, { fixed: "4.17.19" }] },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  test("normalizes id, aliases, severity, fixed version and path", () => {
    expect(normalizeOsv(report, "/t")).toEqual([
      {
        scanner: "osv",
        kind: "vulnerability",
        id: "GHSA-1",
        aliases: ["CVE-2020-8203"],
        title: "proto",
        severity: "high",
        cvss: 7.4,
        ecosystem: "npm",
        pkg: "lodash",
        installedVersion: "4.17.15",
        fixedVersion: "4.17.19",
        file: "package-lock.json",
      },
    ]);
  });

  test("no results returns an empty list; an invalid report is refused", () => {
    expect(normalizeOsv({ results: [] }, "/t")).toEqual([]);
    expect(() => normalizeOsv([], "/t")).toThrow(OsvError);
  });
});

describe.skipIf(!hasDb)("runOsv (real binary, local database)", () => {
  setDefaultTimeout(120000);
  const lock = JSON.stringify({
    name: "x",
    lockfileVersion: 3,
    requires: true,
    packages: {
      "": { name: "x", version: "1.0.0", dependencies: { lodash: "4.17.15" } },
      "node_modules/lodash": {
        version: "4.17.15",
        resolved: "https://registry.npmjs.org/lodash/-/lodash-4.17.15.tgz",
        integrity:
          "sha512-8xOcRHvCjnocdS5cpwXQXVzmmh5e5+saE2QGoeQmbKmRS6J3VQppPOIt0MnmV9fPhl6oQ3A+ruUUz8hLcQtTuA==",
      },
    },
  });

  test("finds lockfile vulnerabilities and cleans the work directory", async () => {
    writeFileSync(join(tree, "package-lock.json"), lock);
    const found = await runOsv(tree, rt());
    expect(found.length).toBeGreaterThan(0);
    expect(
      found.every((f) => f.pkg === "lodash" && f.file === "package-lock.json"),
    ).toBe(true);
    expect(found.some((f) => f.aliases.includes("CVE-2020-8203"))).toBe(true);
    expect(readdirSync(work)).toEqual([]);
  });

  test("a tree without packages returns an empty list", async () => {
    writeFileSync(join(tree, "a.txt"), "nada\n");
    expect(await runOsv(tree, rt())).toEqual([]);
  });

  test("without a local database it fails instead of downloading", async () => {
    writeFileSync(join(tree, "package-lock.json"), lock);
    await expect(runOsv(tree, rt({ cacheHome: work }))).rejects.toThrow(
      OsvError,
    );
  });
});
