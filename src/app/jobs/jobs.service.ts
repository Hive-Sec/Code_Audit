// Criação e gates do job pela API (KAN-95 parte 2, KAN-103). Tudo roda dentro
// do TenantTx (RLS por transação) e, além da RLS, filtra `tenant_id`
// explicitamente. Cada ação grava na trilha com o usuário como autor.
//
//   criar      → draft
//   gate 1     → draft → awaiting_confirm   (confirma o escopo)
//   gate 2     → awaiting_confirm → queued  (confirma a execução; efeito
//                `reserve` só com HIVE_CREDITS_ENABLED=true)
import { type Transaction, sql } from "kysely";
import { type RepositoryBand, getBandLimits } from "../../runner/budget";
import { appendAudit } from "../audit/audit.repository";
import { reserveCredits } from "../credits/ledger";
import type { Database } from "../database/database";
import { upsertLocalRepository } from "../projects/local-repository";
import { JobFinished, JobNotFound } from "./control";
import type { JobScope } from "./scope";
import {
  type CreditEffect,
  InvalidTransition,
  type JobStatus,
  TERMINAL_STATUSES,
  appliedCreditEffect,
  assertTransition,
} from "./state";

type Tx = Transaction<Database>;

/** P-08: tentativas do job antes de falhar (perda de heartbeat devolve à fila). */
export const JOB_MAX_ATTEMPTS = 3;
/** Até o FETCH gravar o HEAD ou o manifesto da cópia. */
const PENDING_COMMIT = "pending";

export const JOBS_PAGE_MAX = 100;
export const JOBS_PAGE_DEFAULT = 20;

export interface JobActor {
  tenantId: string;
  userId: string;
  creditsEnabled: boolean;
}

