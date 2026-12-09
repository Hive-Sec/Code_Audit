// Liga o worker em processo ao ciclo de vida do Nest (KAN-95): o laço para em
// `beforeApplicationShutdown`, ANTES de o pool do banco fechar
// (`TenantTx.onApplicationShutdown`), para os jobs em curso conseguirem limpar
// a cópia e reportar.
import { type BeforeApplicationShutdown, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import type { Database } from "../app/database/database";
import type { RuntimeService } from "../runtime/service";
import { createPiAnalyzer } from "./analyze";
import type { WorkerConfig } from "./config";
import { WorkerLoop, newRuntimeId } from "./loop";
import { runJob } from "./pipeline";
import { createScanStage } from "./scan";
import { createWorkerStore } from "./store";

@Injectable()
export class WorkerHost implements BeforeApplicationShutdown {
  private loop: WorkerLoop | null = null;

  attach(loop: WorkerLoop): void {
    this.loop = loop;
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.loop?.stop();
  }
}

/**
 * Monta e inicia o worker. `HIVE_WORKER_ENABLED=false` → `null`, nenhum laço
 * sobe (testes, instâncias só de leitura).
 */
export function startWorker(
  cfg: WorkerConfig,
  runtime: RuntimeService,
  db: Kysely<Database>,
  log: (line: string) => void = (l) => console.warn(l),
): WorkerLoop | null {
  if (!cfg.enabled) return null;
  const runtimeId = newRuntimeId();
  const scan = createScanStage();
  const analyzer = cfg.ai
    ? createPiAnalyzer({
        ai: cfg.ai,
        piBin: cfg.piBin,
        skillsRoot: cfg.skillsRoot,
      })
    : null;
  const store = createWorkerStore(db);
  const loop = new WorkerLoop({
    runtime,
    runtimeId,
    pollMs: cfg.pollMs,
    concurrency: cfg.concurrency,
    log,
    runJob: (job, shutdown) =>
      runJob(job, {
        runtime,
        runtimeId,
        store,
        projectsDir: cfg.projectsDir,
        workDir: cfg.workDir,
        scan,
        analyzer,
        heartbeatMs: cfg.heartbeatMs,
        shutdown,
        log,
      }),
  });
  loop.start();
  return loop;
}
