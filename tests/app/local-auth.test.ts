import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { SQL } from "bun";
import type { Kysely } from "kysely";
import {
  LocalAuthService,
  bootstrapLocalAuth,
  resetPasswordFromCli,
  resolveInitialAdminPassword,
} from "../../src/app/auth/local-auth.service";
import {
  MIN_PASSWORD_LENGTH,
  checkPasswordPolicy,
  trimSecretFile,
} from "../../src/app/auth/password";
import {
  buildExpiredCsrfCookie,
  parseCookieHeader,
} from "../../src/app/auth/session";
import { createApp } from "../../src/app/bootstrap";
import type { AppConfig } from "../../src/app/config/config";
import { type Database, TenantTx } from "../../src/app/database/database";
import {
  appRoleUrl,
  createAppDb,
  resetSchemaWithAppRole,
} from "../helpers/rls-role";

// KAN-75: autenticação local por usuário e senha (modelo Grafana).

const baseConfig = (databaseUrl: string): AppConfig => ({
  port: 0,
  databaseUrl,
  githubEnabled: true,
  githubWebhookSecret: "test-webhook-secret-123456",
  githubAppId: "1",
  githubAppPrivateKey: "-----BEGIN PRIVATE KEY-----",
  evidenceMasterKey: "0".repeat(64),
  runtimeGrpcEnabled: true,
  runtimePort: 50051,
  runtimeTlsCert: "/tls/api.pem",
  runtimeTlsKey: "/tls/api-key.pem",
  runtimeTlsCa: "/tls/ca.pem",
  projectsDir: "/projects",
  adminUser: "admin",
  adminPassword: "admin",
  adminPasswordFile: null,
  instanceName: "default",
  cookieSecure: false,
  creditsEnabled: false,
});

const secretFile = (content: string) => {
  const path = join(mkdtempSync(join(tmpdir(), "hive-admin-")), "password");
  writeFileSync(path, content);
  return path;
};

describe("password policy (KAN-75)", () => {
  test("requires at least 12 characters, counted as characters", () => {
    expect(checkPasswordPolicy("a".repeat(MIN_PASSWORD_LENGTH - 1), "u")).toBe(
      "too_short",
    );
    expect(checkPasswordPolicy("a".repeat(MIN_PASSWORD_LENGTH), "u")).toBe(
      null,
    );
    // 11 emojis = 22 unidades UTF-16, mas 11 caracteres.
    expect(checkPasswordPolicy("🐝".repeat(11), "u")).toBe("too_short");
  });

  test("refuses the username (any case) and the default password", () => {
    expect(checkPasswordPolicy("operator-alice", "Operator-Alice")).toBe(
      "equals_username",
    );
    expect(checkPasswordPolicy("admin", "root")).toBe("too_short");
    expect(checkPasswordPolicy("correct horse battery", "alice")).toBe(null);
  });

  test("the password file keeps inner spaces and drops only the trailing ones", () => {
    expect(trimSecretFile("my secret pass \n\n")).toBe("my secret pass");
    expect(trimSecretFile("  lead\r\n")).toBe("  lead");
  });

  test("HIVE_ADMIN_PASSWORD__FILE wins over HIVE_ADMIN_PASSWORD", () => {
    const file = secretFile("from-file-password\n");
    expect(
      resolveInitialAdminPassword({
        adminPassword: "from-env",
        adminPasswordFile: file,
      }),
    ).toBe("from-file-password");
    expect(
      resolveInitialAdminPassword({
        adminPassword: "from-env",
        adminPasswordFile: null,
      }),
    ).toBe("from-env");
  });
});

describe("cookie header parsing (KAN-75)", () => {
  test("reads name=value pairs separated by semicolons", () => {
    const c = parseCookieHeader("hive_session=abc; hive_csrf=def;other=1");
    expect(c.get("hive_session")).toBe("abc");
    expect(c.get("hive_csrf")).toBe("def");
    expect(c.get("other")).toBe("1");
  });

  test("handles missing headers, junk, quotes and repeated names", () => {
    expect(parseCookieHeader(undefined).size).toBe(0);
    expect(parseCookieHeader("").size).toBe(0);
    const c = parseCookieHeader(
      'novalue; =x; bad name=1; a="quoted"; a=second; b=%41; c=%E0%A4%A',
    );
    expect(c.has("novalue")).toBe(false);
    expect(c.has("bad name")).toBe(false);
    expect(c.get("a")).toBe("quoted");
    expect(c.get("b")).toBe("A");
    expect(c.get("c")).toBe("%E0%A4%A");
  });

  test("the expired CSRF cookie clears it with Max-Age=0", () => {
    const cookie = buildExpiredCsrfCookie({ secure: false });
    expect(cookie.startsWith("hive_csrf=;")).toBe(true);
    expect(cookie).toContain("Max-Age=0");
  });
});

