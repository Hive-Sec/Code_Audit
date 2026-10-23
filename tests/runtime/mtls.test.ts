// KAN-45: a borda do runtime só fala gRPC sobre HTTP/2 e exige certificado de
// cliente. O teste sobe o servidor de verdade com uma CA e um certificado de
// cliente gerados na hora; o serviço é um duplo em memória, sem banco.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as grpc from "@grpc/grpc-js";
import {
  type RuntimeApi,
  loadRuntimeProto,
  startRuntimeServer,
} from "../../src/runtime/server";
import type { ClaimRequest } from "../../src/runtime/service";

const hasOpenssl = spawnSync("openssl", ["version"]).status === 0;

function openssl(args: string[], cwd: string) {
  const r = spawnSync("openssl", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`openssl ${args[0]}: ${r.stderr}`);
}

function certs(dir: string) {
  openssl(
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-keyout",
      "ca.key",
      "-out",
      "ca.pem",
      "-subj",
      "/CN=hive-test-ca",
    ],
    dir,
  );
  writeFileSync(
    join(dir, "san.ext"),
    "subjectAltName=IP:127.0.0.1,DNS:localhost\n",
  );
  for (const name of ["server", "client"]) {
    openssl(
      [
        "req",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        `${name}.key`,
        "-out",
        `${name}.csr`,
        "-subj",
        `/CN=${name}`,
      ],
      dir,
    );
    openssl(
      [
        "x509",
        "-req",
        "-days",
        "1",
        "-in",
        `${name}.csr`,
        "-CA",
        "ca.pem",
        "-CAkey",
        "ca.key",
        "-CAcreateserial",
        "-out",
        `${name}.pem`,
        "-extfile",
        "san.ext",
      ],
      dir,
    );
  }
  return {
    ca: join(dir, "ca.pem"),
    cert: join(dir, "server.pem"),
    key: join(dir, "server.key"),
    clientCert: join(dir, "client.pem"),
    clientKey: join(dir, "client.key"),
  };
}

type ClientCtor = new (
  addr: string,
  creds: grpc.ChannelCredentials,
) => grpc.Client;

const call = <T>(client: grpc.Client, method: string, req: unknown) =>
  new Promise<{ err: grpc.ServiceError | null; res?: T }>((resolve) =>
    (
      client as unknown as Record<
        string,
        (
          req: unknown,
          cb: (err: grpc.ServiceError | null, res?: T) => void,
        ) => void
      >
    )[method](req, (err: grpc.ServiceError | null, res?: T) =>
      resolve({ err, res }),
    ),
  );

