import { readFileSync, statSync } from "node:fs";
import type { TSchema } from "typebox";
import { Value } from "typebox/value";
import { ToolRefusal } from "./errors";
import {
  CoverageRecordParams,
  FindingRecordParams,
  InjectionRecordParams,
  JobFinishParams,
  JobProgressParams,
  ScanResultsParams,
  ScanRunParams,
} from "./schemas";
import { type Scope, resolveInScope } from "./scope";
import type { FindingStore } from "./store";

type Static<T extends TSchema> = import("typebox").Static<T>;

/** Funções do worker. A extensão só as chama; não executa scanner por conta própria (M-21). */
export interface WorkerPort {
  runScanner(tool: string, profile: string): Promise<{ summary: string }>;
  readResults(
    tool: string,
    page: number,
  ): Promise<{ page: number; totalPages: number; items: unknown[] }>;
  /** Mascara segredos do trecho antes de qualquer gravação (RN-33). */
  maskEvidence(text: string): string;
  progress(stage: string, noteCode: string): void;
  finish(reason: string): void;
}

export interface HandlerLimits {
  maxScanRuns: number;
  maxFileBytes: number;
  maxEvidenceLines: number;
}

export const DEFAULT_LIMITS: HandlerLimits = {
  maxScanRuns: 6,
  maxFileBytes: 2 * 1024 * 1024,
  maxEvidenceLines: 200,
};

function parse<T extends TSchema>(schema: T, input: unknown): Static<T> {
  if (!Value.Check(schema, input)) {
    const first = [...Value.Errors(schema, input)][0];
    throw new ToolRefusal(
      "invalid_params",
      first
        ? `${first.instancePath || "/"} ${first.message}`
        : "invalid parameters",
    );
  }
  return input as Static<T>;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

export function createHandlers(deps: {
  worker: WorkerPort;
  store: FindingStore;
  scope: Scope;
  limits?: Partial<HandlerLimits>;
}) {
  const { worker, store, scope } = deps;
  const limits = { ...DEFAULT_LIMITS, ...deps.limits };
  let scanRuns = 0;
  let finished = false;

  const alive = () => {
    if (finished)
      throw new ToolRefusal("job_finished", "analysis already finished");
  };

  return {
    async scanResults(input: unknown) {
      alive();
      const p = parse(ScanResultsParams, input);
      return worker.readResults(p.tool, p.page);
    },

    async scanRun(input: unknown) {
      alive();
      const p = parse(ScanRunParams, input);
      if (scanRuns >= limits.maxScanRuns) {
        throw new ToolRefusal("limit_reached", "scanner run limit reached");
      }
      scanRuns += 1;
      return worker.runScanner(p.tool, p.profile);
    },

    async findingRecord(input: unknown) {
      alive();
      const p = parse(FindingRecordParams, input);
      if (p.line_end < p.line_start) {
        throw new ToolRefusal(
          "invalid_params",
          "line_end is less than line_start",
        );
      }
      if (p.line_end - p.line_start + 1 > limits.maxEvidenceLines) {
        throw new ToolRefusal("invalid_params", "line range too large");
      }
      const real = resolveInScope(scope, p.file);
      if (statSync(real).size > limits.maxFileBytes) {
        throw new ToolRefusal("out_of_scope", "file above the read size limit");
      }
      const lines = readFileSync(real, "utf8").split(/\r?\n/);
      const slice = squash(
        lines.slice(p.line_start - 1, p.line_end).join("\n"),
      );
      const wanted = squash(p.evidence);
      if (wanted === "" || !slice.includes(wanted)) {
        throw new ToolRefusal(
          "no_evidence",
          "the quoted snippet does not exist in the cited lines",
        );
      }
      store.append({
        kind: "finding",
        source: "agent",
        ...p,
        evidence: worker.maskEvidence(p.evidence),
      });
      return { recorded: true, count: store.count };
    },

    async coverageRecord(input: unknown) {
      alive();
      const p = parse(CoverageRecordParams, input);
      // Compartilha o buffer e o teto do finding_record (RF-IA-14): simples para
      // este ticket; se o volume de cobertura disputar o teto com achados reais
      // em produção, separar o buffer fica para um ticket de infraestrutura.
      store.append({ kind: "coverage", ...p });
      return { recorded: true, count: store.count };
    },

    async injectionRecord(input: unknown) {
      alive();
      const p = parse(InjectionRecordParams, input);
      resolveInScope(scope, p.path);
      // `kind` no buffer é o discriminante do registro; o tipo da indução vai
      // em `injection_kind` para não ser sobrescrito pela expansão.
      store.append({
        kind: "injection",
        source: "injection",
        path: p.path,
        line: p.line,
        injection_kind: p.kind,
      });
      return { recorded: true, count: store.count };
    },

    async jobProgress(input: unknown) {
      alive();
      const p = parse(JobProgressParams, input);
      worker.progress(p.stage, p.note_code);
      return { ok: true };
    },

    async jobFinish(input: unknown) {
      alive();
      const p = parse(JobFinishParams, input);
      finished = true;
      worker.finish(p.reason);
      return { ok: true, truncated: store.isTruncated };
    },
  };
}

export type Handlers = ReturnType<typeof createHandlers>;
