// Pipeline de um job no worker em processo (KAN-95, D-26):
// FETCH (cópia local) → SCAN (4 scanners) → ANALYZE (Pi) → CLEANUP → RESULT.
//
// Estados (`fetching` → `scanning` → `analyzing`) entram pelo heartbeat do
// RuntimeService; cada etapa grava eventos em `job_events`. Heartbeat com
// `continue=false` (cancelamento, kill switch) interrompe a etapa. A limpeza
// roda SEMPRE (finally) e só depois o job é reportado: sem comprovante de
// descarte não há `completed`; limpeza que falha vira `cleanup_failed`.
import { rmSync } from "node:fs";
import { basename, join } from "node:path";
import type { UsageEntry } from "../app/credits/meter";
import {
  type SnapshotLimits,
  projectHead,
  snapshotManifestSha,
  snapshotProject,
} from "../app/projects/projects";
import { filterTranscriptEvent } from "../app/transcript/filter";
import type { JobMode } from "../hive-scanners/guard";
import { type Finding, normalize } from "../normalizer/normalize";
import { getBandLimits } from "../runner/budget";
import { type DiscardReceipt, discardSandbox } from "../runner/sandbox";
import type {
  Ack,
  Job,
  ProtoFinding,
  RuntimeService,
} from "../runtime/service";
import { maskEvidence } from "../scanners/mask";
import {
  AnalysisFailure,
  type AnalyzeResult,
  type Analyzer,
  EXTENSION_VERSION,
} from "./analyze";
import type { ScanOutcome, ScanStage } from "./scan";
import { InvalidScope, applyScope, scopeFromJson } from "./scope";
import type { WorkerStore } from "./store";

/** Códigos de falha fechados do worker. */
export const FAILURE_CODES = [
  "fetch_failed",
  /** Caminho do escopo ausente na cópia ou escopo gravado inválido. */
  "invalid_scope",
  "scanner_failed",
  "analysis_failed",
  "timeout",
  "canceled",
  "cleanup_failed",
] as const;
export type FailureCode = (typeof FAILURE_CODES)[number];

export type RuntimePort = Pick<
  RuntimeService,
  "heartbeat" | "events" | "result" | "fail" | "recordCommit" | "jobSource"
>;

type StageName = "fetch" | "scan" | "analyze";
type StopReason = "canceled" | "timeout" | "shutdown";

/** Interrupção vinda de fora da etapa (heartbeat, prazo, desligamento). */
export class StopSignal extends Error {
  constructor(readonly reason: StopReason) {
    super(`job stopped: ${reason}`);
    this.name = "StopSignal";
  }
}

class StageFailure extends Error {
  constructor(
    readonly code: FailureCode,
    readonly inner: unknown,
  ) {
    super(code);
    this.name = "StageFailure";
  }
}

export interface PipelineDeps {
  runtime: RuntimePort;
  runtimeId: string;
  store: WorkerStore;
  projectsDir: string;
  /** HIVE_WORK_DIR: o job usa `<workDir>/<jobId>`. */
  workDir: string;
  scan: ScanStage;
  /** `null` = sem chave de IA: modo só scanners. */
  analyzer: Analyzer | null;
  heartbeatMs: number;
  /** Padrão: `getBandLimits(job.band).stageTimeoutMs`. */
  stageTimeoutMs?: Partial<Record<StageName, number>>;
  /** Desligamento do processo: limpa e deixa o job para a varredura de heartbeat. */
  shutdown?: AbortSignal;
  snapshotLimits?: SnapshotLimits;
  /** Espera máxima pela etapa interrompida antes de apagar a cópia. */
  settleGraceMs?: number;
  log?: (line: string) => void;
}

export interface JobOutcome {
  status: "completed" | "failed" | "canceled" | "abandoned";
  failureCode?: FailureCode;
  receipt?: DiscardReceipt;
  ack?: Ack;
}

