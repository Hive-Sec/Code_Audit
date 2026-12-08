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
  SEMGREP_EXCLUDES,
  SEMGREP_VERSION,
  SemgrepError,
  type SemgrepRuntime,
  normalizeSemgrep,
  runSemgrep,
  semgrepArgs,
} from "../../src/scanners/semgrep";
import { FAKE_GH_PAT_7ZP1 } from "../helpers/fake-secrets";

const GH = FAKE_GH_PAT_7ZP1;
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
    expect(args[0]).toBe("scan");
    expect(args[args.indexOf("--config") + 1]).toBe("/work/rules.yml");
    expect(args[args.indexOf("--output") + 1]).toBe("/work/report.json");
    expect(args[args.indexOf("--metrics") + 1]).toBe("off");
    expect(args).toContain("--no-git-ignore");
    expect(args).toContain("--x-ignore-semgrepignore-files");
    expect(args[args.indexOf("--jobs") + 1]).toBe("1");
    expect(args[args.length - 1]).toBe("/tree");
    expect(args).not.toContain("--config=auto");
  });

  test("excludes vendored and generated directories by default", () => {
    const args = semgrepArgs("/tree", "/work/rules.yml", "/work/report.json");
    for (const dir of SEMGREP_EXCLUDES) {
      const i = args.indexOf(dir);
      expect(i).toBeGreaterThan(-1);
      expect(args[i - 1]).toBe("--exclude");
    }
    // a raiz vem depois das exclusões
    expect(args.indexOf("/tree")).toBeGreaterThan(
      args.indexOf(SEMGREP_EXCLUDES[0] as string),
    );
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

  test("ignores PartialParsing warnings but keeps hard errors fatal", () => {
    // aviso do parser (arquivo ainda varrido): não derruba o scan
    const partial = normalizeSemgrep(
      {
        results: [result()],
        errors: [{ type: ["PartialParsing", []], level: "warn" }],
      },
      "/t",
    );
    expect(partial).toHaveLength(1);
    // erro duro continua derrubando
    expect(() =>
      normalizeSemgrep(
        { results: [], errors: [{ type: "Syntax error", level: "error" }] },
        "/t",
      ),
    ).toThrow("Semgrep reported scan errors");
  });
});

describe("HIVE Semgrep rule references", () => {
  test("keeps ASVS and Cheat Sheet provenance beside the source-to-sink rules", () => {
    const rules = readFileSync("src/scanners/semgrep-rules.yml", "utf8");
    expect(rules).toContain('asvs: ["5.0.0 V1 - Encoding & Sanitization"]');
    expect(rules).toContain(
      'cheat_sheets: ["SQL Injection Prevention Cheat Sheet"]',
    );
    expect(rules).toContain(
      'cheat_sheets: ["DOM-based XSS Prevention Cheat Sheet"]',
    );
    expect(rules).toContain(
      'cheat_sheets: ["Server Side Request Forgery Prevention Cheat Sheet"]',
    );
  });
});

