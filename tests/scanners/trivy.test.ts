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
  TrivyError,
  type TrivyRuntime,
  normalizeTrivy,
  runTrivy,
  trivyArgs,
} from "../../src/scanners/trivy";
import { FAKE_GH_PAT_R2D9 } from "../helpers/fake-secrets";

const GH = FAKE_GH_PAT_R2D9;
const CACHE = join(process.env.LOCALAPPDATA ?? "", "trivy");
const hasDb = existsSync(join(CACHE, "db"));

let tree: string;
let work: string;

const rt = (over: Partial<TrivyRuntime> = {}): TrivyRuntime => ({
  bin: "trivy",
  cacheDir: CACHE,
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
  tree = mkdtempSync(join(tmpdir(), "hive-tv-tree-"));
  work = mkdtempSync(join(tmpdir(), "hive-tv-work-"));
});
afterEach(() => {
  rmSync(tree, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
});

describe("trivyArgs", () => {
  test("offline, no secrets, no updates", () => {
    const a = trivyArgs("/t", "/db", "/r.json");
    expect(a[a.indexOf("--scanners") + 1]).toBe("vuln,misconfig,license");
    for (const f of [
      "--skip-db-update",
      "--skip-java-db-update",
      "--skip-check-update",
      "--skip-vex-repo-update",
      "--offline-scan",
      "--disable-telemetry",
    ]) {
      expect(a).toContain(f);
    }
    expect(a.join(",")).not.toContain("secret");
  });
});

describe("normalizeTrivy", () => {
  test("without Results returns an empty list", () => {
    expect(normalizeTrivy({}, "/t")).toEqual([]);
  });

  test("copies only known fields and carries neither code nor description", () => {
    const f = normalizeTrivy(
      {
        Results: [
          {
            Target: "/t/Dockerfile",
            Misconfigurations: [
              {
                ID: "DS-0002",
                Title: "root",
                Severity: "HIGH",
                CauseMetadata: {
                  StartLine: 2,
                  EndLine: 2,
                  Code: { Lines: [GH] },
                },
              },
            ],
          },
        ],
      },
      "/t",
    );
    expect(f).toEqual([
      {
        scanner: "trivy",
        kind: "misconfig",
        id: "DS-0002",
        title: "root",
        severity: "high",
        file: "Dockerfile",
        startLine: 2,
        endLine: 2,
      },
    ]);
    expect(JSON.stringify(f)).not.toContain(GH);
  });

  test("refuses if Trivy returns secrets", () => {
    expect(() =>
      normalizeTrivy(
        { Results: [{ Target: "a", Secrets: [{ Match: "x" }] }] },
        "/t",
      ),
    ).toThrow(TrivyError);
  });

  test("an invalid report is refused", () => {
    expect(() => normalizeTrivy([], "/t")).toThrow(TrivyError);
  });
});

describe.skipIf(!hasDb)("runTrivy (real binary, local database)", () => {
  setDefaultTimeout(120000);
  test("vulnerability, misconfig, and the tree secret does not appear", async () => {
    writeFileSync(
      join(tree, "package-lock.json"),
      JSON.stringify({
        name: "x",
        lockfileVersion: 3,
        requires: true,
        packages: {
          "": {
            name: "x",
            version: "1.0.0",
            dependencies: { lodash: "4.17.15" },
          },
          "node_modules/lodash": { version: "4.17.15" },
        },
      }),
    );
    writeFileSync(join(tree, "Dockerfile"), "FROM ubuntu:latest\nUSER root\n");
    writeFileSync(join(tree, "s.txt"), `k = "${GH}"\n`);
    const found = await runTrivy(tree, rt());
    const vuln = found.find(
      (f) => f.kind === "vulnerability" && f.id === "CVE-2020-8203",
    );
    expect(vuln).toMatchObject({ pkg: "lodash", file: "package-lock.json" });
    expect(
      found.some((f) => f.kind === "misconfig" && f.file === "Dockerfile"),
    ).toBe(true);
    expect(JSON.stringify(found)).not.toContain(GH);
    expect(readdirSync(work)).toEqual([]);
  });

  test("without a local database it fails instead of trying to download", async () => {
    await expect(runTrivy(tree, rt({ cacheDir: work }))).rejects.toThrow(
      TrivyError,
    );
  });
});