/** Finding interno → contrato do result (seção 8.3). */
export function toProtoFinding(f: Finding): ProtoFinding {
  return {
    id: f.id,
    fingerprint: f.fingerprint,
    source: f.source,
    ruleId: f.rule_id,
    title: f.title,
    severity: f.severity,
    ...(f.cvss !== null ? { cvss: f.cvss } : {}),
    file: f.file,
    lineStart: f.line_start,
    lineEnd: f.line_end,
    evidence: f.evidence,
    impact: f.impact,
    fixText: f.fix_text,
    confidence: f.confidence,
    ...(f.cwe ? { cwe: f.cwe } : {}),
    ...(f.skill_id ? { skillId: f.skill_id } : {}),
    ...(f.skill_version ? { skillVersion: f.skill_version } : {}),
  };
}

const sleep = (ms: number) =>
  new Promise<void>((r) => setTimeout(r, ms).unref?.());

const rejectOnAbort = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      });
  });

/** Apaga o diretório do job e emite o comprovante (formato de discardSandbox). */
export function discardJobDir(jobId: string, jobDir: string): DiscardReceipt {
  return discardSandbox(jobId, {
    root: jobDir,
    workDir: jobDir,
    tmpDir: jobDir,
    cleanup: () => rmSync(jobDir, { recursive: true, force: true }),
  });
}

