// KAN-52: pedido, aprovação e leitura de estado do break-glass, com a trilha
// de auditoria de cada passo (RF-AUD-02). Toda consulta filtra tenant_id
// explicitamente, mesmo o que a RLS (0008) já devolveria sozinha — a mesma
// lição do kill switch (KAN-50): a role de dev/CI tem BYPASSRLS, então uma
// consulta sem filtro próprio não é isolada de fato nesse ambiente.
import type { Transaction } from "kysely";
import { appendAudit } from "../audit/audit.repository";
import type { Database } from "../database/database";
import {
  type BreakGlassRequest,
  type BreakGlassStatus,
  assertCanApprove,
  breakGlassStatus,
} from "./break-glass";

export interface BreakGlassContext {
  tenantId: string;
}

export interface RequestInput {
  requestedBy: string;
  reason: string;
  ttlMs: number;
}

export interface StoredRequest extends BreakGlassRequest {
  id: string;
  tenantId: string;
  reason: string;
  requestedAt: Date;
}

interface RequestRow {
  id: string;
  tenant_id: string;
  requested_by: string;
  reason: string;
  requested_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
}

const toRequest = (r: RequestRow): StoredRequest => ({
  id: r.id,
  tenantId: r.tenant_id,
  requestedBy: r.requested_by,
  reason: r.reason,
  requestedAt: r.requested_at,
  expiresAt: r.expires_at,
  revokedAt: r.revoked_at,
});

/** Abre o pedido de acesso excepcional, com motivo e prazo obrigatórios. */
export async function requestBreakGlass(
  tx: Transaction<Database>,
  ctx: BreakGlassContext,
  input: RequestInput,
): Promise<StoredRequest> {
  if (!input.reason.trim()) {
    throw new Error("reason is required to request break-glass access");
  }
  if (input.ttlMs <= 0) {
    throw new Error("ttlMs must be positive");
  }
  const requestedAt = new Date();
  const expiresAt = new Date(requestedAt.getTime() + input.ttlMs);
  const row = await tx
    .insertInto("break_glass_requests")
    .values({
      tenant_id: ctx.tenantId,
      requested_by: input.requestedBy,
      reason: input.reason,
      requested_at: requestedAt,
      expires_at: expiresAt,
      revoked_at: null,
    })
    .returningAll()
    .executeTakeFirstOrThrow();

  const stored = toRequest(row as RequestRow);
  await appendAudit(
    tx,
    { tenantId: ctx.tenantId },
    {
      actor_type: "operator",
      actor_id: input.requestedBy,
      action: "break_glass.request",
      target: stored.id,
      params: { reason: input.reason, expires_at: expiresAt.toISOString() },
    },
  );
  return stored;
}

async function loadRequest(
  tx: Transaction<Database>,
  ctx: BreakGlassContext,
  requestId: string,
): Promise<RequestRow> {
  const row = await tx
    .selectFrom("break_glass_requests")
    .selectAll()
    .where("tenant_id", "=", ctx.tenantId)
    .where("id", "=", requestId)
    .executeTakeFirst();
  if (!row) throw new Error(`break-glass request not found: ${requestId}`);
  return row as RequestRow;
}

async function approverIds(
  tx: Transaction<Database>,
  requestId: string,
): Promise<string[]> {
  const rows = await tx
    .selectFrom("break_glass_approvals")
    .select("approver_id")
    .where("request_id", "=", requestId)
    .execute();
  return rows.map((r) => r.approver_id);
}

/**
 * Registra a aprovação de uma pessoa. O solicitante nunca pode aprovar o
 * próprio pedido; aprovar duas vezes com a mesma pessoa é bloqueado pela
 * chave primária de `break_glass_approvals` (idempotente aqui: a segunda
 * chamada da mesma pessoa não conta de novo nem dá erro de duplicidade).
 */
export async function approveBreakGlass(
  tx: Transaction<Database>,
  ctx: BreakGlassContext,
  input: { requestId: string; approverId: string },
): Promise<BreakGlassStatus> {
  const row = await loadRequest(tx, ctx, input.requestId);
  assertCanApprove(row.requested_by, input.approverId);

  await tx
    .insertInto("break_glass_approvals")
    .values({ request_id: input.requestId, approver_id: input.approverId })
    .onConflict((oc) => oc.columns(["request_id", "approver_id"]).doNothing())
    .execute();

  await appendAudit(
    tx,
    { tenantId: ctx.tenantId },
    {
      actor_type: "operator",
      actor_id: input.approverId,
      action: "break_glass.approve",
      target: input.requestId,
    },
  );

  const approvers = await approverIds(tx, input.requestId);
  return breakGlassStatus(toRequest(row), approvers, new Date());
}

/** Revoga o pedido antes do prazo — não há como "reabrir" depois disso. */
export async function revokeBreakGlass(
  tx: Transaction<Database>,
  ctx: BreakGlassContext,
  input: { requestId: string; revokedBy: string },
): Promise<void> {
  await loadRequest(tx, ctx, input.requestId);
  await tx
    .updateTable("break_glass_requests")
    .set({ revoked_at: new Date() })
    .where("tenant_id", "=", ctx.tenantId)
    .where("id", "=", input.requestId)
    .execute();
  await appendAudit(
    tx,
    { tenantId: ctx.tenantId },
    {
      actor_type: "operator",
      actor_id: input.revokedBy,
      action: "break_glass.revoke",
      target: input.requestId,
    },
  );
}

/** Estado atual do pedido — a checagem que qualquer leitura de evidência usaria. */
export async function breakGlassState(
  tx: Transaction<Database>,
  ctx: BreakGlassContext,
  requestId: string,
): Promise<{ request: StoredRequest; status: BreakGlassStatus }> {
  const row = await loadRequest(tx, ctx, requestId);
  const approvers = await approverIds(tx, requestId);
  const request = toRequest(row);
  return { request, status: breakGlassStatus(request, approvers, new Date()) };
}
