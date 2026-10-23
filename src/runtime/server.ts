import { readFileSync } from "node:fs";
import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";
import type {
  Ack,
  ClaimRequest,
  ClaimResponse,
  EventBatch,
  FailRequest,
  HeartbeatRequest,
  HeartbeatResponse,
  JobResult,
} from "./service";

export const PROTO_PATH = "proto/runtime/v1/runtime.proto";

/** O que a borda gRPC precisa do serviço; a implementação real fala com o banco. */
export interface RuntimeApi {
  claim(req: ClaimRequest): Promise<ClaimResponse>;
  heartbeat(req: HeartbeatRequest): Promise<HeartbeatResponse>;
  events(batch: EventBatch): Promise<Ack>;
  result(res: JobResult): Promise<Ack>;
  fail(req: FailRequest): Promise<Ack>;
}

export interface RuntimeServerOptions {
  port: number;
  certFile: string;
  keyFile: string;
  caFile: string;
  api: RuntimeApi;
  host?: string;
}

export function loadRuntimeProto(path = PROTO_PATH) {
  return protoLoader.loadSync(path, {
    keepCase: false,
    longs: String,
    enums: String,
    defaults: true,
    oneofs: true,
  });
}

type Handler = (
  call: grpc.ServerUnaryCall<unknown, unknown>,
  callback: grpc.sendUnaryData<unknown>,
) => void;

const unary =
  <T, R>(fn: (req: T) => Promise<R>): Handler =>
  (call, callback) => {
    fn(call.request as T).then(
      (res) => callback(null, res),
      (err: unknown) =>
        callback({
          code: grpc.status.INTERNAL,
          message: err instanceof Error ? err.message : "internal error",
        }),
    );
  };

function serverCredentials(opts: RuntimeServerOptions): grpc.ServerCredentials {
  // requireClientCertificate: sem certificado assinado pela CA o handshake TLS
  // nem completa — a autenticação é mútua, não um token no corpo.
  return grpc.ServerCredentials.createSsl(
    readFileSync(opts.caFile),
    [
      {
        private_key: readFileSync(opts.keyFile),
        cert_chain: readFileSync(opts.certFile),
      },
    ],
    true,
  );
}

export function createRuntimeServer(
  opts: RuntimeServerOptions,
  credentials = serverCredentials(opts),
): grpc.Server {
  const server = new grpc.Server();
  const proto = grpc.loadPackageDefinition(loadRuntimeProto()) as unknown as {
    hive: {
      runtime: {
        v1: { RuntimeApi: { service: grpc.ServiceDefinition } };
      };
    };
  };

  const implementation = {
    Claim: unary((req: ClaimRequest) => opts.api.claim(req)),
    Heartbeat: unary((req: HeartbeatRequest) => opts.api.heartbeat(req)),
    ReportEvents: unary((req: EventBatch) => opts.api.events(req)),
    ReportResult: unary((req: JobResult) => opts.api.result(req)),
    ReportFailure: unary((req: FailRequest) => opts.api.fail(req)),
    // A base promovida de vulnerabilidade chega com o pipeline de vulndb; até lá
    // a rota existe no contrato e responde unimplemented em vez de mentir.
    FetchVulnDb: (
      _call: grpc.ServerUnaryCall<unknown, unknown>,
      callback: grpc.sendUnaryData<unknown>,
    ) =>
      callback({
        code: grpc.status.UNIMPLEMENTED,
        message: "vulndb promotion not built yet",
      }),
  } as unknown as grpc.UntypedServiceImplementation;

  server.addService(proto.hive.runtime.v1.RuntimeApi.service, implementation);
  return server;
}

/** Sobe o servidor e devolve a porta efetiva (porta 0 pede uma livre). */
export function startRuntimeServer(
  opts: RuntimeServerOptions,
): Promise<{ server: grpc.Server; port: number }> {
  const credentials = serverCredentials(opts);
  const server = createRuntimeServer(opts, credentials);
  return new Promise((resolve, reject) => {
    server.bindAsync(
      `${opts.host ?? "127.0.0.1"}:${opts.port}`,
      credentials,
      (err, port) => (err ? reject(err) : resolve({ server, port })),
    );
  });
}