describe("auth routes without a session (KAN-75)", () => {
  let app: NestExpressApplication;
  let base: string;

  beforeAll(async () => {
    // Banco inexistente: estas respostas não podem depender dele.
    app = await createApp(baseConfig("postgres://u:p@127.0.0.1:1/x"));
    await app.listen(0, "127.0.0.1");
    base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
  });
  afterAll(async () => {
    await app.close();
  });

  test("GET /api/v1/me without a cookie is 401 unauthenticated with security headers", async () => {
    const r = await fetch(`${base}/api/v1/me`);
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({
      error: { code: "unauthenticated", message: "authentication required" },
    });
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("referrer-policy")).toBe("same-origin");
    expect(r.headers.get("cache-control")).toBe("no-store");
  });

  test("logout without the CSRF header is 403 csrf_mismatch", async () => {
    const r = await fetch(`${base}/auth/logout`, {
      method: "POST",
      headers: { cookie: "hive_csrf=abc" },
    });
    expect(r.status).toBe(403);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe(
      "csrf_mismatch",
    );
  });

  test("login with a malformed body is 400 in the standard error format", async () => {
    const r = await fetch(`${base}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "admin", password: 1, extra: true }),
    });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe(
      "invalid_request",
    );
  });

  test("old routes keep their behavior and headers", async () => {
    const r = await fetch(`${base}/health`);
    expect(await r.json()).toEqual({ status: "ok" });
    expect(r.headers.get("cache-control")).toBeNull();
  });
});

describe("admin-reset-password script (KAN-75)", () => {
  test("refuses the password as a command-line argument", async () => {
    const proc = Bun.spawn(
      [
        "bun",
        "scripts/admin-reset-password.ts",
        "--user",
        "admin",
        "--password",
        "x",
      ],
      {
        env: { ...process.env, DATABASE_URL: "postgres://u:p@127.0.0.1:1/x" },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    expect(await proc.exited).toBe(2);
    expect(await new Response(proc.stderr).text()).toContain(
      "refusing --password",
    );
  });
});

// ---------------------------------------------------------------------------
// Com banco real
// ---------------------------------------------------------------------------

const url = process.env.TEST_DATABASE_URL;
const safe = url !== undefined && /\/[^/?]*test[^/?]*(\?|$)/.test(url);
const real = safe ? describe : describe.skip;

/** Captura tudo que a aplicação escreve em stdout/stderr/console. */
function captureOutput() {
  const lines: string[] = [];
  const out = process.stdout.write.bind(process.stdout);
  const err = process.stderr.write.bind(process.stderr);
  const { log, warn, error, info } = console;
  const grab = (chunk: unknown) => {
    lines.push(String(chunk));
    return true;
  };
  process.stdout.write = grab as typeof process.stdout.write;
  process.stderr.write = grab as typeof process.stderr.write;
  const grabConsole = (...a: unknown[]) => {
    lines.push(a.map(String).join(" "));
  };
  Object.assign(console, {
    log: grabConsole,
    warn: grabConsole,
    error: grabConsole,
    info: grabConsole,
  });
  return {
    text: () => lines.join("\n"),
    restore: () => {
      process.stdout.write = out;
      process.stderr.write = err;
      Object.assign(console, { log, warn, error, info });
    },
  };
}

real("local auth bootstrap against Postgres (KAN-75)", () => {
  let appDb: Kysely<Database>;
  let tx: TenantTx;

  const fresh = async () => {
    await appDb?.destroy();
    await resetSchemaWithAppRole(url as string);
    appDb = createAppDb(url as string);
    tx = new TenantTx(appDb);
  };
  const adminRow = () =>
    appDb
      .selectFrom("users")
      .selectAll()
      .where("login", "=", "admin")
      .executeTakeFirstOrThrow();

  afterAll(async () => {
    await appDb?.destroy();
  });

  test("first start creates the instance tenant and the admin with the configured password", async () => {
    await fresh();
    const config = baseConfig("unused");
    config.adminPassword = "first-start-password";
    config.instanceName = "acme";
    const r = await bootstrapLocalAuth(appDb, tx, config);
    expect(r.createdAdmin).toBe(true);

    const tenants = await appDb.selectFrom("tenants").selectAll().execute();
    expect(tenants.map((t) => t.name)).toEqual(["acme"]);
    expect(r.tenantId).toBe(tenants[0]?.id as string);

    const admin = await adminRow();
    expect(admin.role).toBe("admin");
    expect(admin.must_change_password).toBe(true);
    expect(admin.github_id).toBeNull();
    expect(
      await Bun.password.verify(
        "first-start-password",
        admin.password_hash as string,
      ),
    ).toBe(true);
  });

  test("a second start with another password in the variable changes nothing", async () => {
    const config = baseConfig("unused");
    config.adminPassword = "another-password-now";
    const r = await bootstrapLocalAuth(appDb, tx, config);
    expect(r.createdAdmin).toBe(false);
    const admin = await adminRow();
    expect(
      await Bun.password.verify(
        "first-start-password",
        admin.password_hash as string,
      ),
    ).toBe(true);
    const tenants = await appDb.selectFrom("tenants").selectAll().execute();
    expect(tenants).toHaveLength(1);
  });

  test("HIVE_ADMIN_PASSWORD__FILE takes precedence on first start", async () => {
    await fresh();
    const config = baseConfig("unused");
    config.adminPassword = "env-password-ignored";
    config.adminPasswordFile = secretFile("file-password-wins\n");
    await bootstrapLocalAuth(appDb, tx, config);
    const hash = (await adminRow()).password_hash as string;
    expect(await Bun.password.verify("file-password-wins", hash)).toBe(true);
    expect(await Bun.password.verify("env-password-ignored", hash)).toBe(false);
  });

  test("warns on every start while the admin keeps the default password", async () => {
    await fresh();
    for (let i = 0; i < 2; i++) {
      const cap = captureOutput();
      try {
        await bootstrapLocalAuth(appDb, tx, baseConfig("unused"));
      } finally {
        cap.restore();
      }
      expect(cap.text()).toContain(
        "admin user still uses the default password",
      );
    }
  });
});

real("local auth HTTP routes against Postgres (KAN-75)", () => {
  const ADMIN_PW = "Initial-Admin-Secret-41";
  const NEW_ADMIN_PW = "Rotated-Admin-Secret-42";
  const MEMBER_PW = "Member-Temp-Secret-43";
  const WRONG_PW = "Wrong-Guess-Secret-44";
  const CLI_PW = "Cli-Reset-Secret-45";
  const SECRETS = [ADMIN_PW, NEW_ADMIN_PW, MEMBER_PW, WRONG_PW, CLI_PW];

  let app: NestExpressApplication;
  let base: string;
  let raw: SQL;
  let cap: ReturnType<typeof captureOutput>;
  const transcript: string[] = [];

  interface Session {
    session: string;
    csrf: string;
  }
  interface Reply {
    status: number;
    body: unknown;
    headers: Headers;
    setCookies: string[];
  }

  const call = async (
    method: string,
    path: string,
    opts: { body?: unknown; as?: Session; csrf?: string | null } = {},
  ): Promise<Reply> => {
    const headers: Record<string, string> = {
      "content-type": "application/json",
    };
    if (opts.as) {
      headers.cookie = `hive_session=${opts.as.session}; hive_csrf=${opts.as.csrf}`;
      const csrf = opts.csrf === undefined ? opts.as.csrf : opts.csrf;
      if (csrf !== null) headers["x-hive-csrf"] = csrf;
    }
    const r = await fetch(base + path, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
    const text = await r.text();
    const setCookies = r.headers.getSetCookie();
    transcript.push(text, JSON.stringify([...r.headers.entries()]));
    return {
      status: r.status,
      body: text ? JSON.parse(text) : null,
      headers: r.headers,
      setCookies,
    };
  };
  const code = (r: Reply) => (r.body as { error: { code: string } }).error.code;

  const login = async (username: string, password: string) => {
    const r = await call("POST", "/auth/login", {
      body: { username, password },
    });
    const jar = parseCookieHeader(
      r.setCookies.map((c) => c.split(";")[0]).join("; "),
    );
    return {
      r,
      s: {
        session: jar.get("hive_session") ?? "",
        csrf: jar.get("hive_csrf") ?? "",
      } as Session,
    };
  };

  let admin: Session;
  let memberId: string;

  beforeAll(async () => {
    await resetSchemaWithAppRole(url as string);
    raw = new SQL(url as string);
    cap = captureOutput();
    const config = baseConfig(appRoleUrl(url as string));
    config.adminPassword = ADMIN_PW;
    app = await createApp(config);
    await app.get(LocalAuthService).bootstrap();
    await app.listen(0, "127.0.0.1");
    base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
  });

  afterAll(async () => {
    await app?.close();
    cap?.restore();
    await raw?.close();
  });

  test("login sets both cookies; a wrong login never says whether the user exists", async () => {
    const { r, s } = await login("admin", ADMIN_PW);
    expect(r.status).toBe(200);
    expect((r.body as { user: unknown }).user).toEqual({
      id: expect.any(String),
      username: "admin",
      role: "admin",
      mustChangePassword: true,
    });
    const session = r.setCookies.find((c) => c.startsWith("hive_session="));
    const csrf = r.setCookies.find((c) => c.startsWith("hive_csrf="));
    expect(session).toContain("HttpOnly");
    expect(session).toContain("SameSite=Strict");
    expect(session).not.toContain("Secure");
    expect(csrf).not.toContain("HttpOnly");
    expect(r.headers.get("cache-control")).toBe("no-store");
    admin = s;

    const wrong = await call("POST", "/auth/login", {
      body: { username: "admin", password: WRONG_PW },
    });
    const ghost = await call("POST", "/auth/login", {
      body: { username: "ghost", password: WRONG_PW },
    });
    expect(wrong.status).toBe(401);
    expect(ghost.status).toBe(401);
    expect(wrong.body).toEqual(ghost.body);
    expect(code(wrong)).toBe("invalid_credentials");
  });

  test("the sixth failed attempt for the same user and IP within 15 minutes is 429", async () => {
    for (let i = 0; i < 5; i++) {
      const r = await call("POST", "/auth/login", {
        body: { username: "brute", password: WRONG_PW },
      });
      expect(r.status).toBe(401);
    }
    const sixth = await call("POST", "/auth/login", {
      body: { username: "brute", password: WRONG_PW },
    });
    expect(sixth.status).toBe(429);
    expect(code(sixth)).toBe("too_many_attempts");
    // Outro usuário no mesmo IP não é afetado.
    expect((await login("admin", ADMIN_PW)).r.status).toBe(200);
    // A janela passa: falhas com mais de 15 minutos deixam de contar.
    await raw`update login_attempts set created_at = now() - interval '16 minutes' where username = 'brute'`;
    const later = await call("POST", "/auth/login", {
      body: { username: "brute", password: WRONG_PW },
    });
    expect(later.status).toBe(401);
  });

  test("a mutation without x-hive-csrf is 403; with the right header it goes through", async () => {
    const body = {
      username: "alice",
      role: "member",
      temporaryPassword: MEMBER_PW,
    };
    const none = await call("POST", "/api/v1/users", {
      as: admin,
      body,
      csrf: null,
    });
    expect(none.status).toBe(403);
    expect(code(none)).toBe("csrf_mismatch");
    const bad = await call("POST", "/api/v1/users", {
      as: admin,
      body,
      csrf: "0".repeat(64),
    });
    expect(bad.status).toBe(403);

    const ok = await call("POST", "/api/v1/users", { as: admin, body });
    expect(ok.status).toBe(201);
    type Created = { user: { id: string; mustChangePassword: boolean } };
    const user = (ok.body as Created).user;
    expect(user.mustChangePassword).toBe(true);
    memberId = user.id;

    const dup = await call("POST", "/api/v1/users", { as: admin, body });
    expect(dup.status).toBe(409);
    expect(code(dup)).toBe("username_taken");
  });

  test("the user list never carries the password hash", async () => {
    const r = await call("GET", "/api/v1/users", { as: admin });
    expect(r.status).toBe(200);
    const users = (r.body as { users: Record<string, unknown>[] }).users;
    expect(users.map((u) => u.username).sort()).toEqual(["admin", "alice"]);
    expect(JSON.stringify(r.body)).not.toContain("argon2");
    for (const u of users) expect(u).not.toHaveProperty("password_hash");
  });

  test("a member on an admin route is 403; the last admin cannot demote or disable itself", async () => {
    const { r, s: member } = await login("alice", MEMBER_PW);
    expect(r.status).toBe(200);
    const list = await call("GET", "/api/v1/users", { as: member });
    expect(list.status).toBe(403);
    expect(code(list)).toBe("forbidden");
    const me = await call("GET", "/api/v1/me", { as: member });
    expect(me.body).toEqual({
      id: memberId,
      username: "alice",
      role: "member",
      mustChangePassword: true,
      defaultPasswordInUse: false,
    });

    const self = (await call("GET", "/api/v1/me", { as: admin })).body as {
      id: string;
    };
    const disable = await call("PATCH", `/api/v1/users/${self.id}`, {
      as: admin,
      body: { disabled: true },
    });
    expect(disable.status).toBe(409);
    expect(code(disable)).toBe("last_admin");
    const demote = await call("PATCH", `/api/v1/users/${self.id}`, {
      as: admin,
      body: { role: "member" },
    });
    expect(demote.status).toBe(409);

    // Desativar o member derruba a sessão dele e impede novo login.
    const off = await call("PATCH", `/api/v1/users/${memberId}`, {
      as: admin,
      body: { disabled: true },
    });
    expect(off.status).toBe(200);
    expect((await call("GET", "/api/v1/me", { as: member })).status).toBe(401);
    const again = await login("alice", MEMBER_PW);
    expect(again.r.status).toBe(401);
    expect(code(again.r)).toBe("invalid_credentials");
  });

  test("password change applies the policy, revokes the other sessions and clears mustChangePassword", async () => {
    const other = (await login("admin", ADMIN_PW)).s;

    const short = await call("POST", "/api/v1/me/password", {
      as: admin,
      body: { currentPassword: ADMIN_PW, newPassword: "short" },
    });
    expect(short.status).toBe(400);
    expect(code(short)).toBe("weak_password");
    const defaultPw = await call("POST", "/api/v1/me/password", {
      as: admin,
      body: { currentPassword: ADMIN_PW, newPassword: "admin" },
    });
    expect(code(defaultPw)).toBe("weak_password");
    const wrongCurrent = await call("POST", "/api/v1/me/password", {
      as: admin,
      body: { currentPassword: WRONG_PW, newPassword: NEW_ADMIN_PW },
    });
    expect(wrongCurrent.status).toBe(400);
    expect(code(wrongCurrent)).toBe("invalid_current_password");

    const ok = await call("POST", "/api/v1/me/password", {
      as: admin,
      body: { currentPassword: ADMIN_PW, newPassword: NEW_ADMIN_PW },
    });
    expect(ok.status).toBe(204);

    expect((await call("GET", "/api/v1/me", { as: other })).status).toBe(401);
    const me = await call("GET", "/api/v1/me", { as: admin });
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({
      mustChangePassword: false,
      defaultPasswordInUse: false,
    });
    expect((await login("admin", NEW_ADMIN_PW)).r.status).toBe(200);
  });

  test("logout revokes the session and expires both cookies", async () => {
    const { s } = await login("admin", NEW_ADMIN_PW);
    const r = await call("POST", "/auth/logout", { as: s });
    expect(r.status).toBe(204);
    expect(r.setCookies).toHaveLength(2);
    for (const c of r.setCookies) expect(c).toContain("Max-Age=0");
    expect((await call("GET", "/api/v1/me", { as: s })).status).toBe(401);
  });

  test("the CLI reset sets a new password, requires a change and revokes every session", async () => {
    const db = createAppDb(url as string);
    const tx = new TenantTx(db);
    try {
      await resetPasswordFromCli(db, tx, "admin", CLI_PW);
      await expect(
        resetPasswordFromCli(db, tx, "admin", "short"),
      ).rejects.toThrow(/at least 12/);
      await expect(
        resetPasswordFromCli(db, tx, "nobody", CLI_PW),
      ).rejects.toThrow(/not found/);
    } finally {
      await db.destroy();
    }
    expect((await call("GET", "/api/v1/me", { as: admin })).status).toBe(401);
    const { r } = await login("admin", CLI_PW);
    expect(r.status).toBe(200);
    const user = (r.body as { user: { mustChangePassword: boolean } }).user;
    expect(user.mustChangePassword).toBe(true);
  });

  test("the audit trail records the actions, and no response, log or audit row has a password", async () => {
    const rows = await raw`
      select actor_type, actor_id, action, params::text as params, result::text as result
      from audit_events order by seq`;
    const actions = rows.map((r: { action: string }) => r.action);
    for (const a of [
      "create_initial_admin",
      "login",
      "login_failed",
      "logout",
      "change_password",
      "create_user",
      "update_user",
      "reset_password",
    ]) {
      expect(actions).toContain(a);
    }
    const failed = rows.find(
      (r: { action: string }) => r.action === "login_failed",
    ) as { actor_type: string; params: string };
    expect(failed.actor_type).toBe("user");
    expect(JSON.parse(failed.params)).toMatchObject({ username: "admin" });
    expect(JSON.parse(failed.params).ip).toEqual(expect.any(String));
    const logins = rows.filter(
      (r: { action: string }) => r.action === "login",
    ) as { actor_type: string; actor_id: string }[];
    expect(logins.every((r) => r.actor_type === "user" && r.actor_id)).toBe(
      true,
    );

    const audit = JSON.stringify(rows);
    const logs = cap.text();
    const responses = transcript.join("\n");
    for (const secret of SECRETS) {
      expect(audit).not.toContain(secret);
      expect(logs).not.toContain(secret);
      expect(responses).not.toContain(secret);
    }
  });
});
