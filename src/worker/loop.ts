// Laço da fila do worker em processo (KAN-95, D-26). Chama
// `RuntimeService.claim` direto (sem gRPC) com um `runtimeId` estável por
// processo, até `concurrency` jobs ao mesmo tempo. `stop()` para de pegar
// job, interrompe os que estão rodando (que limpam a cópia) e espera todos.
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import type { Job, RuntimeService } from "../runtime/service";
import type { JobOutcome } from "./pipeline";

export type ClaimPort = Pick<RuntimeService, "claim">;

export interface WorkerLoopOptions {
  runtime: ClaimPort;
  runtimeId: string;
  pollMs: number;
  concurrency: number;
  /** Executa um job; `shutdown` aborta quando o processo está parando. */
  runJob: (job: Job, shutdown: AbortSignal) => Promise<JobOutcome>;
  log?: (line: string) => void;
}

/** Identificador do runtime: estável durante a vida do processo. */
export function newRuntimeId(): string {
  const host =
    hostname()
      .replace(/[^A-Za-z0-9.-]/g, "")
      .slice(0, 63) || "host";
  return `hive-worker-${host}-${process.pid}-${randomUUID().slice(0, 8)}`;
}

export class WorkerLoop {
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly active = new Set<Promise<unknown>>();
  private readonly shutdown = new AbortController();
  private polling: Promise<void> | null = null;
  private stopped = false;

  constructor(private readonly opts: WorkerLoopOptions) {}

  get running(): number {
    return this.active.size;
  }

  start(): void {
    if (this.timer || this.stopped) return;
    this.timer = setInterval(() => void this.tick(), this.opts.pollMs);
    void this.tick();
  }

  /** Uma passada pela fila: pega jobs até encher as vagas ou a fila esvaziar. */
  tick(): Promise<void> {
    if (this.polling || this.stopped) return this.polling ?? Promise.resolve();
    this.polling = (async () => {
      try {
        while (!this.stopped && this.active.size < this.opts.concurrency) {
          const { job } = await this.opts.runtime.claim({
            runtimeId: this.opts.runtimeId,
            capacity: { slots: this.opts.concurrency - this.active.size },
          });
          if (!job) break;
          const run: Promise<unknown> = this.opts
            .runJob(job, this.shutdown.signal)
            .catch(() => this.opts.log?.(`job ${job.id}: worker error`))
            .finally(() => this.active.delete(run));
          this.active.add(run);
        }
      } catch {
        this.opts.log?.("worker: claim failed");
      } finally {
        this.polling = null;
      }
    })();
    return this.polling;
  }

  /** Para limpo: sem novos jobs, interrompe os atuais e espera a limpeza. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.polling;
    this.shutdown.abort();
    await Promise.allSettled([...this.active]);
  }
}