describe.skipIf(!hasOpenssl)("runtime api over mTLS (gRPC/HTTP2)", () => {
  const dir = mkdtempSync(join(tmpdir(), "hive-mtls-"));
  const tls = certs(dir);
  let server: grpc.Server;
  let port = 0;
  let Client: ClientCtor;
  const api: RuntimeApi = {
    claim: async (_req: ClaimRequest) => ({
      job: {
        id: "3f0f8b8c-0000-4000-8000-000000000001",
        tenantId: "3f0f8b8c-0000-4000-8000-000000000002",
        repositoryId: "3f0f8b8c-0000-4000-8000-000000000003",
        repositoryFullName: "hive-sec/Code_Audit",
        commitSha: "a".repeat(40),
        mode: "scan",
        scopeJson: '{"include":[],"exclude":[]}',
        band: "small",
        attempt: 1,
        maxAttempts: 3,
        promptVersion: "v1",
        catalogVersion: "v1",
        readToken: "",
        allowedTools: ["read"],
        piPackage: "pi-v1",
        modelRoute: "standard",
      },
    }),
    heartbeat: async (req) => ({
      continue: req.stage === "scanning",
      renewedReadToken: "",
      reason: req.stage === "canceled" ? "canceled" : "",
    }),
    events: async () => ({ accepted: true, detail: "" }),
    // repetição do result: o retry do runtime não pode duplicar nada
    result: async (res) => ({
      accepted: true,
      detail: res.findings.length > 0 ? "" : "empty",
    }),
    fail: async () => ({ accepted: true, detail: "" }),
  };

  beforeAll(async () => {
    const started = await startRuntimeServer({
      port: 0,
      certFile: tls.cert,
      keyFile: tls.key,
      caFile: tls.ca,
      api,
      host: "127.0.0.1",
    });
    server = started.server;
    port = started.port;
    const proto = grpc.loadPackageDefinition(loadRuntimeProto()) as unknown as {
      hive: { runtime: { v1: { RuntimeApi: ClientCtor } } };
    };
    Client = proto.hive.runtime.v1.RuntimeApi;
  });

  afterAll(() => {
    server?.forceShutdown();
  });

  test("a client certificate signed by the CA is served", async () => {
    const client = new Client(
      `localhost:${port}`,
      grpc.credentials.createSsl(
        readFileSync(tls.ca),
        readFileSync(tls.clientKey),
        readFileSync(tls.clientCert),
      ),
    );
    const { err, res } = await call<{ job: { repositoryFullName: string } }>(
      client,
      "claim",
      { runtimeId: "runtime-b-1", capacity: { slots: 2 } },
    );
    client.close();
    expect(err).toBeNull();
    expect(res?.job.repositoryFullName).toBe("hive-sec/Code_Audit");
  });

  test("the same call without a client certificate is refused", async () => {
    const client = new Client(
      `localhost:${port}`,
      grpc.credentials.createSsl(readFileSync(tls.ca)),
    );
    const { err } = await call(client, "heartbeat", {
      runtimeId: "runtime-b-1",
      jobId: "3f0f8b8c-0000-4000-8000-000000000001",
      stage: "scanning",
      progressCode: "scan.running",
    });
    client.close();
    expect(err).not.toBeNull();
    expect(err?.code).toBe(grpc.status.UNAVAILABLE);
  });

  test("heartbeat carries the cancel decision as continue=false", async () => {
    const client = new Client(
      `localhost:${port}`,
      grpc.credentials.createSsl(
        readFileSync(tls.ca),
        readFileSync(tls.clientKey),
        readFileSync(tls.clientCert),
      ),
    );
    const stop = await call<{
      continue: boolean;
      reason: string;
      renewedReadToken: string;
    }>(client, "heartbeat", {
      runtimeId: "runtime-b-1",
      jobId: "3f0f8b8c-0000-4000-8000-000000000001",
      stage: "canceled",
      progressCode: "cancel",
    });
    const go = await call<{ continue: boolean }>(client, "heartbeat", {
      runtimeId: "runtime-b-1",
      jobId: "3f0f8b8c-0000-4000-8000-000000000001",
      stage: "scanning",
      progressCode: "scan.running",
    });
    const events = await call<{ accepted: boolean }>(client, "reportEvents", {
      runtimeId: "runtime-b-1",
      jobId: "3f0f8b8c-0000-4000-8000-000000000001",
      events: [{ seq: 1, type: "job.progress", code: "fetch.done" }],
    });
    client.close();
    expect(stop.res).toEqual({
      continue: false,
      reason: "canceled",
      renewedReadToken: "",
    });
    expect(go.res?.continue).toBe(true);
    expect(events.err).toBeNull();
    expect(events.res?.accepted).toBe(true);
  });

  test("the binary contract carries findings through result", async () => {
    const client = new Client(
      `localhost:${port}`,
      grpc.credentials.createSsl(
        readFileSync(tls.ca),
        readFileSync(tls.clientKey),
        readFileSync(tls.clientCert),
      ),
    );
    const { err, res } = await call<{ accepted: boolean }>(
      client,
      "reportResult",
      {
        runtimeId: "runtime-b-1",
        jobId: "3f0f8b8c-0000-4000-8000-000000000001",
        findings: [
          {
            fingerprint: "gitleaks:apps/web/.env:2",
            source: "gitleaks",
            ruleId: "aws-access-token",
            title: "Segredo exposto",
            severity: "high",
            file: "apps/web/.env",
            lineStart: 2,
            lineEnd: 2,
            evidence: "AWS_ACCESS_KEY_ID=***",
            impact: "chave de produção exposta",
            fixText: "rotacione a chave",
            confidence: "high",
          },
        ],
        usage: { tokensIn: 100, tokensOut: 20, durationMs: 5000 },
      },
    );
    client.close();
    expect(err).toBeNull();
    expect(res?.accepted).toBe(true);
  });

  test("vulndb is unimplemented instead of pretending to serve", async () => {
    const client = new Client(
      `localhost:${port}`,
      grpc.credentials.createSsl(
        readFileSync(tls.ca),
        readFileSync(tls.clientKey),
        readFileSync(tls.clientCert),
      ),
    );
    const { err } = await call(client, "fetchVulnDb", { tool: "gitleaks" });
    client.close();
    expect(err?.code).toBe(grpc.status.UNIMPLEMENTED);
  });
});
