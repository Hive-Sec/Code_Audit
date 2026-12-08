/**
 * Persistência da sessão do operador (RF-AUT, KAN-42). O login é sempre no
 * contexto de um tenant (o console que o operador está acessando): a
 * trilha de auditoria (audit_events) exige tenant_id em toda linha, e esse
 * é o mesmo modelo usado no resto do app (TenantTx.run).
 */
import type { Transaction } from "kysely";
import { appendAudit } from "../audit/audit.repository";
import type { Database } from "../database/database";
import { hashToken, isSessionActive, issueOpaqueToken } from "./session";

export interface LoginResult {
  /** Token em claro: só este retorno o expõe, para ir no cookie. */
  token: string;
  expiresAt: Date;
}

/** Abre uma sessão para o operador e registra o login na trilha do tenant. */
export async function createOperatorSession(
  tx: Transaction<Database>,
  tenantId: string,
  operatorId: string,
  ttlMs: number,
  meta: {
    userAgent?: string | null;
    ip?: string | null;
    /** KAN-75: o login local é de um usuário, não de operador. */
    actorType?: "operator" | "user";
  } = {},
): Promise<LoginResult> {
  const { token, tokenHash } = issueOpaqueToken();
  const expiresAt = new Date(Date.now() + ttlMs);
  await tx
    .insertInto("operator_sessions")
    .values({
      operator_id: operatorId,
      token_hash: tokenHash,
      expires_at: expiresAt,
      revoked_at: null,
      user_agent: meta.userAgent ?? null,
      ip: meta.ip ?? null,
    })
    .execute();
  await appendAudit(
    tx,
    { tenantId },
    {
      actor_type: meta.actorType ?? "operator",
      actor_id: operatorId,
      action: "login",
      target: tenantId,
      params: meta.ip ? { ip: meta.ip } : null,
    },
  );
  return { token, expiresAt };
}

/** Valida o token do cookie; devolve o `operator_id` ou `null` se inválido. */
export async function validateOperatorSession(
  tx: Transaction<Database>,
  token: string,
): Promise<string | null> {
  const row = await tx
    .selectFrom("operator_sessions")
    .select(["operator_id", "expires_at", "revoked_at"])
    .where("token_hash", "=", hashToken(token))
    .executeTakeFirst();
  if (!row) return null;
  if (
    !isSessionActive({ expiresAt: row.expires_at, revokedAt: row.revoked_at })
  ) {
    return null;
  }
  return row.operator_id;
}

/** Revoga a sessão (logout ou ação administrativa). Idempotente. */
export async function revokeOperatorSession(
  tx: Transaction<Database>,
  token: string,
): Promise<void> {
  await tx
    .updateTable("operator_sessions")
    .set({ revoked_at: new Date() })
    .where("token_hash", "=", hashToken(token))
    .where("revoked_at", "is", null)
    .execute();
}

/**
 * Revoga todas as sessões ativas do usuário (KAN-75: troca/reset de senha,
 * desativação). `exceptToken` mantém a sessão de quem fez a troca.
 */
export async function revokeOperatorSessions(
  tx: Transaction<Database>,
  operatorId: string,
  opts: { exceptToken?: string } = {},
): Promise<void> {
  let query = tx
    .updateTable("operator_sessions")
    .set({ revoked_at: new Date() })
    .where("operator_id", "=", operatorId)
    .where("revoked_at", "is", null);
  if (opts.exceptToken !== undefined) {
    query = query.where("token_hash", "!=", hashToken(opts.exceptToken));
  }
  await query.execute();
}