export interface JobSummary {
  id: string;
  status: JobStatus;
  mode: string;
  project: string;
  band: string;
  /** `null` até o FETCH gravar a identidade do código. */
  commitSha: string | null;
  failureCode: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface JobStage {
  seq: number;
  type: string;
  code: string;
  at: string;
}

export interface JobDetail extends JobSummary {
  scope: unknown;
  attempt: number;
  maxAttempts: number;
  stages: JobStage[];
  findingsCount: number;
}

export class InvalidCursor extends Error {
  constructor() {
    super("invalid cursor");
    this.name = "InvalidCursor";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isJobId = (id: string): boolean => UUID.test(id);

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

function summaryQuery(tx: Tx, tenantId: string) {
  return (
    tx
      .selectFrom("jobs")
      .innerJoin("repositories", "repositories.id", "jobs.repository_id")
      .select([
        "jobs.id",
        "jobs.status",
        "jobs.mode",
        "jobs.band",
        "jobs.commit_sha",
        "jobs.failure_code",
        "jobs.created_at",
        "jobs.finished_at",
        "repositories.local_name",
        "repositories.full_name",
      ])
      .where("jobs.tenant_id", "=", tenantId)
      // Coerência tenant–job–repositório: a FK não a impõe (AGENTS.md §5).
      .where("repositories.tenant_id", "=", tenantId)
  );
}

type SummaryRow = {
  id: string;
  status: string;
  mode: string;
  band: string;
  commit_sha: string;
  failure_code: string | null;
  created_at: Date;
  finished_at: Date | null;
  local_name: string | null;
  full_name: string;
};

const toSummary = (r: SummaryRow): JobSummary => ({
  id: r.id,
  status: r.status as JobStatus,
  mode: r.mode,
  project: r.local_name ?? r.full_name,
  band: r.band,
  commitSha: r.commit_sha === PENDING_COMMIT ? null : r.commit_sha,
  failureCode: r.failure_code,
  createdAt: (r.created_at as Date).toISOString(),
  finishedAt: iso(r.finished_at),
});

/** Detalhe do job: estado, etapas, projeto, commit, datas e findings. */
export async function getJob(
  tx: Tx,
  tenantId: string,
  jobId: string,
): Promise<JobDetail> {
  if (!isJobId(jobId)) throw new JobNotFound(jobId);
  const row = await summaryQuery(tx, tenantId)
    .select(["jobs.scope", "jobs.attempt", "jobs.max_attempts"])
    .where("jobs.id", "=", jobId)
    .executeTakeFirst();
  if (!row) throw new JobNotFound(jobId);
  const events = await tx
    .selectFrom("job_events")
    .select(["seq", "type", "code", "created_at"])
    .where("job_id", "=", jobId)
    .where("tenant_id", "=", tenantId)
    .orderBy("seq", "asc")
    .execute();
  const findings = await tx
    .selectFrom("findings")
    .select(sql<number>`count(*)::int`.as("n"))
    .where("job_id", "=", jobId)
    .where("tenant_id", "=", tenantId)
    .executeTakeFirstOrThrow();
  return {
    ...toSummary(row as SummaryRow),
    scope: row.scope,
    attempt: row.attempt,
    maxAttempts: row.max_attempts,
    stages: events.map((e) => ({
      seq: e.seq,
      type: e.type,
      code: e.code,
      at: (e.created_at as Date).toISOString(),
    })),
    findingsCount: Number(findings.n),
  };
}

// Cursor opaco: base64url de `<created_at com microssegundos em UTC>|<id>`.
// O timestamp vem do banco como texto para não perder os microssegundos (o
// Date do JS tem só milissegundos e repetiria/pularia linhas na fronteira).
const CURSOR_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

function encodeCursor(ts: string, id: string): string {
  return Buffer.from(`${ts}|${id}`, "utf8").toString("base64url");
}

function decodeCursor(cursor: string): { ts: string; id: string } {
  if (cursor.length > 200 || !/^[A-Za-z0-9_-]+$/.test(cursor)) {
    throw new InvalidCursor();
  }
  const [ts, id, ...rest] = Buffer.from(cursor, "base64url")
    .toString("utf8")
    .split("|");
  if (rest.length > 0 || !ts || !id || !CURSOR_TS.test(ts) || !isJobId(id)) {
    throw new InvalidCursor();
  }
  return { ts, id };
}

/** Histórico paginado, mais recentes primeiro. */
export async function listJobs(
  tx: Tx,
  tenantId: string,
  page: { cursor?: string; limit: number },
): Promise<{ jobs: JobSummary[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(1, page.limit), JOBS_PAGE_MAX);
  let query = summaryQuery(tx, tenantId).select(
    sql<string>`to_char(jobs.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`.as(
      "cursor_ts",
    ),
  );
  if (page.cursor !== undefined) {
    const { ts, id } = decodeCursor(page.cursor);
    query = query.where(
      sql<boolean>`(jobs.created_at, jobs.id) < (${ts}::timestamptz, ${id}::uuid)`,
    );
  }
  const rows = await query
    .orderBy("jobs.created_at", "desc")
    .orderBy("jobs.id", "desc")
    .limit(limit + 1)
    .execute();
  const pageRows = rows.slice(0, limit);
  const last = pageRows[pageRows.length - 1];
  return {
    jobs: pageRows.map((r) => toSummary(r as SummaryRow)),
    nextCursor:
      rows.length > limit && last
        ? encodeCursor(last.cursor_ts, last.id)
        : null,
  };
}

/**
 * Cria o job em `draft` para o projeto local. Com `idempotencyKey`, a mesma
 * chave do mesmo usuário devolve o job já criado (`created: false`).
 */
export async function createScanJob(
  tx: Tx,
  actor: JobActor,
  input: {
    projectName: string;
    scope: JobScope;
    band: RepositoryBand;
    idempotencyKey?: string;
  },
): Promise<{ job: JobDetail; created: boolean }> {
  const existing = async () => {
    if (input.idempotencyKey === undefined) return undefined;
    return tx
      .selectFrom("jobs")
      .select("id")
      .where("tenant_id", "=", actor.tenantId)
      .where("created_by", "=", actor.userId)
      .where("idempotency_key", "=", input.idempotencyKey)
      .executeTakeFirst();
  };
  const before = await existing();
  if (before) {
    return { job: await getJob(tx, actor.tenantId, before.id), created: false };
  }

  const repositoryId = await upsertLocalRepository(
    tx,
    actor.tenantId,
    input.projectName,
  );
  const id = crypto.randomUUID();
  const inserted = await tx
    .insertInto("jobs")
    .values({
      id,
      tenant_id: actor.tenantId,
      repository_id: repositoryId,
      commit_sha: PENDING_COMMIT,
      mode: "scan",
      status: "draft",
      scope: JSON.stringify(input.scope),
      band: input.band,
      max_attempts: JOB_MAX_ATTEMPTS,
      // Sem reserva até o gate 2 (e nunca com créditos desligados).
      reserved_credits: "0",
      claimed_by: null,
      heartbeat_at: null,
      failure_code: null,
      prompt_version: null,
      catalog_version: null,
      tool_versions: null,
      model_ids: null,
      created_by: actor.userId,
      idempotency_key: input.idempotencyKey ?? null,
      finished_at: null,
    })
    // Corrida com a mesma chave: o índice único decide, a segunda devolve a primeira.
    .onConflict((oc) =>
      oc
        .columns(["tenant_id", "created_by", "idempotency_key"])
        .where("idempotency_key", "is not", null)
        .doNothing(),
    )
    .returning("id")
    .executeTakeFirst();
  if (!inserted) {
    const winner = await existing();
    if (!winner) throw new Error("idempotent job vanished");
    return { job: await getJob(tx, actor.tenantId, winner.id), created: false };
  }

  await appendAudit(
    tx,
    { tenantId: actor.tenantId },
    {
      actor_type: "user",
      actor_id: actor.userId,
      action: "job.create",
      target: `job:${id}`,
      job_id: id,
      params: {
        project: input.projectName,
        mode: "scan",
        scope: input.scope,
        band: input.band,
      },
      result: { status: "draft" },
    },
  );
  return { job: await getJob(tx, actor.tenantId, id), created: true };
}

async function lockJob(tx: Tx, tenantId: string, jobId: string) {
  if (!isJobId(jobId)) throw new JobNotFound(jobId);
  const job = await tx
    .selectFrom("jobs")
    .select(["status", "band"])
    .where("id", "=", jobId)
    .where("tenant_id", "=", tenantId)
    // Serializa com cancelamento e com o runtime.
    .forUpdate()
    .executeTakeFirst();
  if (!job) throw new JobNotFound(jobId);
  return { status: job.status as JobStatus, band: job.band };
}

async function gate(
  tx: Tx,
  actor: JobActor,
  jobId: string,
  to: "awaiting_confirm" | "queued",
): Promise<JobDetail> {
  const job = await lockJob(tx, actor.tenantId, jobId);
  const from = job.status;
  if (TERMINAL_STATUSES.includes(from)) throw new JobFinished(from);
  // Só a saída do gate: `awaiting_confirm → queued` não é resume e
  // `claimed → queued` (perda de heartbeat) não é gate 2.
  const expected: JobStatus = to === "queued" ? "awaiting_confirm" : "draft";
  if (from !== expected) throw new InvalidTransition(from, to);
  assertTransition(from, to);

  const effect: CreditEffect = appliedCreditEffect(
    from,
    to,
    actor.creditsEnabled,
  );
  let reserved = 0n;
  if (effect === "reserve") {
    // RN-10: reserva o teto da faixa; sem saldo, o job não entra na fila.
    reserved = await reserveCredits(
      tx,
      { tenantId: actor.tenantId, createdBy: actor.userId },
      { jobId, cap: getBandLimits(job.band).reservedCreditsCap },
    );
  }

  await tx
    .updateTable("jobs")
    .set(
      effect === "reserve"
        ? { status: to, reserved_credits: reserved.toString() }
        : { status: to },
    )
    .where("id", "=", jobId)
    .where("tenant_id", "=", actor.tenantId)
    .execute();

  await appendAudit(
    tx,
    { tenantId: actor.tenantId },
    {
      actor_type: "user",
      actor_id: actor.userId,
      action: to === "queued" ? "job.confirm_run" : "job.confirm_scope",
      target: `job:${jobId}`,
      job_id: jobId,
      params: null,
      result: { from, to, effect, reserved: reserved.toString() },
    },
  );
  return getJob(tx, actor.tenantId, jobId);
}

/** Gate 1: o usuário confirma o escopo (`draft → awaiting_confirm`). */
export const confirmScope = (tx: Tx, actor: JobActor, jobId: string) =>
  gate(tx, actor, jobId, "awaiting_confirm");

/** Gate 2: o usuário confirma a execução (`awaiting_confirm → queued`). */
export const confirmRun = (tx: Tx, actor: JobActor, jobId: string) =>
  gate(tx, actor, jobId, "queued");
