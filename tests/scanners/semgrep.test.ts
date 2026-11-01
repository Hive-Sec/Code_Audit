import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SEMGREP_VERSION,
  SemgrepError,
  type SemgrepRuntime,
  normalizeSemgrep,
  runSemgrep,
  semgrepArgs,
} from "../../src/scanners/semgrep";

const GH = "ghp_7zP1Wc8Lm2Qa9Tn5Rb4Xy6Uv0eF3Hs8Jk1Mn";
const SEMGREP_BIN = process.env.SEMGREP_BIN ?? "semgrep";
let tree: string;
let work: string;

const rt = (over: Partial<SemgrepRuntime> = {}): SemgrepRuntime => ({
  bin: SEMGREP_BIN,
  workDir: work,
  systemEnv: {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    SystemRoot: process.env.SystemRoot ?? "",
    TEMP: process.env.TEMP ?? "",
    TMP: process.env.TMP ?? "",
  },
  timeoutMs: 120_000,
  ...over,
});

beforeEach(() => {
  tree = mkdtempSync(join(tmpdir(), "hive-semgrep-tree-"));
  work = mkdtempSync(join(tmpdir(), "hive-semgrep-work-"));
});
afterEach(() => {
  rmSync(tree, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
});

type SemgrepJsonResult = {
  check_id: string;
  path: string;
  start: { line: number; column: number };
  end: { line: number; column: number };
  extra: {
    message: string;
    severity: string;
    lines: string;
    metadata: unknown;
  };
};

type SemgrepJsonOverrides = Partial<
  Omit<SemgrepJsonResult, "start" | "end" | "extra">
> & {
  start?: Partial<SemgrepJsonResult["start"]>;
  end?: Partial<SemgrepJsonResult["end"]>;
  extra?: Partial<SemgrepJsonResult["extra"]>;
};

const result = (over: SemgrepJsonOverrides = {}): SemgrepJsonResult => ({
  check_id: over.check_id ?? "hive.javascript.eval",
  path: over.path ?? "/t/src/a.ts",
  start: { line: 4, column: 3, ...over.start },
  end: { line: 4, column: 14, ...over.end },
  extra: {
    message: "Untrusted request data reaches eval.",
    severity: "ERROR",
    lines: `eval("${GH}")`,
    metadata: { cwe: ["CWE-95"] },
    ...over.extra,
  },
});

describe("semgrepArgs", () => {
  test("uses only the fixed local config and disables metrics/gitignore", () => {
    const args = semgrepArgs("/tree", "/work/rules.yml", "/work/report.json");
    expect(args).toEqual([
      "scan",
      "--config",
      "/work/rules.yml",
      "--json",
      "--output",
      "/work/report.json",
      "--metrics",
      "off",
      "--no-git-ignore",
      "--x-ignore-semgrepignore-files",
      "--jobs",
      "1",
      "/tree",
    ]);
    expect(args).not.toContain("--config=auto");
  });
});

describe("normalizeSemgrep", () => {
  test("normalizes findings, strips the root and carries CWE with masked evidence", () => {
    const findings = normalizeSemgrep(
      { results: [result()], errors: [] },
      "/t",
    );
    expect(findings).toEqual([
      {
        scanner: "semgrep",
        ruleId: "hive.javascript.eval",
        title: "Untrusted request data reaches eval.",
        severity: "high",
        file: "src/a.ts",
        startLine: 4,
        endLine: 4,
        evidence: `eval("${GH.slice(0, 2)}***${GH.slice(-2)}")`,
        cwe: "CWE-95",
      },
    ]);
    expect(JSON.stringify(findings)).not.toContain(GH);
  });

  test("maps every supported Semgrep severity and accepts metadata as a string", () => {
    const warning = result();
    warning.extra.severity = "WARNING";
    warning.extra.metadata = { cwe: "CWE-502: Deserialization" };
    const info = result({ check_id: "hive.info" });
    info.extra.severity = "INFO";
    info.extra.metadata = {};
    const findings = normalizeSemgrep(
      { results: [warning, info], errors: [] },
      "/t",
    );
    expect(findings.map((f) => [f.severity, f.cwe])).toEqual([
      ["medium", "CWE-502"],
      ["low", null],
    ]);
  });

  test("fails closed for partial reports, invalid fields, scan errors and escaped paths", () => {
    expect(() => normalizeSemgrep({}, "/t")).toThrow(SemgrepError);
    expect(() => normalizeSemgrep({ results: [], errors: [{}] }, "/t")).toThrow(
      "Semgrep reported scan errors",
    );
    expect(() =>
      normalizeSemgrep(
        { results: [result({ path: "../outside.ts" })], errors: [] },
        "/t",
      ),
    ).toThrow(SemgrepError);
    expect(() =>
      normalizeSemgrep(
        { results: [result({ start: { line: 0 } })], errors: [] },
        "/t",
      ),
    ).toThrow(SemgrepError);
  });
});

describe.skipIf(!Bun.which(SEMGREP_BIN))(
  `runSemgrep ${SEMGREP_VERSION}`,
  () => {
    test("runs HIVE's local rules on JavaScript/TypeScript and Python", async () => {
      mkdirSync(join(tree, "src"));
      writeFileSync(
        join(tree, "src/handler.ts"),
        "function handler(req) {\n  const value = req.query.name;\n  eval(value);\n}\n",
      );
      writeFileSync(
        join(tree, "src/handler.py"),
        "def handler(request):\n    value = request.args.get('name')\n    eval(value)\n    return pickle.loads(value)\n",
      );
      writeFileSync(join(tree, ".semgrepignore"), "*\n");
      const findings = await runSemgrep(tree, rt());
      expect(
        findings.some((f) => f.file === "src/handler.ts" && f.cwe === "CWE-95"),
      ).toBe(true);
      expect(
        findings.some((f) => f.file === "src/handler.py" && f.cwe === "CWE-95"),
      ).toBe(true);
      expect(
        findings.some(
          (f) => f.file === "src/handler.py" && f.cwe === "CWE-502",
        ),
      ).toBe(true);
      expect(findings.every((f) => f.scanner === "semgrep")).toBe(true);
      const { readdirSync } = await import("node:fs");
      expect(readdirSync(work)).toEqual([]);
    }, 120_000);
  },
);
