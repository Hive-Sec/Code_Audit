import { describe, expect, test } from "bun:test";
import type { Transaction } from "kysely";
import type { Database } from "../../src/app/database/database";
import {
  logEvent,
  logRecord,
  scrubFields,
  scrubText,
} from "../../src/app/observability/log";
import {
  DEFAULT_THRESHOLDS,
  type MetricsSnapshot,
  collectMetrics,
  evaluateAlerts,
} from "../../src/app/observability/metrics";

const now = () => new Date("2026-01-01T12:00:00.000Z");

describe("structured log (RNF-27)", () => {
  test("keeps job_id and tenant_id on the record", () => {
    const rec = logRecord(
      "info",
      "job.claimed",
      {
        job_id: "j1",
        tenant_id: "t1",
        stage: "fetching",
      },
      now,
    );
    expect(rec).toEqual({
      ts: "2026-01-01T12:00:00.000Z",
      level: "info",
      event: "job.claimed",
      job_id: "j1",
      tenant_id: "t1",
      stage: "fetching",
    });
  });

  test("a multi-line dump is flattened into one capped line", () => {
    const code =
      "function handler(req) {\n  return db.query(`select * from users`);\n}";
    const rec = logRecord("error", "job.failed", { detail: code }, now);
    expect(String(rec.detail)).not.toContain("\n");
    expect(String(rec.detail).length).toBeLessThanOrEqual(200);
    expect(JSON.stringify(rec)).not.toContain("\\n");
  });

  test("long text is truncated at the field ceiling", () => {
    expect(scrubText("a".repeat(500))).toHaveLength(200);
  });

  test("a secret becomes masked before it reaches the line", () => {
    const ghost = "ghp_abcdefghijklmnopqrstuvwxyz0123";
    expect(scrubText(`token ${ghost} leaked`)).not.toContain(ghost);
  });

  test("objects and arrays are dropped instead of serialized", () => {
    expect(
      scrubFields({ stage: "scanning", extra: { a: 1 } as never }),
    ).toEqual({ stage: "scanning" });
  });

  test("keys outside snake_case are discarded", () => {
    expect(scrubFields({ "Bad-Key": "x", good_key: "y" })).toEqual({
      good_key: "y",
    });
  });

  test("logEvent writes exactly one JSON line", () => {
    const written: string[] = [];
    const original = process.stdout.write;
    process.stdout.write = ((chunk: string) => {
      written.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    try {
      logEvent("warn", "queue.stalled", { job_id: "j1" });
    } finally {
      process.stdout.write = original;
    }
    expect(written).toHaveLength(1);
    expect(written[0].endsWith("\n")).toBe(true);
    expect(JSON.parse(written[0])).toMatchObject({
      level: "warn",
      event: "queue.stalled",
      job_id: "j1",
    });
  });
});

/** Tx falsa: devolve um resultado por consulta, na ordem em que são feitas. */
function fakeTx(results: unknown[][]) {
  const queue = [...results];
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "where", "groupBy"]) chain[m] = () => chain;
  chain.execute = async () => queue.shift() ?? [];
  chain.executeTakeFirst = async () => (queue.shift() ?? [])[0];
  return { selectFrom: () => chain } as unknown as Transaction<Database>;
}

describe("metrics snapshot (RNF-28)", () => {
  test("aggregates queue, jobs by status, stuck jobs, stages and cost", async () => {
    const started = "2025-12-31T11:00:00.000Z"; // 25h antes de `now`
    const tx = fakeTx([
      [
        { status: "queued", jobs: "2", oldest: started, credits: "0" },
        { status: "completed", jobs: "3", oldest: started, credits: "30" },
      ],
      [{ jobs: "1" }],
      [
        {
          stage: "scanning",
          runs: "2",
          avg_duration_ms: "1500",
          input_tokens: "100",
          output_tokens: "40",
        },
      ],
      [{ failure_code: "fetch_failed", jobs: "1" }],
    ]);
    const s = await collectMetrics(tx, { now });
    expect(s.queue.depth).toBe(2);
    expect(s.queue.oldest_age_seconds).toBe(25 * 3600);
    expect(s.jobs_by_status).toEqual({ queued: 2, completed: 3 });
    expect(s.stuck_jobs).toBe(1);
    expect(s.stages[0]).toEqual({
      stage: "scanning",
      runs: 2,
      avg_duration_ms: 1500,
      input_tokens: 100,
      output_tokens: 40,
    });
    expect(s.failures).toEqual([{ code: "fetch_failed", jobs: 1 }]);
    expect(s.cost.charged_credits).toBe(30);
  });

  test("an empty database yields zeros and a null queue age", async () => {
    const s = await collectMetrics(fakeTx([[], [], [], []]), { now });
    expect(s.queue).toEqual({ depth: 0, oldest_age_seconds: null });
    expect(s.stuck_jobs).toBe(0);
    expect(s.stages).toEqual([]);
    expect(s.cost.charged_credits).toBe(0);
  });
});

describe("alerts (RNF-29)", () => {
  const snapshot = (over: Partial<MetricsSnapshot> = {}): MetricsSnapshot => ({
    taken_at: "2026-01-01T12:00:00.000Z",
    queue: { depth: 0, oldest_age_seconds: null },
    jobs_by_status: {},
    stuck_jobs: 0,
    stages: [],
    failures: [],
    cost: { charged_credits: 0 },
    ...over,
  });

  test("a healthy snapshot raises nothing", () => {
    expect(evaluateAlerts(snapshot())).toEqual([]);
  });

  test("an old queue entry fires queue_stalled at critical", () => {
    const alerts = evaluateAlerts(
      snapshot({
        queue: {
          depth: 1,
          oldest_age_seconds: DEFAULT_THRESHOLDS.queue_age_seconds + 1,
        },
      }),
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      code: "queue_stalled",
      severity: "critical",
      observed: DEFAULT_THRESHOLDS.queue_age_seconds + 1,
      threshold: DEFAULT_THRESHOLDS.queue_age_seconds,
    });
  });

  test("a live job without heartbeat fires job_stuck", () => {
    const alerts = evaluateAlerts(snapshot({ stuck_jobs: 2 }));
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ code: "job_stuck", observed: 2 });
  });

  test("thresholds are adjustable per deployment", () => {
    const alerts = evaluateAlerts(
      snapshot({ queue: { depth: 1, oldest_age_seconds: 60 } }),
      { queue_age_seconds: 10, stuck_seconds: 10 },
    );
    expect(alerts.map((a) => a.code)).toEqual(["queue_stalled"]);
  });
});
