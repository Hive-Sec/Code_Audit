// Ledger de créditos (seção 7, RN-10 a RN-12). O razão é append-only por
// trigger no banco (0001), então aqui só se insere entrada: nunca se corrige
// linha antiga. Reserva entra como valor negativo, liberação como positivo, e
// o "disponível" é simplesmente a soma de tudo — reserva aberta já está
// descontada, que é a definição da RN-10.
import type { Transaction } from "kysely";
import type { Database } from "../database/database";

export interface CreditsContext {
  tenantId: string;
  /** Quem pediu o lançamento: usuário ou serviço (§7, created_by). */
  createdBy?: string;
}

export interface LedgerEntry {
  job_id: string | null;
  entry_type:
    | "grant"
    | "topup"
    | "reserve"
    | "release"
    | "debit"
    | "refund"
    | "adjust";
  amount: bigint;
}

export class InsufficientCredits extends Error {
  constructor(available: bigint, wanted: bigint) {
    super(`insufficient credits: available ${available}, wanted ${wanted}`);
    this.name = "InsufficientCredits";
  }
}

/** Soma do razão: reservas entram negativas, então isto é o saldo disponível. */
export const availableFrom = (entries: readonly LedgerEntry[]): bigint =>
  entries.reduce((total, e) => total + e.amount, 0n);

/**
 * Reserva ainda aberta de um job: o que sobrou do total reservado depois de
 * débitos, devoluções e liberações daquele job. Nunca fica negativo.
 */
export const outstandingFrom = (entries: readonly LedgerEntry[]): bigint => {
  let reserved = 0n;
  let settled = 0n;
  for (const e of entries) {
    switch (e.entry_type) {
      case "reserve":
        reserved -= e.amount;
        break;
      case "debit":
      case "refund":
        settled -= e.amount;
        break;
      case "release":
        settled += e.amount;
        break;
      default:
        break;
    }
  }
  const open = reserved - settled;
  return open > 0n ? open : 0n;
};

/**
 * RN-11: débito = consumo medido × margem, limitado ao teto reservado.
 * A margem é um multiplicador decimal (1.3 = 30% de folga sobre o medido).
 */
export function debitFor(
  measured: bigint,
  margin: number,
  cap: bigint,
): bigint {
  if (measured < 0n) throw new Error("measured credits must not be negative");
  if (!Number.isFinite(margin) || margin < 1) {
    throw new Error("margin must be a number >= 1");
  }
  const charged = BigInt(Math.ceil(Number(measured) * margin));
  return charged > cap ? cap : charged;
}

async function entriesFor(
  tx: Transaction<Database>,
  ctx: CreditsContext,
  jobId?: string,
): Promise<LedgerEntry[]> {
  let query = tx
    .selectFrom("credit_ledger")
    .select(["job_id", "entry_type", "amount"])
    .where("tenant_id", "=", ctx.tenantId);
  if (jobId !== undefined) query = query.where("job_id", "=", jobId);
  const rows = await query.execute();
  return rows.map((r) => ({
    job_id: r.job_id,
    entry_type: r.entry_type as LedgerEntry["entry_type"],
    amount: BigInt(r.amount),
  }));
}

/** Saldo disponível do tenant (RN-10: saldo menos as reservas abertas). */
export async function availableCredits(
  tx: Transaction<Database>,
  ctx: CreditsContext,
): Promise<bigint> {
  return availableFrom(await entriesFor(tx, ctx));
}

async function insert(
  tx: Transaction<Database>,
  ctx: CreditsContext,
  jobId: string | null,
  entryType: LedgerEntry["entry_type"],
  amount: bigint,
  reason?: string,
  ref?: string,
): Promise<void> {
  await tx
    .insertInto("credit_ledger")
    .values({
      tenant_id: ctx.tenantId,
      job_id: jobId,
      entry_type: entryType,
      amount: amount.toString(),
      reason: reason ?? null,
      ref: ref ?? null,
      created_by: ctx.createdBy ?? null,
    })
    .execute();
}

