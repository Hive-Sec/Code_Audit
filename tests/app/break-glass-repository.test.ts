import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import type { Kysely } from "kysely";
import { auditTrail } from "../../src/app/audit/audit.repository";
import { SelfApprovalNotAllowed } from "../../src/app/breakglass/break-glass";
import {
  approveBreakGlass,
  breakGlassState,
  requestBreakGlass,
  revokeBreakGlass,
} from "../../src/app/breakglass/break-glass.repository";
import {
  type Database,
  TenantTx,
  createDb,
} from "../../src/app/database/database";
import { createAppDb, resetSchemaWithAppRole } from "../helpers/rls-role";

// KAN-52: pedido, aprovação dupla, prazo e trilha de auditoria.

const url = process.env.TEST_DATABASE_URL;
const safe = url !== undefined && /\/[^/?]*test[^/?]*(\?|$)/.test(url);
const real = safe ? describe : describe.skip;

const uuid = () => crypto.randomUUID();

real("break-glass persistence (KAN-52)", () => {
  const tenant = uuid();
  const other = uuid();
  const requester = uuid();
  const approverA = uuid();
  const approverB = uuid();
  let admin: Kysely<Database>;
  let raw: SQL;
  let tx: TenantTx;

  beforeAll(async () => {
    await resetSchemaWithAppRole(url as string);
    raw = new SQL(url as string);

    admin = createDb(url as string);
    await admin
      .insertInto("tenants")
      .values([
        { id: tenant, name: "a", status: "active", key_ref: null, quotas: {} },
        { id: other, name: "b", status: "active", key_ref: null, quotas: {} },
      ])
      .execute();
    tx = new TenantTx(createAppDb(url as string));
  });

  afterAll(async () => {
    await admin.destroy();
    await raw.close();
  });

  test("a fresh request is pending until two distinct approvals arrive", async () => {
    const request = await tx.run(tenant, (t) =>
      requestBreakGlass(
        t,
        { tenantId: tenant },
        {
          requestedBy: requester,
          reason: "investigar incidente relatado pelo cliente",
          ttlMs: 60 * 60_000,
        },
      ),
    );

    expect(
      (
        await tx.run(tenant, (t) =>
          breakGlassState(t, { tenantId: tenant }, request.id),
        )
      ).status,
    ).toBe("pending");

    await tx.run(tenant, (t) =>
      approveBreakGlass(
        t,
        { tenantId: tenant },
        {
          requestId: request.id,
          approverId: approverA,
        },
      ),
    );
    expect(
      (
        await tx.run(tenant, (t) =>
          breakGlassState(t, { tenantId: tenant }, request.id),
        )
      ).status,
    ).toBe("pending");

    const statusAfterSecond = await tx.run(tenant, (t) =>
      approveBreakGlass(
        t,
        { tenantId: tenant },
        {
          requestId: request.id,
          approverId: approverB,
        },
      ),
    );
    expect(statusAfterSecond).toBe("active");

    const trail = await tx.run(tenant, (t) =>
      auditTrail(t, { tenantId: tenant }),
    );
    expect(trail.map((e) => e.action)).toEqual([
      "break_glass.request",
      "break_glass.approve",
      "break_glass.approve",
    ]);
  });

  test("the requester cannot approve their own request", async () => {
    const request = await tx.run(tenant, (t) =>
      requestBreakGlass(
        t,
        { tenantId: tenant },
        {
          requestedBy: requester,
          reason: "segunda tentativa",
          ttlMs: 60_000,
        },
      ),
    );
    await expect(
      tx.run(tenant, (t) =>
        approveBreakGlass(
          t,
          { tenantId: tenant },
          {
            requestId: request.id,
            approverId: requester,
          },
        ),
      ),
    ).rejects.toThrow(SelfApprovalNotAllowed);
  });

  test("the same approver twice still counts as only one", async () => {
    const request = await tx.run(tenant, (t) =>
      requestBreakGlass(
        t,
        { tenantId: tenant },
        {
          requestedBy: requester,
          reason: "terceira tentativa",
          ttlMs: 60_000,
        },
      ),
    );
    await tx.run(tenant, (t) =>
      approveBreakGlass(
        t,
        { tenantId: tenant },
        {
          requestId: request.id,
          approverId: approverA,
        },
      ),
    );
    const status = await tx.run(tenant, (t) =>
      approveBreakGlass(
        t,
        { tenantId: tenant },
        {
          requestId: request.id,
          approverId: approverA,
        },
      ),
    );
    expect(status).toBe("pending");
  });

  test("expires at the deadline even fully approved", async () => {
    const request = await tx.run(tenant, (t) =>
      requestBreakGlass(
        t,
        { tenantId: tenant },
        {
          requestedBy: requester,
          reason: "janela curta",
          ttlMs: 1,
        },
      ),
    );
    await tx.run(tenant, (t) =>
      approveBreakGlass(
        t,
        { tenantId: tenant },
        {
          requestId: request.id,
          approverId: approverA,
        },
      ),
    );
    await tx.run(tenant, (t) =>
      approveBreakGlass(
        t,
        { tenantId: tenant },
        {
          requestId: request.id,
          approverId: approverB,
        },
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(
      (
        await tx.run(tenant, (t) =>
          breakGlassState(t, { tenantId: tenant }, request.id),
        )
      ).status,
    ).toBe("expired");
  });

  test("revoking before the deadline ends access for good", async () => {
    const request = await tx.run(tenant, (t) =>
      requestBreakGlass(
        t,
        { tenantId: tenant },
        {
          requestedBy: requester,
          reason: "revogado antes do fim",
          ttlMs: 60 * 60_000,
        },
      ),
    );
    await tx.run(tenant, (t) =>
      approveBreakGlass(
        t,
        { tenantId: tenant },
        {
          requestId: request.id,
          approverId: approverA,
        },
      ),
    );
    await tx.run(tenant, (t) =>
      approveBreakGlass(
        t,
        { tenantId: tenant },
        {
          requestId: request.id,
          approverId: approverB,
        },
      ),
    );
    await tx.run(tenant, (t) =>
      revokeBreakGlass(
        t,
        { tenantId: tenant },
        {
          requestId: request.id,
          revokedBy: approverA,
        },
      ),
    );
    expect(
      (
        await tx.run(tenant, (t) =>
          breakGlassState(t, { tenantId: tenant }, request.id),
        )
      ).status,
    ).toBe("revoked");
  });

  test("another tenant never sees this request (RLS)", async () => {
    const request = await tx.run(tenant, (t) =>
      requestBreakGlass(
        t,
        { tenantId: tenant },
        {
          requestedBy: requester,
          reason: "isolamento",
          ttlMs: 60_000,
        },
      ),
    );
    await expect(
      tx.run(other, (t) => breakGlassState(t, { tenantId: other }, request.id)),
    ).rejects.toThrow("not found");
  });

  test("an empty reason or a non-positive ttl are refused", async () => {
    await expect(
      tx.run(tenant, (t) =>
        requestBreakGlass(
          t,
          { tenantId: tenant },
          {
            requestedBy: requester,
            reason: "   ",
            ttlMs: 60_000,
          },
        ),
      ),
    ).rejects.toThrow("reason is required");
    await expect(
      tx.run(tenant, (t) =>
        requestBreakGlass(
          t,
          { tenantId: tenant },
          {
            requestedBy: requester,
            reason: "motivo válido",
            ttlMs: 0,
          },
        ),
      ),
    ).rejects.toThrow("ttlMs must be positive");
  });
});
