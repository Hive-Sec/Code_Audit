import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Kysely } from "kysely";
import type { Database } from "../../src/app/database/database";
import { assertSourceCommitSha } from "../../src/runner/fetch";
import {
  type RuntimeService,
  acceptsResult,
  parseDiscardReceipt,
} from "../../src/runtime/service";
import {
  buildJobPrompt,
  piEventToTranscript,
  readAgentStore,
} from "../../src/worker/analyze";
import { loadWorkerConfig } from "../../src/worker/config";
import { startWorker } from "../../src/worker/host";
import { completionToSse } from "../../src/worker/inference-server";
import { FAKE_GH_PAT_SEQ } from "../helpers/fake-secrets";

describe("worker config (KAN-95)", () => {
  test("defaults: enabled, 2s poll, concurrency 1, scanners-only without a key", () => {
    const cfg = loadWorkerConfig({}, "/projects");
    expect(cfg.enabled).toBe(true);
    expect(cfg.pollMs).toBe(2000);
    expect(cfg.concurrency).toBe(1);
    expect(cfg.workDir).toBe("/var/lib/hive/work");
    expect(cfg.ai).toBeNull();
  });

  test("HIVE_WORKER_ENABLED=false does not start the loop", () => {
    const cfg = loadWorkerConfig({ HIVE_WORKER_ENABLED: "false" }, "/p");
    expect(cfg.enabled).toBe(false);
    // nada é tocado: runtime e banco nem chegam a ser usados
    const loop = startWorker(cfg, {} as RuntimeService, {} as Kysely<Database>);
    expect(loop).toBeNull();
  });

  test("invalid values are rejected without echoing them", () => {
    expect(() =>
      loadWorkerConfig(
        { HIVE_WORKER_CONCURRENCY: "0", HIVE_WORKER_ENABLED: "yes" },
        "/p",
      ),
    ).toThrow(/HIVE_WORKER_ENABLED.*HIVE_WORKER_CONCURRENCY/);
    const key = "sk-should-not-appear";
    try {
      loadWorkerConfig({ HIVE_AI_API_KEY: key }, "/p");
      throw new Error("expected failure");
    } catch (e) {
      expect((e as Error).message).toMatch(/HIVE_AI_BASE_URL/);
      expect((e as Error).message).not.toContain(key);
    }
  });

  test("the AI key is read on every call, from the file when configured", () => {
    const dir = mkdtempSync(join(tmpdir(), "hive-key-"));
    try {
      const file = join(dir, "key");
      writeFileSync(file, "first\n");
      const cfg = loadWorkerConfig(
        {
          HIVE_AI_API_KEY__FILE: file,
          HIVE_AI_BASE_URL: "https://ai.example/v1",
          HIVE_AI_MODEL: "m-1",
        },
        "/p",
      );
      expect(cfg.ai?.apiKey()).toBe("first");
      writeFileSync(file, "second\n");
      expect(cfg.ai?.apiKey()).toBe("second");
      rmSync(file);
      // revogada na fonte: o proxy recusa na próxima chamada
      expect(cfg.ai?.apiKey()).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("local commit identity (KAN-95)", () => {
  test("snapshot:<sha256> is accepted only for local repositories", () => {
    const snap = `snapshot:${"a".repeat(64)}`;
    expect(assertSourceCommitSha(snap, "local")).toBe(snap);
    expect(assertSourceCommitSha("A".repeat(40), "local")).toBe("a".repeat(40));
    expect(() => assertSourceCommitSha(snap, "github")).toThrow();
    expect(() => assertSourceCommitSha("snapshot:xyz", "local")).toThrow();
    expect(() => assertSourceCommitSha("main", "local")).toThrow();
  });
});

describe("runtime result guards (KAN-95)", () => {
  test("only analyzing or scanning (scanners-only mode) accept a result", () => {
    expect(acceptsResult("analyzing")).toBe(true);
    expect(acceptsResult("scanning")).toBe(true);
    for (const s of ["claimed", "fetching", "queued", "completed"]) {
      expect(acceptsResult(s)).toBe(false);
    }
  });

  test("discard receipt must be well-formed and belong to the job", () => {
    const ok = {
      jobId: "j1",
      receiptSha256: "f".repeat(64),
      timestamp: "2026-01-01T00:00:00.000Z",
      purgedPaths: ["/var/lib/hive/work/j1"],
    };
    expect(parseDiscardReceipt(JSON.stringify(ok), "j1")).toEqual(ok);
    expect(parseDiscardReceipt(undefined, "j1")).toBeNull();
    expect(parseDiscardReceipt("", "j1")).toBeNull();
    expect(parseDiscardReceipt("not json", "j1")).toBeNull();
    expect(parseDiscardReceipt(JSON.stringify(ok), "j2")).toBeNull();
    expect(
      parseDiscardReceipt(JSON.stringify({ ...ok, receiptSha256: "x" }), "j1"),
    ).toBeNull();
  });
});

describe("analyze helpers (KAN-95)", () => {
  test("the job prompt only carries closed fields", () => {
    const p = buildJobPrompt({
      mode: "scan",
      stacks: ["python"],
      scannerCounts: { semgrep: 2 },
    });
    expect(p).toContain("Job mode: SCAN.");
    expect(p).toContain("python");
    expect(p).toContain("semgrep=2");
  });

  test("Pi events map to short transcript events", () => {
    expect(
      piEventToTranscript({
        type: "tool_execution_start",
        toolName: "read",
        args: { path: "src/a.ts" },
      }),
    ).toEqual({ kind: "tool_call", text: "read src/a.ts" });
    expect(
      piEventToTranscript({
        type: "tool_execution_end",
        toolName: "read",
        isError: true,
      }),
    ).toEqual({ kind: "tool_result", text: "read error" });
    expect(
      piEventToTranscript({
        type: "message_end",
        message: { role: "user", content: "x" },
      }),
    ).toBeNull();
    expect(piEventToTranscript({ type: "agent_start" })).toBeNull();
    expect(piEventToTranscript("garbage")).toBeNull();
  });

  test("agent store: findings are masked again, malformed lines are ignored", () => {
    const dir = mkdtempSync(join(tmpdir(), "hive-store-"));
    try {
      const path = join(dir, "s.jsonl");
      writeFileSync(
        path,
        [
          JSON.stringify({
            kind: "finding",
            rule_id: "r",
            title: "t",
            file: "a.ts",
            line_start: 3,
            line_end: 4,
            evidence: `x = "${FAKE_GH_PAT_SEQ}"`,
            impact: "i",
            fix_text: "",
            confidence: "certain",
          }),
          "{not json",
          JSON.stringify({ kind: "finding", file: "", line_start: 0 }),
          JSON.stringify({
            kind: "injection",
            path: "README.md",
            line: 1,
            injection_kind: "readme",
          }),
          JSON.stringify({ kind: "coverage", area: "x" }),
          JSON.stringify({ kind: "truncated" }),
        ].join("\n"),
      );
      const out = readAgentStore(path);
      expect(out.agent).toHaveLength(1);
      expect(out.agent[0].evidence).not.toContain(FAKE_GH_PAT_SEQ);
      // confiança fora da lista fechada vira low, nunca assertiva
      expect(out.agent[0].confidence).toBe("low");
      expect(out.injections).toEqual([
        { path: "README.md", line: 1, kind: "readme" },
      ]);
      expect(readAgentStore(join(dir, "missing"))).toEqual({
        agent: [],
        injections: [],
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a JSON completion becomes an SSE stream with tool calls and usage", () => {
    const sse = completionToSse({
      id: "c",
      choices: [
        {
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "call_1",
                type: "function",
                function: { name: "scan_results", arguments: "{}" },
              },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
      usage: { prompt_tokens: 1, completion_tokens: 2 },
    });
    const chunks = sse
      .split("\n\n")
      .filter((l) => l.startsWith("data: {"))
      .map((l) => JSON.parse(l.slice(6)));
    expect(chunks[0].choices[0].delta.tool_calls[0]).toEqual({
      index: 0,
      id: "call_1",
      type: "function",
      function: { name: "scan_results", arguments: "{}" },
    });
    expect(chunks[1].choices[0].finish_reason).toBe("tool_calls");
    expect(chunks[1].usage).toEqual({ prompt_tokens: 1, completion_tokens: 2 });
    expect(sse.endsWith("data: [DONE]\n\n")).toBe(true);
  });
});
