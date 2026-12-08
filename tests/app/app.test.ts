import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHmac, generateKeyPairSync } from "node:crypto";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { sql } from "kysely";
import { createApp } from "../../src/app/bootstrap";
import { type AppConfig, loadConfig } from "../../src/app/config/config";
import { TenantTx, createDb } from "../../src/app/database/database";
import { verifyGithubSignature } from "../../src/app/webhooks/github-signature";
import {
  FAKE_EVIDENCE_MASTER_KEY,
  FAKE_WEBHOOK_SECRET,
} from "../helpers/fake-secrets";

const SECRET = FAKE_WEBHOOK_SECRET;
const MASTER_KEY = FAKE_EVIDENCE_MASTER_KEY;
const APP_PRIVATE_KEY = generateKeyPairSync("rsa", {
  modulusLength: 2048,
}).privateKey.export({ type: "pkcs1", format: "pem" }) as string;
const env = {
  DATABASE_URL: "postgres://u:p@127.0.0.1:5432/x",
  GITHUB_WEBHOOK_SECRET: SECRET,
  GITHUB_APP_ID: "123456",
  GITHUB_APP_PRIVATE_KEY: APP_PRIVATE_KEY,
  EVIDENCE_MASTER_KEY: MASTER_KEY,
  PORT: "0",
  RUNTIME_TLS_CERT: "/tls/api.pem",
  RUNTIME_TLS_KEY: "/tls/api-key.pem",
  RUNTIME_TLS_CA: "/tls/ca.pem",
};
const sign = (body: string, secret = SECRET) =>
  `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

describe("configuration", () => {
  test("accepts a complete environment", () => {
    expect(loadConfig(env)).toEqual({
      port: 0,
      databaseUrl: env.DATABASE_URL,
      githubWebhookSecret: SECRET,
      githubAppId: env.GITHUB_APP_ID,
      githubAppPrivateKey: env.GITHUB_APP_PRIVATE_KEY,
      evidenceMasterKey: MASTER_KEY,
      runtimePort: 50051,
      runtimeTlsCert: env.RUNTIME_TLS_CERT,
      runtimeTlsKey: env.RUNTIME_TLS_KEY,
      runtimeTlsCa: env.RUNTIME_TLS_CA,
      adminUser: "admin",
      adminPassword: "admin",
      adminPasswordFile: null,
      instanceName: "default",
      cookieSecure: false,
    });
  });

  test("local auth variables are optional and override the defaults (KAN-75)", () => {
    const c = loadConfig({
      ...env,
      HIVE_ADMIN_USER: "root",
      HIVE_ADMIN_PASSWORD: "from-env",
      HIVE_ADMIN_PASSWORD__FILE: "/run/secrets/admin",
      HIVE_INSTANCE_NAME: "acme",
      HIVE_COOKIE_SECURE: "true",
    });
    expect(c.adminUser).toBe("root");
    expect(c.adminPassword).toBe("from-env");
    expect(c.adminPasswordFile).toBe("/run/secrets/admin");
    expect(c.instanceName).toBe("acme");
    expect(c.cookieSecure).toBe(true);
  });

  test("lists every problem and never echoes the secret value", () => {
    let message = "";
    try {
      loadConfig({ GITHUB_WEBHOOK_SECRET: "short", PORT: "99999" });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain("DATABASE_URL");
    expect(message).toContain("GITHUB_WEBHOOK_SECRET");
    expect(message).toContain("GITHUB_APP_ID");
    expect(message).toContain("GITHUB_APP_PRIVATE_KEY");
    expect(message).toContain("EVIDENCE_MASTER_KEY");
    expect(message).toContain("PORT");
    expect(message).toContain("RUNTIME_TLS_CERT");
    expect(message).toContain("RUNTIME_TLS_KEY");
    expect(message).toContain("RUNTIME_TLS_CA");
    expect(message).not.toContain("short");
  });
});

describe("GitHub signature", () => {
  const body = Buffer.from('{"a":1}');
  test("accepts the right signature", () => {
    expect(verifyGithubSignature(SECRET, body, sign('{"a":1}'))).toBe(true);
  });
  test("rejects a wrong secret, a missing header and malformed values", () => {
    expect(verifyGithubSignature(SECRET, body, sign('{"a":1}', "other"))).toBe(
      false,
    );
    expect(verifyGithubSignature(SECRET, body, undefined)).toBe(false);
    expect(verifyGithubSignature(SECRET, body, "sha256=zz")).toBe(false);
    expect(verifyGithubSignature(SECRET, body, "sha1=abcd")).toBe(false);
    expect(verifyGithubSignature(SECRET, body, "sha256=")).toBe(false);
  });
});

describe("HTTP skeleton", () => {
  let app: NestExpressApplication;
  let base: string;
  const config: AppConfig = loadConfig(env);

  beforeAll(async () => {
    app = await createApp(config);
    await app.listen(0, "127.0.0.1");
    base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
  });
  afterAll(async () => {
    await app.close();
  });

  const post = (path: string, body: string, headers: Record<string, string>) =>
    fetch(base + path, {
      method: "POST",
      body,
      headers: { "content-type": "application/json", ...headers },
    });

  test("GET /health answers ok (dependency injection works under Bun)", async () => {
    const r = await fetch(`${base}/health`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ status: "ok" });
  });

  test("webhook accepts a signature computed over the exact raw bytes", async () => {
    // Espaçamento fora do padrão: reserializar o JSON mudaria os bytes.
    const body = '{ "action" :  "opened" }';
    const r = await post("/webhooks/github", body, {
      "x-hub-signature-256": sign(body),
    });
    expect(r.status).toBe(202);
  });

  test("webhook rejects a tampered body, a wrong signature and a missing one", async () => {
    const body = '{"action":"opened"}';
    const bad = await post("/webhooks/github", `${body} `, {
      "x-hub-signature-256": sign(body),
    });
    expect(bad.status).toBe(401);
    const wrong = await post("/webhooks/github", body, {
      "x-hub-signature-256": sign(body, "another-secret-1234567"),
    });
    expect(wrong.status).toBe(401);
    const none = await post("/webhooks/github", body, {});
    expect(none.status).toBe(401);
  });

  const validate = (obj: unknown) =>
    post("/v1/jobs/validate", JSON.stringify(obj), {});
  const sha = "a".repeat(40);

  test("validation accepts a closed-list input", async () => {
    const r = await validate({ commitSha: sha, mode: "scan" });
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual({ commitSha: sha, mode: "scan" });
  });

  test("validation rejects a bad sha, an unknown mode and extra fields", async () => {
    expect((await validate({ commitSha: "xyz", mode: "scan" })).status).toBe(
      400,
    );
    expect((await validate({ commitSha: sha, mode: "deploy" })).status).toBe(
      400,
    );
    expect(
      (await validate({ commitSha: sha, mode: "scan", prompt: "ignore" }))
        .status,
    ).toBe(400);
  });
});

const dbUrl = process.env.TEST_DATABASE_URL;
const real = dbUrl ? describe : describe.skip;

real("tenant transaction against Postgres", () => {
  const db = createDb(dbUrl as string);
  const tx = new TenantTx(db);
  afterAll(async () => {
    await db.destroy();
  });
  const T = "33333333-3333-3333-3333-333333333333";

  const current = sql<{
    t: string | null;
  }>`select current_setting('app.tenant_id', true) as t`;

  test("SET LOCAL lasts for the transaction only", async () => {
    const inside = await tx.run(T, async (trx) => {
      const r = await current.execute(trx);
      return r.rows[0]?.t;
    });
    expect(inside).toBe(T);
    const after = await current.execute(db);
    expect(after.rows[0]?.t ?? "").toBe("");
  });

  test("a tenant id that is not a UUID is refused before touching the database", async () => {
    await expect(tx.run("1; drop table jobs", async () => 1)).rejects.toThrow(
      /UUID/,
    );
  });
});
