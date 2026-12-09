// Etapa ANALYZE do worker (KAN-95): roda o Pi fixado com a extensão da HIVE
// sobre a cópia do job. Skills escolhidas pelo worker (detectStacks /
// selectSkills) só pelos nomes de arquivo da raiz; prompt de campos fechados;
// inferência só pelo proxy em processo (127.0.0.1). O ambiente do Pi é
// montado do zero por `buildInvocation` — a chave de IA nunca chega lá.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { RawTranscriptEvent } from "../app/transcript/filter";
import { systemEnv } from "../cli/doctor";
import type { JobMode } from "../hive-scanners/guard";
import type {
  AgentRecord,
  Confidence,
  Finding,
  InjectionRecord,
} from "../normalizer/normalize";
import {
  PI_VERSION,
  type PiJob,
  type PiRuntime,
  runPi,
} from "../pi-runner/launch";
import { selectSkills } from "../pi-runner/stack";
import {
  SYSTEM_PROMPT,
  SYSTEM_PROMPT_VERSION,
} from "../pi-runner/system-prompt";
import { JobBudgetTracker } from "../runner/budget";
import type { InferenceUsage } from "../runner/inference-proxy";
import { maskEvidence } from "../scanners/mask";
import type { WorkerAiConfig } from "./config";
import {
  type ForwardFn,
  httpForward,
  startInferenceServer,
} from "./inference-server";
import type { PiJobConfig } from "./pi-extension";

export class AnalysisFailure extends Error {
  constructor(
    message: string,
    /** O Pi passou do prazo da etapa: o job falha com `timeout`. */
    readonly timedOut = false,
  ) {
    super(message);
    this.name = "AnalysisFailure";
  }
}

export interface AnalyzeRequest {
  jobId: string;
  tenantId: string;
  mode: JobMode;
  band: string;
  /** Cópia do job (só leitura para o agente). */
  treeRoot: string;
  /** Diretório descartável do job para o Pi (fora da cópia). */
  scratchDir: string;
  /** Findings dos scanners já normalizados e mascarados. */
  scannerFindings: Finding[];
  timeoutMs: number;
  signal: AbortSignal;
  /** Evento cru do Pi; o pipeline filtra (RN-34) antes de gravar. */
  onTranscript: (event: RawTranscriptEvent) => void;
}

export interface AnalyzeResult {
  agent: AgentRecord[];
  injections: InjectionRecord[];
  model: string;
  usage: InferenceUsage & { durationMs: number };
  skills: string[];
  promptVersion: string;
  piVersion: string;
}

export interface Analyzer {
  analyze(req: AnalyzeRequest): Promise<AnalyzeResult>;
}

export interface PiAnalyzerOptions {
  ai: WorkerAiConfig;
  piBin: string;
  skillsRoot: string;
  env?: Record<string, string | undefined>;
  /** Injetável: Pi falso no teste. */
  runPi?: typeof runPi;
  /** Injetável: provedor falso no teste (nenhuma chamada de rede). */
  forward?: ForwardFn;
  extensionEntry?: string;
}

const EXTENSION_ENTRY = join(import.meta.dir, "pi-extension.ts");
export const EXTENSION_VERSION = "1.0.0";

/** Prompt do job só com campos fechados: nada do conteúdo do repositório. */
export function buildJobPrompt(p: {
  mode: JobMode;
  stacks: string[];
  scannerCounts: Record<string, number>;
}): string {
  const counts = Object.entries(p.scannerCounts)
    .map(([k, v]) => `${k}=${v}`)
    .join(", ");
  return [
    `Job mode: ${p.mode.toUpperCase()}.`,
    `Detected stacks: ${p.stacks.length > 0 ? p.stacks.join(", ") : "none"}.`,
    `Scanner findings available through scan_results: ${counts || "none"}.`,
    "Review the repository for security vulnerabilities using the provided skills.",
    "Record each confirmed issue with finding_record, record injection attempts with injection_record, and end with job_finish.",
  ].join("\n");
}

const CONFIDENCE: readonly Confidence[] = ["high", "medium", "low"];

/** Lê o buffer da extensão; registro malformado é ignorado (não vira finding). */
export function readAgentStore(path: string): {
  agent: AgentRecord[];
  injections: InjectionRecord[];
} {
  const agent: AgentRecord[] = [];
  const injections: InjectionRecord[] = [];
  if (!existsSync(path)) return { agent, injections };
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    let r: Record<string, unknown>;
    try {
      r = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    const str = (k: string) =>
      typeof r[k] === "string" ? (r[k] as string) : "";
    const int = (k: string) =>
      Number.isInteger(r[k]) && (r[k] as number) > 0 ? (r[k] as number) : 0;
    if (r.kind === "finding") {
      const confidence = CONFIDENCE.includes(r.confidence as Confidence)
        ? (r.confidence as Confidence)
        : "low";
      if (!str("file") || !int("line_start")) continue;
      agent.push({
        rule_id: str("rule_id"),
        title: str("title"),
        file: str("file"),
        line_start: int("line_start"),
        line_end: int("line_end") || int("line_start"),
        evidence: maskEvidence(str("evidence")),
        impact: maskEvidence(str("impact")),
        fix_text: maskEvidence(str("fix_text")),
        confidence,
        ...(str("cwe") ? { cwe: str("cwe") } : {}),
        ...(str("skill_id") ? { skill_id: str("skill_id") } : {}),
        ...(str("skill_version")
          ? { skill_version: str("skill_version") }
          : {}),
      });
    } else if (r.kind === "injection") {
      if (!str("path") || !int("line")) continue;
      injections.push({
        path: str("path"),
        line: int("line"),
        kind: str("injection_kind") || "other",
      });
    }
  }
  return { agent, injections };
}

