// Trilha de auditoria (RF-AUD-01 a 04, RNF-30): toda ação de usuário, operador,
// agente ou sistema entra como linha encadeada por hash. A tabela é append-only
// por trigger (0004), então aqui só se insere e se lê.
import { type Transaction, sql } from "kysely";
import type { Database } from "../database/database";
import {
  type AuditEvent,
  type ChainCheck,
  type ChainedEvent,
  GENESIS,
  chainFrom,
  verifyChain,
} from "./chain";

export interface AuditContext {
  tenantId: string;
}

export interface AuditEntry {
  actor_type: AuditEvent["actor_type"];
  actor_id?: string | null;
  action: string;
  target?: string | null;
  job_id?: string | null;
  /** Já mascarados (RN-33): nada de segredo em claro na trilha. */
  params?: unknown;
  result?: unknown;
  /** Padrão: agora. Fixar no teste deixa a cadeia reproduzível. */
  at?: Date;
}

interface Row {
  tenant_id: string;
  seq: string;
  actor_type: string;
  actor_id: string | null;
  action: string;
  target: string | null;
  job_id: string | null;
  params: unknown;
  result: unknown;
  created_at: Date;
  prev_hash: string;
  hash: string;
}

const toEvent = (r: Row): ChainedEvent => ({
  tenant_id: r.tenant_id,
  seq: Number(r.seq),
  actor_type: r.actor_type as AuditEvent["actor_type"],
  actor_id: r.actor_id,
  action: r.action,
  target: r.target,
  job_id: r.job_id,
  params: r.params,
  result: r.result,
  created_at: r.created_at.toISOString(),
  prev_hash: r.prev_hash,
  hash: r.hash,
});

/** Trilha inteira do tenant, na ordem da cadeia. */
export async function auditTrail(
  tx: Transaction<Database>,
  ctx: AuditContext,
  filter: { jobId?: string } = {},
): Promise<ChainedEvent[]> {
  let query = tx
    .selectFrom("audit_events")
    .selectAll()
    .where("tenant_id", "=", ctx.tenantId);
  if (filter.jobId !== undefined) {
    query = query.where("job_id", "=", filter.jobId);
  }
  const rows = await query.orderBy("seq", "asc").execute();
  return rows.map((r) => toEvent(r as Row));
}

/**
 * Grava uma ação no fim da cadeia. O `pg_advisory_xact_lock` por tenant
 * serializa dois escritores concorrentes: sem ele, dois jobs que terminam juntos
 * leriam o mesmo `seq` e o mesmo hash anterior, e um dos dois perderia na chave
 * primária (ou pior, produziria cadeia ambígua). O lock cai no commit.
 */
export async function appendAudit(
  tx: Transaction<Database>,
  ctx: AuditContext,
  entry: AuditEntry,
): Promise<ChainedEvent> {
  await sql`select pg_advisory_xact_lock(hashtextextended(${ctx.tenantId}, 0))`.execute(
    tx,
  );
  const last = await tx
    .selectFrom("audit_events")
    .select(["seq", "hash"])
    .where("tenant_id", "=", ctx.tenantId)
    .orderBy("seq", "desc")
    .limit(1)
    .executeTakeFirst();
  const seq = Number(last?.seq ?? 0) + 1;
  const event: AuditEvent = {
    tenant_id: ctx.tenantId,
    seq,
    actor_type: entry.actor_type,
    actor_id: entry.actor_id ?? null,
    action: entry.action,
    target: entry.target ?? null,
    job_id: entry.job_id ?? null,
    params: entry.params ?? null,
    result: entry.result ?? null,
    created_at: (entry.at ?? new Date()).toISOString(),
  };
  const chained = chainFrom(last?.hash ?? GENESIS, event);
  await tx
    .insertInto("audit_events")
    .values({
      tenant_id: chained.tenant_id,
      seq: chained.seq.toString(),
      actor_type: chained.actor_type,
      actor_id: chained.actor_id,
      action: chained.action,
      target: chained.target,
      job_id: chained.job_id,
      params: chained.params,
      result: chained.result,
      created_at: new Date(chained.created_at),
      prev_hash: chained.prev_hash,
      hash: chained.hash,
    })
    .execute();
  return chained;
}

/** Confere a cadeia gravada: adulteração em qualquer linha é detectada. */
export async function verifyAudit(
  tx: Transaction<Database>,
  ctx: AuditContext,
): Promise<ChainCheck> {
  return verifyChain(await auditTrail(tx, ctx));
}