/** Crédito entrando na conta: compra, recarga ou ajuste manual do operador. */
export async function grantCredits(
  tx: Transaction<Database>,
  ctx: CreditsContext,
  grant: {
    amount: bigint;
    entryType?: "grant" | "topup" | "adjust";
    reason?: string;
    ref?: string;
  },
): Promise<void> {
  if (grant.amount <= 0n) throw new Error("grant amount must be positive");
  await insert(
    tx,
    ctx,
    null,
    grant.entryType ?? "grant",
    grant.amount,
    grant.reason,
    grant.ref,
  );
}

/**
 * RN-10: ao enfileirar, reserva o teto da faixa. Recusa quando o disponível não
 * cobre o teto — o gate 2 não deixa o job entrar na fila sem saldo. Repetir a
 * reserva do mesmo job é no-op (o claim é idempotente por status).
 */
export async function reserveCredits(
  tx: Transaction<Database>,
  ctx: CreditsContext,
  reserve: { jobId: string; cap: bigint },
): Promise<bigint> {
  if (reserve.cap <= 0n) throw new Error("reserve cap must be positive");
  // A RLS esconde o job de outro tenant, então isto também barra reservar
  // crédito contra job alheio (o FK sozinho não barraria).
  const job = await tx
    .selectFrom("jobs")
    .select("id")
    .where("id", "=", reserve.jobId)
    // Filtro explícito porque o papel de teste pode ser superusuário, que
    // ignora a RLS; em produção a política devolve o mesmo resultado.
    .where("tenant_id", "=", ctx.tenantId)
    .executeTakeFirst();
  if (job === undefined)
    throw new Error(`job ${reserve.jobId} not found in tenant`);
  const entries = await entriesFor(tx, ctx, reserve.jobId);
  const already = entries.some((e) => e.entry_type === "reserve");
  if (already) return outstandingFrom(entries);

  const available = availableFrom(await entriesFor(tx, ctx));
  if (available < reserve.cap)
    throw new InsufficientCredits(available, reserve.cap);
  await insert(
    tx,
    ctx,
    reserve.jobId,
    "reserve",
    -reserve.cap,
    "job reservation",
  );
  return reserve.cap;
}

/** RN-12: falha da plataforma e cancelamento antes de ANALYZE liberam tudo. */
export async function releaseCredits(
  tx: Transaction<Database>,
  ctx: CreditsContext,
  release: { jobId: string; reason?: string },
): Promise<bigint> {
  const open = outstandingFrom(await entriesFor(tx, ctx, release.jobId));
  if (open === 0n) return 0n;
  await insert(
    tx,
    ctx,
    release.jobId,
    "release",
    open,
    release.reason ?? "reservation released",
  );
  return open;
}

/** Débito do consumo medido, limitado ao teto da reserva (RN-11). */
export async function debitCredits(
  tx: Transaction<Database>,
  ctx: CreditsContext,
  debit: { jobId: string; measured: bigint; margin: number },
): Promise<bigint> {
  const cap = outstandingFrom(await entriesFor(tx, ctx, debit.jobId));
  const cost = debitFor(debit.measured, debit.margin, cap);
  if (cost === 0n) return 0n;
  await insert(tx, ctx, debit.jobId, "debit", -cost, "measured consumption");
  return cost;
}

/**
 * Fechamento na entrega (RN-11): debita o consumo medido e devolve a sobra da
 * reserva. É o efeito `settle` da máquina de estados (completed/expired).
 */
export async function settleCredits(
  tx: Transaction<Database>,
  ctx: CreditsContext,
  settle: { jobId: string; measured: bigint; margin: number; reason?: string },
): Promise<{ debited: bigint; released: bigint }> {
  const debited = await debitCredits(tx, ctx, settle);
  const released = await releaseCredits(tx, ctx, {
    jobId: settle.jobId,
    reason: settle.reason ?? "unused reservation returned",
  });
  return { debited, released };
}
