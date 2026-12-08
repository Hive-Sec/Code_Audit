import type { Kysely } from "kysely";
import { LocalAuthService } from "./app/auth/local-auth.service";
import { createApp } from "./app/bootstrap";
import { loadConfig } from "./app/config/config";
import { DB } from "./app/database/database";
import type { Database } from "./app/database/database";
import { parseMasterKey } from "./app/findings/evidence";
import { startRuntimeServer } from "./runtime/server";
import { RuntimeService } from "./runtime/service";

const config = loadConfig();
const app = await createApp(config);
// KAN-75: tenant da instância e admin inicial antes de aceitar tráfego.
await app.get(LocalAuthService).bootstrap();
await app.listen(config.port);
console.log(`listening on :${config.port}`);

// KAN-111: no container único (D-26) o runtime remoto não existe; a API gRPC
// só sobe quando ligada explicitamente (loadConfig já exigiu os certificados).
if (
  config.runtimeGrpcEnabled &&
  config.runtimeTlsCert &&
  config.runtimeTlsKey &&
  config.runtimeTlsCa
) {
  // API do runtime (seção 8.3) em porta própria e só com mTLS.
  const api = new RuntimeService(app.get<Kysely<Database>>(DB), {
    masterKey: parseMasterKey(config.evidenceMasterKey),
    heartbeatGraceSeconds: Number(
      process.env.RUNTIME_HEARTBEAT_GRACE_SECONDS ?? 90,
    ),
  });
  const { port } = await startRuntimeServer({
    port: config.runtimePort,
    certFile: config.runtimeTlsCert,
    keyFile: config.runtimeTlsKey,
    caFile: config.runtimeTlsCa,
    api,
  });
  console.log(`runtime api (mTLS/gRPC) on :${port}`);

  // Job sem heartbeat volta para a fila (ou falha ao passar de P-08). O relógio
  // roda na API porque o runtime pode simplesmente desaparecer.
  const sweeper = setInterval(async () => {
    for (const moved of await api.requeueStale()) {
      console.warn(`job ${moved.jobId}: heartbeat lost -> ${moved.newStatus}`);
    }
  }, 30_000);
  sweeper.unref();
}
