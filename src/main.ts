import type { Kysely } from "kysely";
import { LocalAuthService } from "./app/auth/local-auth.service";
import { createApp } from "./app/bootstrap";
import { loadConfig } from "./app/config/config";
import { DB } from "./app/database/database";
import type { Database } from "./app/database/database";
import { parseMasterKey } from "./app/findings/evidence";
import { startRuntimeServer } from "./runtime/server";
import { RuntimeService } from "./runtime/service";
import { loadWorkerConfig } from "./worker/config";
import { WorkerHost, startWorker } from "./worker/host";

const config = loadConfig();
// KAN-95: configuração do worker validada antes de aceitar tráfego.
const workerConfig = loadWorkerConfig(process.env, config.projectsDir);
const app = await createApp(config);
// KAN-75: tenant da instância e admin inicial antes de aceitar tráfego.
await app.get(LocalAuthService).bootstrap();
await app.listen(config.port);
console.log(`listening on :${config.port}`);

const db = app.get<Kysely<Database>>(DB);
const runtime = new RuntimeService(db, {
  masterKey: parseMasterKey(config.evidenceMasterKey),
  heartbeatGraceSeconds: Number(
    process.env.RUNTIME_HEARTBEAT_GRACE_SECONDS ?? 90,
  ),
});

// KAN-111: no container único (D-26) o runtime remoto não existe; a API gRPC
// só sobe quando ligada explicitamente (loadConfig já exigiu os certificados).
if (
  config.runtimeGrpcEnabled &&
  config.runtimeTlsCert &&
  config.runtimeTlsKey &&
  config.runtimeTlsCa
) {
  // API do runtime (seção 8.3) em porta própria e só com mTLS.
  const { port } = await startRuntimeServer({
    port: config.runtimePort,
    certFile: config.runtimeTlsCert,
    keyFile: config.runtimeTlsKey,
    caFile: config.runtimeTlsCa,
    api: runtime,
  });
  console.log(`runtime api (mTLS/gRPC) on :${port}`);
}

// KAN-95: worker em processo (fila → cópia local → scanners → IA → findings).
// HIVE_WORKER_ENABLED=false não sobe o laço.
const worker = startWorker(workerConfig, runtime, db);
if (worker) {
  app.get(WorkerHost).attach(worker);
  console.log(
    `worker on (concurrency ${workerConfig.concurrency}, ${workerConfig.ai ? "scanners + AI" : "scanners only"})`,
  );
}

if (worker || config.runtimeGrpcEnabled) {
  // Job sem heartbeat volta para a fila (ou falha ao passar de P-08). O relógio
  // roda fora do executor porque ele pode simplesmente desaparecer.
  const sweeper = setInterval(async () => {
    try {
      for (const moved of await runtime.requeueStale()) {
        console.warn(
          `job ${moved.jobId}: heartbeat lost -> ${moved.newStatus}`,
        );
      }
    } catch {
      console.warn("heartbeat sweeper failed");
    }
  }, 30_000);
  sweeper.unref();
}
