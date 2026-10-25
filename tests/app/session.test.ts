import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import type { Kysely } from "kysely";
import { auditTrail } from "../../src/app/audit/audit.repository";
import {
  buildCsrfCookie,
  buildExpiredSessionCookie,
  buildSessionCookie,
  csrfTokensMatch,
  hashToken,
  isSessionActive,
  issueCsrfToken,
  issueOpaqueToken,
} from "../../src/app/auth/session";
import {
  createOperatorSession,
  revokeOperatorSession,
  validateOperatorSession,
} from "../../src/app/auth/session.repository";
import {
  type Database,
  TenantTx,
  createDb,
} from "../../src/app/database/database";
import { migrateUp } from "../../src/db/migrate";

// KAN-42: sessão opaca com expiração/revogação, cookies seguros, CSRF e
// login na trilha de auditoria.

describe("opaque session token (KAN-42)", () => {
  test("the token in clear is never the same as its persisted hash", () => {
    const { token, tokenHash } = issueOpaqueToken();
    expect(token).not.toBe(tokenHash);
    expect(tokenHash).toBe(hashToken(token));
  });

  test("two tokens are never equal (enough randomness to not collide in practice)", () => {
    const a = issueOpaqueToken();
    const b = issueOpaqueToken();
    expect(a.token).not.toBe(b.token);
  });

  test("a session is active only before expiry and while not revoked", () => {
    const now = new Date("2026-01-01T12:00:00Z");
    const active = {
      expiresAt: new Date("2026-01-01T13:00:00Z"),
      revokedAt: null,
    };
    const expired = {
      expiresAt: new Date("2026-01-01T11:00:00Z"),
      revokedAt: null,
    };
    const revoked = {
      expiresAt: new Date("2026-01-01T13:00:00Z"),
      revokedAt: now,
    };

    expect(isSessionActive(active, now)).toBe(true);
    expect(isSessionActive(expired, now)).toBe(false);
    expect(isSessionActive(revoked, now)).toBe(false);
  });
});

describe("session cookies (KAN-42)", () => {
  test("the session cookie is HttpOnly, SameSite=Strict and Secure", () => {
    const cookie = buildSessionCookie("abc123", { maxAgeMs: 3_600_000 });
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("Max-Age=3600");
  });

  test("secure can be turned off only for local http testing", () => {
    const cookie = buildSessionCookie("abc123", {
      maxAgeMs: 1000,
      secure: false,
    });
    expect(cookie).not.toContain("Secure");
  });

  test("the expired cookie clears the session with Max-Age=0", () => {
    expect(buildExpiredSessionCookie()).toContain("Max-Age=0");
  });
});

describe("CSRF double submit (KAN-42)", () => {
  test("the CSRF cookie is readable by JS (no HttpOnly), unlike the session cookie", () => {
    const cookie = buildCsrfCookie(issueCsrfToken());
    expect(cookie).not.toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
  });

  test("matches only when cookie and header carry the exact same token", () => {
    const token = issueCsrfToken();
    expect(csrfTokensMatch(token, token)).toBe(true);
    expect(csrfTokensMatch(token, issueCsrfToken())).toBe(false);
    expect(csrfTokensMatch(undefined, token)).toBe(false);
    expect(csrfTokensMatch(token, undefined)).toBe(false);
  });
});

const url = process.env.TEST_DATABASE_URL;
const safe = url !== undefined && /\/[^/?]*test[^/?]*(\?|$)/.test(url);
const real = safe ? describe : describe.skip;

const uuid = () => crypto.randomUUID();

real("operator session persistence (KAN-42)", () => {
  const tenant = uuid();
  const operator = uuid();
  let admin: Kysely<Database>;
  let raw: SQL;
  let tx: TenantTx;

  beforeAll(async () => {
    raw = new SQL(url as string);
    await raw`drop schema if exists public cascade`;
    await raw`create schema public`;
    await migrateUp(raw);

    admin = createDb(url as string);
    await admin
      .insertInto("tenants")
      .values([
        { id: tenant, name: "a", status: "active", key_ref: null, quotas: {} },
      ])
      .execute();
    tx = new TenantTx(admin);
  });

  afterAll(async () => {
    await admin.destroy();
    await raw.close();
  });

  test("login issues a token, validates it and records it on the tenant's audit trail", async () => {
    const { token } = await tx.run(tenant, (t) =>
      createOperatorSession(t, tenant, operator, 60_000),
    );

    const validated = await tx.run(tenant, (t) =>
      validateOperatorSession(t, token),
    );
    expect(validated).toBe(operator);

    const trail = await tx.run(tenant, (t) =>
      auditTrail(t, { tenantId: tenant }),
    );
    expect(
      trail.some((e) => e.action === "login" && e.actor_id === operator),
    ).toBe(true);
  });

  test("a wrong token never validates", async () => {
    const validated = await tx.run(tenant, (t) =>
      validateOperatorSession(t, "0".repeat(64)),
    );
    expect(validated).toBeNull();
  });

  test("revoking a session makes it invalid immediately, and revoking twice is a no-op", async () => {
    const { token } = await tx.run(tenant, (t) =>
      createOperatorSession(t, tenant, operator, 60_000),
    );
    expect(await tx.run(tenant, (t) => validateOperatorSession(t, token))).toBe(
      operator,
    );

    await tx.run(tenant, (t) => revokeOperatorSession(t, token));
    expect(
      await tx.run(tenant, (t) => validateOperatorSession(t, token)),
    ).toBeNull();

    await tx.run(tenant, (t) => revokeOperatorSession(t, token));
    expect(
      await tx.run(tenant, (t) => validateOperatorSession(t, token)),
    ).toBeNull();
  });

  test("an expired session no longer validates", async () => {
    const { token } = await tx.run(tenant, (t) =>
      createOperatorSession(t, tenant, operator, -1),
    );
    expect(
      await tx.run(tenant, (t) => validateOperatorSession(t, token)),
    ).toBeNull();
  });
});
