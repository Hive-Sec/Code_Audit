import type { Transaction } from "kysely";
import type { Database } from "../database/database";

// KAN-55 (RNF-28/29): métricas de fila, duração por etapa, tokens e custo; e os
// dois alertas que dependem só do banco — fila envelhecida e job sem heartbeat.
// ponytail: a rota do painel fica para o console do operador (KAN-50/51), porque
// as tabelas têm RLS por tenant e um painel cross-tenant precisa da função
// `security definer` que aquele ticket cria.

/** Estados em que o runtime está com o job na mão (seção 8.1). */
export const LIVE_STATUSES = [
  "claimed",
  "fetching",
  "scanning",
  "analyzing",
] as const;

/** P-08 é tentativas; o prazo do heartbeat é curto por natureza. */
export const DEFAULT_THRESHOLDS = {
  /** Idade da entrada mais antiga na fila (RNF-29: fila envelhecida). */
  queue_age_seconds: 1800,
  /** Job vivo sem heartbeat (RNF-29: job preso). */
  stuck_seconds: 600,
} as const;

export interface Thresholds {
  queue_age_seconds: number;
  stuck_seconds: number;
}

export interface StageStat {
  stage: string;
  runs: number;
  avg_duration_ms: number;
  input_tokens: number;
  output_tokens: number;
}

export interface MetricsSnapshot {
  taken_at: string;
  queue: { depth: number; oldest_age_seconds: number | null };
  jobs_by_status: Record<string, number>;
  stuck_jobs: number;
  stages: StageStat[];
  failures: { code: string; jobs: number }[];
  cost: { charged_credits: number };
}

export interface Alert {
  code: "queue_stalled" | "job_stuck";
  severity: "warn" | "critical";
  observed: number;
  threshold: number;
}

/** Só alerta o que a spec pede aqui: fila parada e job preso (RNF-29). */
export function evaluateAlerts(
  snapshot: MetricsSnapshot,
  thresholds: Thresholds = DEFAULT_THRESHOLDS,
): Alert[] {
  const alerts: Alert[] = [];
  const age = snapshot.queue.oldest_age_seconds;
  if (age !== null && age > thresholds.queue_age_seconds) {
    alerts.push({
      code: "queue_stalled",
      severity: "critical",
      observed: age,
      threshold: thresholds.queue_age_seconds,
    });
  }
  if (snapshot.stuck_jobs > 0) {
    alerts.push({
      code: "job_stuck",
      severity: "warn",
      observed: snapshot.stuck_jobs,
      threshold: 0,
    });
  }
  return alerts;
}

interface StatusRow {
  status: string;
  jobs: number | string;
  oldest: Date | string | null;
  credits: number | string | null;
}

interface StageRow {
  stage: string;
  runs: number | string;
  avg_duration_ms: number | string | null;
  input_tokens: number | string | null;
  output_tokens: number | string | null;
}

interface FailureRow {
  failure_code: string;
  jobs: number | string;
}

const num = (v: number | string | null | undefined): number =>
  v === null || v === undefined ? 0 : Number(v);

function secondsSince(when: Date | string | null, now: Date): number | null {
  if (when === null) return null;
  const ms = now.getTime() - new Date(when).getTime();
  return ms < 0 ? 0 : Math.floor(ms / 1000);
}

export interface CollectOptions {
  now?: () => Date;
  thresholds?: Thresholds;
}

/** Quatro consultas de leitura; nada escreve. */
export async function collectMetrics(
  tx: Transaction<Database>,
  opts: CollectOptions = {},
): Promise<MetricsSnapshot> {
  const at = (opts.now ?? (() => new Date()))();
  const thresholds = opts.thresholds ?? DEFAULT_THRESHOLDS;

  const byStatus = (await tx
    .selectFrom("jobs")
    .select(({ fn }) => [
      "status",
      fn.countAll().as("jobs"),
      fn.min("created_at").as("oldest"),
      fn.sum("charged_credits").as("credits"),
    ])
    .groupBy("status")
    .execute()) as unknown as StatusRow[];

  const stuck = (await tx
    .selectFrom("jobs")
    .select(({ fn }) => [fn.countAll().as("jobs")])
    .where("status", "in", [...LIVE_STATUSES])
    .where((eb) =>
      eb.or([
        eb("heartbeat_at", "is", null),
        eb(
          "heartbeat_at",
          "<",
          new Date(at.getTime() - thresholds.stuck_seconds * 1000),
        ),
      ]),
    )
    .executeTakeFirst()) as unknown as { jobs: number | string } | undefined;

  const stages = (await tx
    .selectFrom("usage_meter")
    .select(({ fn }) => [
      "stage",
      fn.countAll().as("runs"),
      fn.avg("duration_ms").as("avg_duration_ms"),
      fn.sum("input_tokens").as("input_tokens"),
      fn.sum("output_tokens").as("output_tokens"),
    ])
    .groupBy("stage")
    .execute()) as unknown as StageRow[];

  const failures = (await tx
    .selectFrom("jobs")
    .select(({ fn }) => ["failure_code", fn.countAll().as("jobs")])
    .where("failure_code", "is not", null)
    .groupBy("failure_code")
    .execute()) as unknown as FailureRow[];

  const queued = byStatus.find((r) => r.status === "queued");
  const jobsByStatus: Record<string, number> = {};
  for (const r of byStatus) jobsByStatus[r.status] = num(r.jobs);

  return {
    taken_at: at.toISOString(),
    queue: {
      depth: num(queued?.jobs),
      oldest_age_seconds: secondsSince(queued?.oldest ?? null, at),
    },
    jobs_by_status: jobsByStatus,
    stuck_jobs: num(stuck?.jobs),
    stages: stages.map((s) => ({
      stage: s.stage,
      runs: num(s.runs),
      avg_duration_ms: num(s.avg_duration_ms),
      input_tokens: num(s.input_tokens),
      output_tokens: num(s.output_tokens),
    })),
    failures: failures.map((f) => ({
      code: f.failure_code,
      jobs: num(f.jobs),
    })),
    cost: {
      charged_credits: byStatus.reduce((sum, r) => sum + num(r.credits), 0),
    },
  };
}