export async function runJob(
  job: Job,
  deps: PipelineDeps,
): Promise<JobOutcome> {
  const log = deps.log ?? (() => {});
  const jobCtrl = new AbortController();
  const onShutdown = () => jobCtrl.abort(new StopSignal("shutdown"));
  if (deps.shutdown?.aborted) onShutdown();
  deps.shutdown?.addEventListener("abort", onShutdown, { once: true });

  const jobDir = join(deps.workDir, job.id);
  const copyDir = join(jobDir, "src");
  const ids = { runtimeId: deps.runtimeId, jobId: job.id };

  let seq = 0;
  const emit = async (type: string, code: string) => {
    try {
      await deps.runtime.events({
        ...ids,
        events: [{ seq: ++seq, type, code }],
      });
    } catch {
      log(`job ${job.id}: event ${code} not recorded`);
    }
  };

  // Heartbeat periódico: grava o estado atual e traz o cancelamento.
  let stage = "claimed";
  let beating = false;
  // Heartbeats em fila: um periódico ainda em voo com a etapa anterior não
  // pode gravar depois do `enter` da etapa seguinte (o status voltaria, e o
  // result seria recusado com `invalid_state`). A etapa é lida na hora do envio.
  let lastBeat: Promise<unknown> = Promise.resolve();
  const beat = (): Promise<boolean> => {
    const next = lastBeat
      .catch(() => undefined)
      .then(async () => {
        const hb = await deps.runtime.heartbeat({
          ...ids,
          stage,
          progressCode: stage,
        });
        if (!hb.continue) jobCtrl.abort(new StopSignal("canceled"));
        return hb.continue;
      });
    lastBeat = next;
    return next;
  };
  const timer = setInterval(async () => {
    if (beating || jobCtrl.signal.aborted) return;
    beating = true;
    try {
      await beat();
    } catch {
      log(`job ${job.id}: heartbeat failed`);
    } finally {
      beating = false;
    }
  }, deps.heartbeatMs);

  const enter = async (next: string) => {
    stage = next;
    if (!(await beat())) throw new StopSignal("canceled");
  };

  let inflight: Promise<unknown> = Promise.resolve();
  const runStage = async <T>(
    name: StageName,
    code: FailureCode,
    timeoutMs: number,
    fn: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> => {
    if (jobCtrl.signal.aborted) throw jobCtrl.signal.reason;
    const ctrl = new AbortController();
    const onJobAbort = () => ctrl.abort(jobCtrl.signal.reason);
    jobCtrl.signal.addEventListener("abort", onJobAbort, { once: true });
    const t = setTimeout(
      () => ctrl.abort(new StopSignal("timeout")),
      timeoutMs,
    );
    const work = fn(ctrl.signal);
    inflight = work.catch(() => undefined);
    try {
      return await Promise.race([work, rejectOnAbort(ctrl.signal)]);
    } catch (e) {
      if (ctrl.signal.aborted && ctrl.signal.reason instanceof StopSignal) {
        throw ctrl.signal.reason;
      }
      if (e instanceof StopSignal || e instanceof StageFailure) throw e;
      if (e instanceof AnalysisFailure && e.timedOut) {
        throw new StopSignal("timeout");
      }
      throw new StageFailure(code, e);
    } finally {
      clearTimeout(t);
      jobCtrl.signal.removeEventListener("abort", onJobAbort);
      log(`job ${job.id}: ${name} stage finished`);
    }
  };

  let failure: FailureCode | null = null;
  let stop: StopReason | null = null;
  let scan: ScanOutcome | null = null;
  let analysis: AnalyzeResult | null = null;
  let findings: Finding[] = [];

  try {
    // Este worker só executa o botão Revisar (modo scan); fix fica fechado.
    if (job.mode !== "scan") {
      throw new StageFailure("analysis_failed", new Error("unsupported mode"));
    }
    const timeouts = {
      ...getBandLimits(job.band).stageTimeoutMs,
      ...deps.stageTimeoutMs,
    };

    // FETCH: cópia do projeto local para o diretório efêmero do job.
    await enter("fetching");
    await emit("stage", "fetch_started");
    await runStage("fetch", "fetch_failed", timeouts.fetch, async () => {
      const src = await deps.runtime.jobSource({
        id: job.id,
        tenantId: job.tenantId,
      });
      if (!src || src.source !== "local" || !src.localName) {
        throw new Error("job repository is not a local project");
      }
      const head = await projectHead(deps.projectsDir, src.localName);
      await snapshotProject(
        deps.projectsDir,
        src.localName,
        copyDir,
        deps.snapshotLimits,
      );
      const commitSha =
        head ?? `snapshot:${await snapshotManifestSha(copyDir)}`;
      const ack = await deps.runtime.recordCommit({ ...ids, commitSha });
      if (!ack.accepted) throw new Error(`commit not recorded: ${ack.detail}`);
      // Escopo depois do commit: o commit identifica o projeto inteiro.
      try {
        await applyScope(copyDir, scopeFromJson(job.scopeJson));
      } catch (e) {
        if (e instanceof InvalidScope) {
          throw new StageFailure("invalid_scope", e);
        }
        throw e;
      }
    });
    await emit("stage", "fetch_done");

    // SCAN: falha de qualquer scanner é falha fechada.
    await enter("scanning");
    await emit("stage", "scan_started");
    const scanStarted = performance.now();
    scan = await runStage("scan", "scanner_failed", timeouts.scan, (signal) =>
      deps.scan(copyDir, {
        scratchDir: join(jobDir, "scan"),
        timeoutMs: timeouts.scan,
        signal,
      }),
    );
    const scannerFindings = normalize(scan.input).findings;
    await deps.store.recordUsage(job.tenantId, job.id, {
      stage: "scan",
      duration_ms: Math.round(performance.now() - scanStarted),
      findings_count: scannerFindings.length,
    });
    await emit("stage", "scan_done");

    // ANALYZE: sem chave de IA, o job conclui só com os scanners.
    if (!deps.analyzer) {
      await emit("stage", "analysis_skipped_no_ai_key");
    } else {
      const analyzer = deps.analyzer;
      await enter("analyzing");
      await emit("stage", "analyze_started");
      let transcript: Promise<void> = Promise.resolve();
      try {
        analysis = await runStage(
          "analyze",
          "analysis_failed",
          timeouts.analyze,
          (signal) =>
            analyzer.analyze({
              jobId: job.id,
              tenantId: job.tenantId,
              mode: job.mode as JobMode,
              band: job.band,
              treeRoot: copyDir,
              scratchDir: join(jobDir, "analyze"),
              scannerFindings,
              timeoutMs: timeouts.analyze,
              signal,
              onTranscript: (raw) => {
                // RN-34: filtra (máscara + trecho curto) antes de gravar, em ordem.
                const event = filterTranscriptEvent(raw);
                transcript = transcript
                  .then(() =>
                    deps.store.appendTranscript(job.tenantId, job.id, event),
                  )
                  .catch(() => log(`job ${job.id}: transcript not recorded`));
              },
            }),
        );
      } finally {
        await transcript;
      }
      const entry: UsageEntry = {
        stage: "analyze",
        model_id: analysis.model,
        input_tokens: analysis.usage.inputTokens,
        output_tokens: analysis.usage.outputTokens,
        duration_ms: analysis.usage.durationMs,
        findings_count: analysis.agent.length,
        prompt_version: analysis.promptVersion,
        pi_version: analysis.piVersion,
        extension_version: EXTENSION_VERSION,
        skills: analysis.skills.map((p) => ({
          id: basename(p),
          version: job.catalogVersion || "unversioned",
        })),
      };
      await deps.store.recordUsage(job.tenantId, job.id, entry);
      await emit("stage", "analyze_done");
    }

    findings = normalize({
      ...scan.input,
      agent: analysis?.agent ?? [],
      injections: analysis?.injections ?? [],
    }).findings;
  } catch (e) {
    if (e instanceof StopSignal) {
      stop = e.reason;
      failure = e.reason === "shutdown" ? null : e.reason;
    } else if (e instanceof StageFailure) {
      failure = e.code;
      const cause =
        e.inner instanceof Error ? e.inner.message : String(e.inner);
      log(`job ${job.id}: ${e.code}: ${maskEvidence(cause).slice(0, 300)}`);
    } else {
      // Erro fora de etapa (persistência de medição, por exemplo): falha
      // fechada da etapa em que o job estava.
      failure =
        stage === "analyzing"
          ? "analysis_failed"
          : stage === "scanning"
            ? "scanner_failed"
            : "fetch_failed";
      log(`job ${job.id}: unexpected error in ${stage}`);
    }
  } finally {
    clearInterval(timer);
    deps.shutdown?.removeEventListener("abort", onShutdown);
    // Nenhum heartbeat pode chegar depois do result/fail.
    await lastBeat.catch(() => undefined);
  }

  // CLEANUP: sempre. Espera a etapa interrompida soltar os arquivos (com
  // limite) e apaga a cópia, o diretório do Pi e os relatórios.
  await Promise.race([inflight, sleep(deps.settleGraceMs ?? 30_000)]);
  let receipt: DiscardReceipt | undefined;
  try {
    receipt = discardJobDir(job.id, jobDir);
    await emit("stage", "cleanup_done");
  } catch {
    await emit("error", "cleanup_failed");
    log(`job ${job.id}: cleanup_failed`);
  }

  if (stop === "shutdown" && receipt) {
    // Desligamento: nada é reportado; a varredura de heartbeat devolve o job.
    return { status: "abandoned", receipt };
  }
  if (!receipt) {
    const ack = await deps.runtime.fail({
      ...ids,
      failureCode: "cleanup_failed",
    });
    return { status: "failed", failureCode: "cleanup_failed", ack };
  }
  if (failure) {
    await emit("error", failure);
    const ack = await deps.runtime.fail({ ...ids, failureCode: failure });
    return {
      status: failure === "canceled" ? "canceled" : "failed",
      failureCode: failure,
      receipt,
      ack,
    };
  }

  const ack = await deps.runtime.result({
    ...ids,
    findings: findings.map(toProtoFinding),
    usage: {
      tokensIn: analysis?.usage.inputTokens ?? 0,
      tokensOut: analysis?.usage.outputTokens ?? 0,
      durationMs: analysis?.usage.durationMs ?? 0,
    },
    toolVersions: {
      ...(scan?.toolVersions ?? {}),
      ...(analysis
        ? { pi: analysis.piVersion, prompt: analysis.promptVersion }
        : {}),
    },
    discardReceipt: JSON.stringify(receipt),
  });
  if (!ack.accepted) log(`job ${job.id}: result refused (${ack.detail})`);
  return { status: "completed", receipt, ack };
}