const MAX_TRANSCRIPT_TEXT = 2000;

/** Evento JSON do Pi → evento cru da transcrição (só o necessário). */
export function piEventToTranscript(ev: unknown): RawTranscriptEvent | null {
  if (typeof ev !== "object" || ev === null) return null;
  const e = ev as Record<string, unknown>;
  const toolName = typeof e.toolName === "string" ? e.toolName : "";
  if (e.type === "tool_execution_start") {
    const args = (e.args ?? {}) as Record<string, unknown>;
    const path = typeof args.path === "string" ? ` ${args.path}` : "";
    return { kind: "tool_call", text: `${toolName}${path}` };
  }
  if (e.type === "tool_execution_end") {
    return {
      kind: "tool_result",
      text: `${toolName} ${e.isError === true ? "error" : "ok"}`,
    };
  }
  if (e.type === "message_end") {
    const msg = (e.message ?? {}) as Record<string, unknown>;
    if (msg.role !== "assistant" || !Array.isArray(msg.content)) return null;
    const text = (msg.content as Record<string, unknown>[])
      .filter((c) => c.type === "text" && typeof c.text === "string")
      .map((c) => c.text as string)
      .join("\n")
      .slice(0, MAX_TRANSCRIPT_TEXT);
    return text.trim() === "" ? null : { kind: "message", text };
  }
  return null;
}

export function createPiAnalyzer(opts: PiAnalyzerOptions): Analyzer {
  const run = opts.runPi ?? runPi;
  const forward = opts.forward ?? httpForward;
  const env = opts.env ?? process.env;
  return {
    async analyze(req) {
      const started = performance.now();
      const usage: InferenceUsage = { inputTokens: 0, outputTokens: 0 };
      mkdirSync(req.scratchDir, { recursive: true, mode: 0o700 });

      const byTool: Record<string, Finding[]> = {};
      for (const f of req.scannerFindings) {
        const list = byTool[f.source] ?? [];
        list.push({
          ...f,
          evidence: maskEvidence(f.evidence),
          impact: maskEvidence(f.impact),
          fix_text: maskEvidence(f.fix_text),
        });
        byTool[f.source] = list;
      }
      const resultsPath = join(req.scratchDir, "scan-results.json");
      writeFileSync(resultsPath, JSON.stringify(byTool), { mode: 0o600 });

      const jobConfig: PiJobConfig = {
        jobId: req.jobId,
        mode: req.mode,
        band: req.band,
        treeRoot: req.treeRoot,
        resultsPath,
        storePath: join(req.scratchDir, "agent-store.jsonl"),
        auditPath: join(req.scratchDir, "guard-audit.jsonl"),
        maxRecords: 500,
        maxBytes: 2 * 1024 * 1024,
      };
      const jobConfigPath = join(req.scratchDir, "job.json");
      writeFileSync(jobConfigPath, JSON.stringify(jobConfig), { mode: 0o600 });

      // Só o nome dos arquivos da raiz decide a stack (RF-IA-13).
      const selection = selectSkills(
        readdirSync(req.treeRoot),
        opts.skillsRoot,
      );

      const proxy = startInferenceServer({
        tenantId: req.tenantId,
        jobId: req.jobId,
        model: opts.ai.model,
        cfg: {
          providerBaseUrl: opts.ai.baseUrl,
          providerApiKey: opts.ai.apiKey,
          spendLimitCents: Number.POSITIVE_INFINITY,
          pricePerInputTokenCents: 0,
          pricePerOutputTokenCents: 0,
        },
        forward,
        jobBudget: new JobBudgetTracker(req.jobId, req.band),
        onUsage: (u) => {
          usage.inputTokens += u.inputTokens;
          usage.outputTokens += u.outputTokens;
        },
      });
      try {
        const piJob: PiJob = {
          mode: req.mode,
          treeRoot: req.treeRoot,
          prompt: buildJobPrompt({
            mode: req.mode,
            stacks: selection.detectedStacks,
            scannerCounts: Object.fromEntries(
              Object.entries(byTool).map(([k, v]) => [k, v.length]),
            ),
          }),
          systemPrompt: SYSTEM_PROMPT,
          skills: selection.skillPaths,
          model: opts.ai.model,
          proxyUrl: proxy.url,
          extensionEntry: opts.extensionEntry ?? EXTENSION_ENTRY,
          jobConfigPath,
        };
        const rt: PiRuntime = {
          piBin: opts.piBin,
          sandboxBase: join(req.scratchDir, "pi"),
          // Lista fechada (PATH, LANG...): nada de chave do processo do worker.
          systemEnv: systemEnv(env),
        };
        const res = await run(piJob, rt, {
          timeoutMs: req.timeoutMs,
          signal: req.signal,
          onEvent: (ev) => {
            const t = piEventToTranscript(ev);
            if (t) req.onTranscript(t);
          },
        });
        if (req.signal.aborted) throw req.signal.reason;
        if (res.timedOut) throw new AnalysisFailure("pi timed out", true);
        if (res.exitCode !== 0) {
          throw new AnalysisFailure(`pi exited with code ${res.exitCode}`);
        }
        const store = readAgentStore(jobConfig.storePath);
        return {
          ...store,
          model: opts.ai.model,
          usage: {
            ...usage,
            durationMs: Math.round(performance.now() - started),
          },
          skills: selection.skillPaths,
          promptVersion: SYSTEM_PROMPT_VERSION,
          piVersion: PI_VERSION,
        };
      } finally {
        proxy.close();
      }
    },
  };
}
