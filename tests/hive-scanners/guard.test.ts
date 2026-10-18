import { beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolRefusal } from "../../src/hive-scanners/errors";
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

const blocked = (fn: () => void, code?: string) => {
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

  test("aceita as ferramentas de leitura e as da extensão", () => {
    guardToolCall(cfg(), "read", { path: "src/a.ts" });
    guardToolCall(cfg(), "ls", {});
    guardToolCall(cfg(), "find", { pattern: "*.ts" });
    guardToolCall(cfg(), "grep", { pattern: "x" });
    for (const t of [
      "scan_run",
      "scan_results",
      "finding_record",
      "injection_record",
      "job_progress",
      "job_finish",
    ]) {
      guardToolCall(cfg(), t, {});
    }
  });
});

describe("escopo do read", () => {
  test("recusa absoluto, .., fora do gate 1 e credencial", () => {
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

  test("recusa o buffer de findings, que fica fora da árvore", () => {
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

  test("recusa symlink para fora da árvore", () => {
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

  test("reescreve o caminho validado como absoluto real", () => {
    const input: Record<string, unknown> = { path: "src/a.ts" };
    guardToolCall(cfg(), "read", input);
    expect(String(input.path)).toContain("a.ts");
    expect(String(input.path)).not.toBe("src/a.ts");
  });

  test("ls, find e grep sem path passam a apontar para a raiz", () => {
    for (const tool of ["ls", "find", "grep"]) {
      const input: Record<string, unknown> = { pattern: "x" };
      guardToolCall(cfg(), tool, input);
      expect(typeof input.path).toBe("string");
    }
  });

  test("recusa glob que sai da árvore", () => {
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
  test("recusado no modo varredura", () => {
    blocked(
      () =>
        guardToolCall(cfg({ editTarget: editCopy }), "edit", {
          path: editCopy,
        }),
      "out_of_scope",
    );
  });

  test("no modo correção só aceita a cópia do arquivo do finding", () => {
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

  test("modo correção sem alvo recusa", () => {
    blocked(
      () => guardToolCall(cfg({ mode: "fix" }), "edit", { path: editCopy }),
      "out_of_scope",
    );
  });

  test("write continua inexistente no modo correção", () => {
    blocked(
      () =>
        guardToolCall(cfg({ mode: "fix", editTarget: editCopy }), "write", {
          path: editCopy,
        }),
      "out_of_scope",
    );
  });
});

describe("redação de saída", () => {
  test("remove linhas de arquivo de credencial e avisa", () => {
    const out = redactCredentialLines(
      ".env:1: SECRET=1\nsrc/a.ts:3: ok\nconfig/.env.local:2: K=2\nkeys/id_rsa:1: x",
    );
    expect(out).toContain("src/a.ts:3: ok");
    expect(out).not.toContain("SECRET");
    expect(out).not.toContain("K=2");
    expect(out).toContain("3 linha(s) omitida(s)");
  });

  test("não altera saída sem credencial", () => {
    expect(redactCredentialLines("src/a.ts:1: x")).toBe("src/a.ts:1: x");
  });
});
