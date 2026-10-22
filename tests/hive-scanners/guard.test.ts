import { beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type RefusalCode, ToolRefusal } from "../../src/hive-scanners/errors";
import {
  type GuardConfig,
  guardToolCall,
  redactCredentialLines,
} from "../../src/hive-scanners/guard";

let root: string;
let outside: string;
let editCopy: string;

const cfg = (over: Partial<GuardConfig> = {}): GuardConfig => ({
  mode: "scan",
  scope: { root, include: [] },
  audit: () => {},
  ...over,
});

const blocked = (fn: () => void, code?: RefusalCode) => {
  let err: unknown;
  try {
    fn();
  } catch (e) {
    err = e;
  }
  expect(err).toBeInstanceOf(ToolRefusal);
  if (code) expect((err as ToolRefusal).code).toBe(code);
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hive-tree-"));
  outside = mkdtempSync(join(tmpdir(), "hive-out-"));
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "src/a.ts"), "x\n");
  writeFileSync(join(root, "docs/b.md"), "y\n");
  writeFileSync(join(root, ".env"), "SECRET=1\n");
  writeFileSync(join(outside, "buffer.jsonl"), "{}\n");
  editCopy = join(outside, "a.copy.ts");
  writeFileSync(editCopy, "x\n");
});

describe("allowlist", () => {
  test.each(["bash", "write", "powershell", "codemode", "fetch", "unknown"])(
    "recusa %s",
    (tool) => {
      blocked(() => guardToolCall(cfg(), tool, {}), "out_of_scope");
    },
  );

  test("accepts the read tools and the extension tools", () => {
    guardToolCall(cfg(), "read", { path: "src/a.ts" });
    guardToolCall(cfg(), "ls", {});
    guardToolCall(cfg(), "find", { pattern: "*.ts" });
    guardToolCall(cfg(), "grep", { pattern: "x" });
    for (const t of [
      "scan_run",
      "scan_results",
      "finding_record",
      "coverage_record",
      "injection_record",
      "job_progress",
      "job_finish",
    ]) {
      guardToolCall(cfg(), t, {});
    }
  });
});

describe("read scope", () => {
  test("refuses absolute, .., outside gate 1 and credential files", () => {
    blocked(
      () => guardToolCall(cfg(), "read", { path: "/etc/passwd" }),
      "out_of_scope",
    );
    blocked(
      () => guardToolCall(cfg(), "read", { path: "../x" }),
      "out_of_scope",
    );
    blocked(
      () =>
        guardToolCall(cfg({ scope: { root, include: ["docs"] } }), "read", {
          path: "src/a.ts",
        }),
      "out_of_scope",
    );
    blocked(
      () => guardToolCall(cfg(), "read", { path: ".env" }),
      "credential_file",
    );
  });

  test("refuses the findings buffer, which lives outside the tree", () => {
    blocked(
      () =>
        guardToolCall(cfg(), "read", { path: join(outside, "buffer.jsonl") }),
      "out_of_scope",
    );
    blocked(
      () => guardToolCall(cfg(), "ls", { path: outside }),
      "out_of_scope",
    );
    blocked(
      () => guardToolCall(cfg(), "grep", { pattern: "x", path: outside }),
      "out_of_scope",
    );
  });

  test("refuses a symlink pointing outside the tree", () => {
    try {
      symlinkSync(join(outside, "buffer.jsonl"), join(root, "src/link"));
    } catch {
      return; // Windows sem privilégio de symlink; o CI Linux exercita
    }
    blocked(
      () => guardToolCall(cfg(), "read", { path: "src/link" }),
      "out_of_scope",
    );
  });

  test("rewrites the validated path as a real absolute path", () => {
    const input: Record<string, unknown> = { path: "src/a.ts" };
    guardToolCall(cfg(), "read", input);
    expect(String(input.path)).toContain("a.ts");
    expect(String(input.path)).not.toBe("src/a.ts");
  });

  test("ls, find and grep without a path point to the root", () => {
    for (const tool of ["ls", "find", "grep"]) {
      const input: Record<string, unknown> = { pattern: "x" };
      guardToolCall(cfg(), tool, input);
      expect(typeof input.path).toBe("string");
    }
  });

  test("refuses a glob that escapes the tree", () => {
    blocked(
      () => guardToolCall(cfg(), "find", { pattern: "../**" }),
      "out_of_scope",
    );
    blocked(
      () => guardToolCall(cfg(), "grep", { pattern: "x", glob: "/etc/*" }),
      "out_of_scope",
    );
  });
});

describe("edit", () => {
  test("refused in scan mode", () => {
    blocked(
      () =>
        guardToolCall(cfg({ editTarget: editCopy }), "edit", {
          path: editCopy,
        }),
      "out_of_scope",
    );
  });

  test("in fix mode only accepts the copy of the finding file", () => {
    const fix = cfg({ mode: "fix", editTarget: editCopy });
    guardToolCall(fix, "edit", { path: editCopy });
    blocked(
      () => guardToolCall(fix, "edit", { path: join(root, "src/a.ts") }),
      "out_of_scope",
    );
    blocked(
      () => guardToolCall(fix, "edit", { path: "/etc/passwd" }),
      "out_of_scope",
    );
  });

  test("fix mode without a target refuses", () => {
    blocked(
      () => guardToolCall(cfg({ mode: "fix" }), "edit", { path: editCopy }),
      "out_of_scope",
    );
  });

  test("write still does not exist in fix mode", () => {
    blocked(
      () =>
        guardToolCall(cfg({ mode: "fix", editTarget: editCopy }), "write", {
          path: editCopy,
        }),
      "out_of_scope",
    );
  });
});

describe("output redaction", () => {
  test("removes credential-file lines and warns", () => {
    const out = redactCredentialLines(
      ".env:1: SECRET=1\nsrc/a.ts:3: ok\nconfig/.env.local:2: K=2\nkeys/id_rsa:1: x",
    );
    expect(out).toContain("src/a.ts:3: ok");
    expect(out).not.toContain("SECRET");
    expect(out).not.toContain("K=2");
    expect(out).toContain("3 line(s) omitted");
  });

  test("leaves output without credentials untouched", () => {
    expect(redactCredentialLines("src/a.ts:1: x")).toBe("src/a.ts:1: x");
  });
});
