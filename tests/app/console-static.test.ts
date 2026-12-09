import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import {
  createApp,
  defaultConsoleDist,
  isApiPath,
} from "../../src/app/bootstrap";
import type { AppConfig } from "../../src/app/config/config";

// KAN-16: a API serve o build do console na mesma origem. Sem banco: nenhuma
// das respostas abaixo pode depender dele.
const config: AppConfig = {
  port: 0,
  databaseUrl: "postgres://u:p@127.0.0.1:1/x",
  githubEnabled: false,
  githubWebhookSecret: null,
  githubAppId: null,
  githubAppPrivateKey: null,
  evidenceMasterKey: "0".repeat(64),
  runtimeGrpcEnabled: false,
  runtimePort: 50051,
  runtimeTlsCert: null,
  runtimeTlsKey: null,
  runtimeTlsCa: null,
  projectsDir: "/projects",
  adminUser: "admin",
  adminPassword: "admin",
  adminPasswordFile: null,
  instanceName: "default",
  cookieSecure: false,
  githubEnabled: true,
  runtimeGrpcEnabled: true,
  projectsDir: "/projects",
  creditsEnabled: false,
};

const INDEX = "<!doctype html><title>console</title>";
const ASSET = "console.log('asset');";

async function listen(dist: string | null) {
  const app = await createApp(config, dist);
  await app.listen(0, "127.0.0.1");
  return { app, base: (await app.getUrl()).replace("[::1]", "127.0.0.1") };
}

describe("console static build served by the API", () => {
  let app: NestExpressApplication;
  let base: string;

  beforeAll(async () => {
    const dist = mkdtempSync(join(tmpdir(), "hive-console-"));
    mkdirSync(join(dist, "assets"));
    writeFileSync(join(dist, "index.html"), INDEX);
    writeFileSync(join(dist, "assets", "app.js"), ASSET);
    ({ app, base } = await listen(dist));
  });
  afterAll(async () => {
    await app.close();
  });

  test("serves index.html at / and for client routes on reload", async () => {
    for (const path of ["/", "/jobs/123/findings", "/login?next=%2Frepos"]) {
      const r = await fetch(`${base}${path}`);
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toContain("text/html");
      expect(await r.text()).toBe(INDEX);
    }
  });

  test("serves existing static files", async () => {
    const r = await fetch(`${base}/assets/app.js`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("javascript");
    expect(await r.text()).toBe(ASSET);
  });

  test("a missing file with an extension is a 404, not index.html", async () => {
    const r = await fetch(`${base}/assets/missing.js`);
    expect(r.status).toBe(404);
    expect(await r.text()).not.toBe(INDEX);
  });

  test("API prefixes never fall back to index.html", async () => {
    const me = await fetch(`${base}/api/v1/me`);
    expect(me.status).toBe(401);
    expect(((await me.json()) as { error: { code: string } }).error.code).toBe(
      "unauthenticated",
    );
    for (const path of [
      "/api/v1/unknown",
      "/auth/unknown",
      "/v1/unknown",
      "/webhooks/unknown",
      "/health/unknown",
    ]) {
      const r = await fetch(`${base}${path}`);
      expect(r.status).toBe(404);
      expect(await r.text()).not.toBe(INDEX);
    }
  });

  test("non-GET requests to client routes are not answered with index.html", async () => {
    const r = await fetch(`${base}/jobs/123`, { method: "POST" });
    expect(r.status).toBe(404);
  });

  test("path traversal does not leave the build directory", async () => {
    const r = await fetch(`${base}/assets/..%2f..%2f..%2fetc%2fpasswd`);
    expect(await r.text()).not.toContain("root:");
  });
});

describe("console static build disabled", () => {
  test("without the directory nothing is served at /", async () => {
    const missing = join(tmpdir(), "hive-console-missing-dir");
    const { app, base } = await listen(missing);
    try {
      const r = await fetch(`${base}/jobs/123`);
      expect(r.status).toBe(404);
    } finally {
      await app.close();
    }
  });

  test("helpers: API prefixes and HIVE_CONSOLE_DIST", () => {
    expect(isApiPath("/api/v1/me")).toBe(true);
    expect(isApiPath("/auth")).toBe(true);
    expect(isApiPath("/health")).toBe(true);
    expect(isApiPath("/v1/jobs/validate")).toBe(true);
    expect(isApiPath("/webhooks/github")).toBe(true);
    expect(isApiPath("/apis")).toBe(false);
    expect(isApiPath("/jobs/1")).toBe(false);
    expect(defaultConsoleDist({ HIVE_CONSOLE_DIST: "/srv/console" })).toBe(
      "/srv/console",
    );
    expect(defaultConsoleDist({})).toMatch(/apps\/console\/dist$/);
  });
});