describe.skipIf(!Bun.which(SEMGREP_BIN))(
  `runSemgrep ${SEMGREP_VERSION}`,
  () => {
    test("runs HIVE-owned rules across Semgrep CE languages", async () => {
      mkdirSync(join(tree, "src"));
      const fixtures: Record<string, string> = {
        "src/handler.ts":
          'function handler(req) { const value = req.query.name; eval(value); child_process.exec(value); fetch(req.query.url); User.findById(req.params.id); User.create(req.body); query.limit(req.query.limit); app.get("/admin", handler); db.query("SELECT * FROM users WHERE id = " + req.query.id); element.innerHTML = req.query.html; jwt.decode(token); crypto.createHash("md5"); process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; console.log(req.headers.authorization); }\nasync function consume(response) { const body = await response.text(); eval(body); }\n',
        "src/page.jsx":
          "function Page(req) { eval(req.params.value); return <div />; }\n",
        "src/handler.py":
          'def handler(request):\n    value = request.args.get("name")\n    eval(value)\n    pickle.loads(value)\n    requests.get(request.args.get("url"))\n    requests.get("https://example.test", verify=False)\n    hashlib.md5(value)\n    cursor.execute("SELECT * FROM users WHERE name = " + value)\n    logger.info("login", password=value)\n    jwt.decode(token, options={"verify_signature": False})\n',
        "src/App.java":
          "class App { void run(String command) { Runtime.getRuntime().exec(command); } }\n",
        "src/App.kt":
          "class App { fun run(command: String) { Runtime.getRuntime().exec(command) } }\n",
        "src/App.scala":
          "object App { def run(command: String) = Runtime.getRuntime().exec(command) }\n",
        "src/App.cs":
          "class App { void Run(string command) { System.Diagnostics.Process.Start(command); } }\n",
        "src/main.go":
          'package main\nimport ("net/http"; "os/exec")\nfunc run(r *http.Request) { cmd := r.URL.Query().Get("cmd"); exec.Command(cmd).Run() }\n',
        "src/app.php": "<?php eval($code); unserialize($data); system($cmd);\n",
        "src/app.rb": "eval(code); Marshal.load(data)\n",
        "src/main.rs":
          "fn run(cmd: &str) { std::process::Command::new(cmd); }\n",
        "src/App.swift":
          "import Foundation\nfunc run(_ process: Process) throws { try process.run() }\n",
        "src/main.dart":
          "import 'dart:io';\nvoid run(String cmd, List<String> args) { Process.run(cmd, args); }\n",
        "src/main.c":
          "#include <stdlib.h>\nvoid run(char *cmd) { system(cmd); gets(cmd); }\n",
        "src/main.cpp":
          '#include <cstdio>\n#include <cstdlib>\nvoid run(char *cmd) { std::system(cmd); std::popen(cmd, "r"); }\n',
        "src/main.tf":
          'resource "aws_security_group_rule" "open" { ingress { cidr_blocks = ["0.0.0.0/0"] } }\n',
        "src/config.json": '{ "privileged": true }\n',
        "src/safe-query.ts":
          'function safe(req) { db.query("SELECT * FROM users WHERE id = ?", [req.query.id]); }\n',
        "src/safe-render.ts":
          "function safe(req) { element.textContent = req.query.value; }\n",
        "src/legacy.sh": 'eval "$INPUT"\n',
        "src/legacy.unknown": "eval(input)\n",
        "src/legacy.exec.mjs": "const m = /x/.exec(str);\n",
      };
      for (const [path, source] of Object.entries(fixtures)) {
        writeFileSync(join(tree, path), source);
      }
      writeFileSync(join(tree, ".semgrepignore"), "*\n");
      const findings = await runSemgrep(tree, rt());
      const coverage: [string, string][] = [
        ["src/handler.ts", "hive.web.a05-2025.javascript.eval"],
        ["src/page.jsx", "hive.web.a05-2025.javascript.eval"],
        ["src/handler.py", "hive.web.a05-2025.python.eval"],
        ["src/App.java", "hive.web.a05-2025.jvm.command-execution"],
        ["src/App.kt", "hive.web.a05-2025.jvm.command-execution"],
        ["src/App.scala", "hive.web.a05-2025.jvm.command-execution"],
        ["src/App.cs", "hive.web.a05-2025.csharp.process-start"],
        ["src/main.go", "hive.web.a05-2025.go.command-execution"],
        ["src/app.php", "hive.web.a08-2025.php.unserialize"],
        ["src/app.rb", "hive.web.a08-2025.ruby.marshal-load"],
        ["src/main.rs", "hive.web.a05-2025.rust.command-execution"],
        ["src/App.swift", "hive.web.a05-2025.swift.process-execution"],
        ["src/main.dart", "hive.web.a05-2025.dart.process-execution"],
        ["src/main.c", "hive.web.a05-2025.c.command-execution"],
        ["src/main.cpp", "hive.web.a05-2025.cpp.command-execution"],
        ["src/main.tf", "hive.web.a02-2025.terraform.public-ingress"],
        ["src/config.json", "hive.web.a02-2025.json.privileged-container"],
        ["src/legacy.sh", "hive.web.a05-2025.bash.shell-eval"],
        ["src/legacy.unknown", "hive.web.a05-2025.generic.dynamic-evaluation"],
      ];
      for (const [file, ruleId] of coverage) {
        expect(
          findings
            .filter((finding) => finding.file === file)
            .map((finding) => finding.ruleId),
        ).toContain(ruleId);
      }
      // regressão: .exec() de RegExp não é execução dinâmica
      expect(
        findings
          .filter((finding) => finding.file === "src/legacy.exec.mjs")
          .map((finding) => finding.ruleId),
      ).not.toContain("hive.web.a05-2025.generic.dynamic-evaluation");
      for (const ruleId of [
        "hive.web.a05-2025.asvs-v1.javascript.sql-injection",
        "hive.web.a05-2025.asvs-v1-v3.javascript.dom-xss",
        "hive.api.api1-2023.javascript.object-lookup",
        "hive.api.api2-2023.javascript.unverified-jwt",
        "hive.api.api3-2023.javascript.mass-assignment",
        "hive.api.api4-2023.javascript.unbounded-limit",
        "hive.api.api5-2023.javascript.admin-route",
        "hive.api.api7-2023.javascript.ssrf",
        "hive.api.api10-2023.javascript.external-data-eval",
        "hive.web.a04-2025.javascript.weak-hash",
        "hive.web.a02-2025.javascript.tls-verification-disabled",
        "hive.web.a09-2025.javascript.log-credential",
        "hive.api.api7-2023.python.ssrf",
        "hive.api.api2-2023.python.unverified-jwt",
        "hive.web.a04-2025.python.weak-hash",
        "hive.web.a02-2025.python.tls-verification-disabled",
        "hive.web.a05-2025.python.sql-injection",
        "hive.web.a09-2025.python.log-credential",
      ]) {
        expect(findings.map((finding) => finding.ruleId)).toContain(ruleId);
      }
      expect(
        findings.some(
          (finding) =>
            finding.file === "src/safe-query.ts" &&
            finding.ruleId ===
              "hive.web.a05-2025.asvs-v1.javascript.sql-injection",
        ),
      ).toBe(false);
      expect(
        findings.some(
          (finding) =>
            finding.file === "src/safe-render.ts" &&
            finding.ruleId ===
              "hive.web.a05-2025.asvs-v1-v3.javascript.dom-xss",
        ),
      ).toBe(false);
      expect(findings.every((finding) => finding.scanner === "semgrep")).toBe(
        true,
      );
      const { readdirSync } = await import("node:fs");
      expect(readdirSync(work)).toEqual([]);
    }, 120_000);
  },
);
