/**
 * Kill switch do operador (RF-JOB-11, KAN-50): cancela todo job em
 * andamento e bloqueia job novo até ser desligado. `platform_kill_switch`
 * é estado operacional (linha única, sem tenant), mas cancelar cada job
 * continua passando por `cancelJob` (jobs/control.ts), que já libera/fecha
 * a reserva de crédito e grava a trilha de auditoria DO TENANT do job
 * (RN-10..12). O próprio ato de acionar/desligar é auditado uma vez, na
 * trilha do tenant de onde o operador agiu — mesmo modelo do login
 * (auth/session.repository.ts): toda ação audita, mas audit_events exige
 * um tenant_id, então usa o console/tenant em que o operador está.
 */
import type { Kysely, Transaction } from "kysely";
import { appendAudit } from "../audit/audit.repository";
import type { Database, TenantTx } from "../database/database";
import { cancelJob } from "./control";
import { type JobStatus, TERMINAL_STATUSES } from "./state";

export interface KillSwitchState {
  engaged: boolean;
  engagedBy: string | null;
  engagedAt: Date | null;
  reason: string | null;
}

export interface KillSwitchContext {
  /** Tenant do console em que o operador está agindo (auditoria da ação). */
  tenantId: string;
  operatorId: string;
  reason: string;
}

export interface CanceledJob {
  tenantId: string;
  jobId: string;
}

function toState(row: {
  engaged: boolean;
  engaged_by: string | null;
  engaged_at: Date | null;
  reason: string | null;
}): KillSwitchState {
  return {
    engaged: row.engaged,
    engagedBy: row.engaged_by,
    engagedAt: row.engaged_at,
    reason: row.reason,
  };
}

export async function killSwitchState(
  db: Kysely<Database>,
): Promise<KillSwitchState> {
  const row = await db
    .selectFrom("platform_kill_switch")
    .select(["engaged", "engaged_by", "engaged_at", "reason"])
    .where("id", "=", true)
    .executeTakeFirstOrThrow();
  return toState(row);
}

export async function isKillSwitchEngaged(
  db: Kysely<Database>,
): Promise<boolean> {
  return (await killSwitchState(db)).engaged;
}

// Filtra tenant_id explicitamente, sem depender só da RLS: a role que roda
// hoje em dev/CI (postgres, superusuário) tem BYPASSRLS, então a policy de
// 0002 não é de fato aplicada nesse ambiente e uma consulta sem filtro
// próprio devolveria job de todo tenant, não só do `tenantId` do laço.
async function listNonTerminalJobIds(
  tx: Transaction<Database>,
  tenantId: string,
): Promise<{ id: string; status: JobStatus }[]> {
  const rows = await tx
    .selectFrom("jobs")
    .select(["id", "status"])
    .where("tenant_id", "=", tenantId)
    .where("status", "not in", TERMINAL_STATUSES as string[])
    .execute();
  return rows.map((r) => ({ id: r.id, status: r.status as JobStatus }));
}

/**
 * Liga o kill switch: marca o estado e cancela todo job em andamento de
 * cada tenant em `affectedTenantIds`. Um job que já falha em cancelar (ex.:
 * corrida com o próprio runtime) não impede os demais — a lista devolvida é
 * o que de fato foi cancelado.
 */
export async function engageKillSwitch(
  db: Kysely<Database>,
  tenantTx: TenantTx,
  ctx: KillSwitchContext,
  affectedTenantIds: readonly string[],
): Promise<CanceledJob[]> {
  if (!ctx.reason.trim()) {
    throw new Error("reason is required to engage the kill switch");
  }

  await db
    .updateTable("platform_kill_switch")
    .set({
      engaged: true,
      engaged_by: ctx.operatorId,
      engaged_at: new Date(),
      reason: ctx.reason,
      updated_at: new Date(),
    })
    .where("id", "=", true)
    .execute();

  await tenantTx.run(ctx.tenantId, (tx) =>
    appendAudit(
      tx,
      { tenantId: ctx.tenantId },
      {
        actor_type: "operator",
        actor_id: ctx.operatorId,
        action: "kill_switch.engage",
        result: {
          reason: ctx.reason,
          affected_tenants: affectedTenantIds.length,
        },
      },
    ),
  );

  const canceled: CanceledJob[] = [];
  for (const tenantId of affectedTenantIds) {
    await tenantTx.run(tenantId, async (tx) => {
      const jobs = await listNonTerminalJobIds(tx, tenantId);
      for (const job of jobs) {
        await cancelJob(
          tx,
          { tenantId, actorId: ctx.operatorId, actorType: "operator" },
          { jobId: job.id, reason: `kill switch: ${ctx.reason}` },
        );
        canceled.push({ tenantId, jobId: job.id });
      }
    });
  }
  return canceled;
}

/** Desliga o kill switch: volta a admitir job novo. Não reabre job cancelado. */
export async function disengageKillSwitch(
  db: Kysely<Database>,
  tenantTx: TenantTx,
  ctx: Omit<KillSwitchContext, "reason"> & { reason?: string },
): Promise<void> {
  await db
    .updateTable("platform_kill_switch")
    .set({
      engaged: false,
      engaged_by: null,
      engaged_at: null,
      reason: null,
      updated_at: new Date(),
    })
    .where("id", "=", true)
    .execute();

  await tenantTx.run(ctx.tenantId, (tx) =>
    appendAudit(
      tx,
      { tenantId: ctx.tenantId },
      {
        actor_type: "operator",
        actor_id: ctx.operatorId,
        action: "kill_switch.disengage",
        result: { reason: ctx.reason ?? null },
      },
    ),
  );
}
