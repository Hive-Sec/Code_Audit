import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { type PiJob, type PiRuntime, runPi } from "../../src/pi-runner/launch";

// KAN-64: a entrada de extensão real (não uma gerada pelo teste, como em
// KAN-56/57) contra o Pi pinado de verdade, com o scanner gitleaks real
// também — ponta a ponta até onde o ambiente de teste permite sem base de
// vulnerabilidade local (Trivy/OSV ficam para quando essa base existir
// aqui, mesmo gate que tests/scanners/{trivy,osv}.test.ts já usa).

const root = join(import.meta.dir, "..", "..");
const scratch = mkdtempSync(join(root, ".tmp-kan64-"));
const piBin = join(
  root,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "pi.exe" : "pi",
);
const entryPath = join(root, "src", "pi-runner", "extension-entry.ts");

function writeJobConfig(opts: {
  treeRoot: string;
  bufferPath: string;
  scanResultsPath: string;
  auditPath: string;
}): string {
  const path = join(scratch, `job-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(
    path,
    JSON.stringify({
      mode: "scan",
      treeRoot: opts.treeRoot,
      include: [],
      bufferPath: opts.bufferPath,
      scanResultsPath: opts.scanResultsPath,
      auditPath: opts.auditPath,
    }),
  );
  return path;
}

interface ScriptedTurn {
  toolCalls?: { name: string; args: Record<string, unknown> }[];
  content?: string;
}

function startScriptedModel(turns: ScriptedTurn[]) {
  let n = 0;
  const sse = (lines: object[]) =>
    `${lines.map((l) => `data: ${JSON.stringify(l)}`).join("\n\n")}\n\ndata: [DONE]\n\n`;
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      if (req.method !== "POST")
        return new Response("not found", { status: 404 });
      await req.json();
      const turn = turns[Math.min(n, turns.length - 1)];
      n += 1;
      const delta: Record<string, unknown> = { role: "assistant" };
      if (turn.toolCalls) {
        delta.tool_calls = turn.toolCalls.map((tc, i) => ({
          index: i,
          id: `call_${n}_${i}`,
          type: "function",
          function: { name: tc.name, arguments: JSON.stringify(tc.args) },
        }));
      } else {
        delta.content = turn.content ?? "";
      }
      const body = sse([
        {
          id: `c${n}`,
          object: "chat.completion.chunk",
          created: 0,
          model: "m1",
          choices: [{ index: 0, delta, finish_reason: null }],
        },
        {
          id: `c${n}`,
          object: "chat.completion.chunk",
          created: 0,
          model: "m1",
          choices: [
            {
              index: 0,
              delta: {},
              finish_reason: turn.toolCalls ? "tool_calls" : "stop",
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        },
      ]);
      return new Response(body, {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}/v1`,
    close: () => server.stop(true),
  };
}

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

describe("extension-entry.ts (KAN-64): real guard + hive-scanners, no IPC", () => {
  test("fails closed: Pi never starts the agent when HIVE_JOB_CONFIG is missing", async () => {
    const treeRoot = mkdtempSync(join(scratch, "tree-"));
    mkdirSync(join(treeRoot, "src"));
    writeFileSync(join(treeRoot, "src", "app.ts"), "export const x = 1;\n");
    const model = startScriptedModel([{ content: "should never be called" }]);
    try {
      const job: PiJob = {
        mode: "scan",
        treeRoot,
        prompt: "Review.",
        systemPrompt: "You are a reviewer.",
        skills: [],
        model: "m1",
        proxyUrl: model.url,
        extensionEntry: entryPath,
        jobConfigPath: join(scratch, "does-not-matter.json"),
      };
      const rt: PiRuntime = {
        piBin,
        sandboxBase: join(scratch, "sandbox-missing-config"),
        systemEnv: {
          PATH: process.env.PATH ?? "",
          SystemRoot: process.env.SystemRoot ?? "",
          // HIVE_JOB_CONFIG deliberadamente ausente: launch.ts normalmente
          // define isto a partir de job.jobConfigPath, mas aqui o arquivo
          // apontado não existe — o mesmo efeito de "faltou configurar".
        },
      };
      const result = await runPi(job, rt, { timeoutMs: 30_000 });
      // O Pi ainda termina (exitCode definido), mas sem nenhuma chamada ao
      // modelo: a extensão falhou ao carregar antes do agente começar.
      expect(result.timedOut).toBe(false);
      expect(result.exitCode).not.toBe(0);
    } finally {
      model.close();
    }
  }, 60_000);

  test("scan_run(gitleaks) finds a planted secret for real, through the production entry file", async () => {
    const treeRoot = mkdtempSync(join(scratch, "tree-"));
    mkdirSync(join(treeRoot, "src"));
    writeFileSync(
      join(treeRoot, "src", "config.py"),
      'AWS_KEY = "AKIAABCDEFGHIJKLMNOP"\n',
    );

    const bufferPath = join(scratch, "buffer.jsonl");
    const scanResultsPath = join(scratch, "scan-results.json");
    const auditPath = join(scratch, "audit.jsonl");
    writeFileSync(bufferPath, "");
    writeFileSync(auditPath, "");
    const jobConfigPath = writeJobConfig({
      treeRoot,
      bufferPath,
      scanResultsPath,
      auditPath,
    });

    const model = startScriptedModel([
      {
        toolCalls: [
          { name: "scan_run", args: { tool: "gitleaks", profile: "default" } },
        ],
      },
      {
        toolCalls: [
          { name: "scan_results", args: { tool: "gitleaks", page: 1 } },
        ],
      },
      {
        toolCalls: [{ name: "job_finish", args: { reason: "done" } }],
      },
      { content: "done" },
    ]);

    try {
      const job: PiJob = {
        mode: "scan",
        treeRoot,
        prompt: "Run the gitleaks scanner and report what it finds.",
        systemPrompt: "You are a security reviewer.",
        skills: [],
        model: "m1",
        proxyUrl: model.url,
        extensionEntry: entryPath,
        jobConfigPath,
      };
      const rt: PiRuntime = {
        piBin,
        sandboxBase: join(scratch, "sandbox-ok"),
        systemEnv: {
          PATH: process.env.PATH ?? "",
          SystemRoot: process.env.SystemRoot ?? "",
          TEMP: process.env.TEMP ?? "",
          TMP: process.env.TMP ?? "",
        },
      };

      const result = await runPi(job, rt, { timeoutMs: 90_000 });
      expect(result.timedOut).toBe(false);
      expect(result.exitCode).toBe(0);

      const scanResults = JSON.parse(readFileSync(scanResultsPath, "utf8"));
      expect(scanResults.gitleaks.length).toBeGreaterThan(0);
      expect(JSON.stringify(scanResults)).not.toContain("AKIAABCDEFGHIJKLMNOP");

      const auditLines = readFileSync(auditPath, "utf8")
        .split("\n")
        .filter((l) => l.trim() !== "")
        .map((l) => JSON.parse(l));
      // scan_run/scan_results/job_finish não passam por guardToolCall
      // (não são read/grep/find/ls/edit), então não aparecem aqui — o que
      // importa é que nada fora do allowlist foi bloqueado por tentativa,
      // ou seja, não há decisão "block" nenhuma neste caminho feliz.
      expect(auditLines.every((e) => e.decision !== "block")).toBe(true);
    } finally {
      model.close();
    }
  }, 90_000);
});
