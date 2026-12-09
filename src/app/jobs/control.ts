import type { Transaction } from "kysely";
import { appendAudit } from "../audit/audit.repository";
import { releaseCredits, settleCredits } from "../credits/ledger";
import { jobUsage } from "../credits/meter";
import type { Database } from "../database/database";
import {
  type CreditEffect,
  InvalidTransition,
  type JobStatus,
  TERMINAL_STATUSES,
  appliedCreditEffect,
  canTransition,
} from "./state";

// KAN-68 (RF-JOB-09): o operador cancela ou retoma um job pela própria janela.
// Nada aqui inventa transição: o plano vem da máquina de estados (state.ts) e o
// efeito no crédito vem da mesma tabela, então cancelar segue RN-12 e o
// fechamento do que já foi consumido.

export type ControlAction = "cancel" | "resume";

export interface ControlContext {
  tenantId: string;
  /** Quem pediu: entra na trilha como autor da ação. */
  actorId: string;
  actorType?: "user" | "operator" | "system";
  /**
   * KAN-103: `false` torna os efeitos de crédito no-op. Ausente vale `true`
   * (comportamento anterior, usado pelo kill switch); a API passa
   * `config.creditsEnabled`.
   */
  creditsEnabled?: boolean;
}

export interface ControlPlan {
  to: JobStatus;
  effect: CreditEffect;
}

export interface ControlResult extends ControlPlan {
  jobId: string;
  from: JobStatus;
  released: bigint;
  debited: bigint;
}

export class JobNotFound extends Error {
  constructor(jobId: string) {
    super(`job not found: ${jobId}`);
    this.name = "JobNotFound";
  }
}

/** Job em estado final não volta nem é cancelado: a máquina terminou. */
export class JobFinished extends Error {
  constructor(public readonly status: JobStatus) {
    super(`job already finished: ${status}`);
    this.name = "JobFinished";
  }
}

/**
 * Estados em que retomar faz sentido: o runtime está com o job e ele pode ser
 * devolvido à fila sem mexer na reserva. `awaiting_confirm` também leva a
 * `queued`, mas isso é confirmação do gate 2 — reserva de novo — e não resume.
 */
const RESUMABLE: readonly JobStatus[] = [
  "claimed",
  "fetching",
  "scanning",
  "analyzing",
];

/** Plano puro da ação: para onde vai e o que acontece com a reserva. */
export function planControl(
  status: JobStatus,
  action: ControlAction,
  creditsEnabled = true,
): ControlPlan {
  if (TERMINAL_STATUSES.includes(status)) throw new JobFinished(status);
  const to: JobStatus = action === "cancel" ? "canceled" : "queued";
  if (!canTransition(status, to)) throw new InvalidTransition(status, to);
  if (action === "resume" && !RESUMABLE.includes(status)) {
    throw new InvalidTransition(status, to);
  }
  return { to, effect: appliedCreditEffect(status, to, creditsEnabled) };
}

interface JobRow {
  status: string;
  reserved_credits: unknown;
}

/** Aplica o plano, move a reserva e registra a ação na trilha. */
async function apply(
  tx: Transaction<Database>,
  ctx: ControlContext,
  jobId: string,
  action: ControlAction,
  reason: string | undefined,
): Promise<ControlResult> {
  // `for update` serializa com o runtime, que também escreve o status do job.
  const job = (await tx
    .selectFrom("jobs")
    .select(["status", "reserved_credits"])
    .where("id", "=", jobId)
    // Filtro explícito além da RLS (o papel de teste pode ser superusuário).
    .where("tenant_id", "=", ctx.tenantId)
    .forUpdate()
    .executeTakeFirst()) as unknown as JobRow | undefined;
  if (!job) throw new JobNotFound(jobId);

  const from = job.status as JobStatus;
  const plan = planControl(from, action, ctx.creditsEnabled ?? true);

  let released = 0n;
  let debited = 0n;
  const credits = { tenantId: ctx.tenantId, createdBy: ctx.actorId };
  if (plan.effect === "release") {
    released = await releaseCredits(tx, credits, {
      jobId,
      reason: reason ?? (action === "cancel" ? "job canceled" : "job resumed"),
    });
  } else if (plan.effect === "settle") {
    // Depois de ANALYZE cobra-se o consumo medido (RN-12); sem margem extra.
    const usage = await jobUsage(tx, ctx.tenantId, jobId);
    const measured = BigInt(
      usage.total_input_tokens + usage.total_output_tokens,
    );
    const settled = await settleCredits(tx, credits, {
      jobId,
      measured,
      margin: 1,
      reason: reason ?? "job canceled after ANALYZE",
    });
    released = settled.released;
    debited = settled.debited;
  }

  await tx
    .updateTable("jobs")
    .set(
      plan.to === "queued"
        ? { status: "queued", claimed_by: null, heartbeat_at: null }
        : { status: plan.to, finished_at: new Date() },
    )
    .where("id", "=", jobId)
    .where("tenant_id", "=", ctx.tenantId)
    .execute();

  await appendAudit(
    tx,
    { tenantId: ctx.tenantId },
    {
      actor_type: ctx.actorType ?? "operator",
      actor_id: ctx.actorId,
      action: `job.${action}`,
      target: `job:${jobId}`,
      job_id: jobId,
      params: { reason: reason ?? null },
      result: {
        from,
        to: plan.to,
        effect: plan.effect,
        released: released.toString(),
        debited: debited.toString(),
      },
    },
  );

  return { jobId, from, to: plan.to, effect: plan.effect, released, debited };
}

/** Cancela: libera a reserva ou fecha o consumo, e encerra o job. */
export function cancelJob(
  tx: Transaction<Database>,
  ctx: ControlContext,
  input: { jobId: string; reason?: string },
): Promise<ControlResult> {
  return apply(tx, ctx, input.jobId, "cancel", input.reason);
}

/** Retoma: devolve o job interrompido à fila, soltando runtime e heartbeat. */
export function resumeJob(
  tx: Transaction<Database>,
  ctx: ControlContext,
  input: { jobId: string; reason?: string },
): Promise<ControlResult> {
  return apply(tx, ctx, input.jobId, "resume", input.reason);
}
