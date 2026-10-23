import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { grantCredits, reserveCredits } from "../../src/app/credits/ledger";
import { recordUsage } from "../../src/app/credits/meter";
import {
  type Database,
  TenantTx,
  createDb,
} from "../../src/app/database/database";
import {
  JobFinished,
  JobNotFound,
  cancelJob,
  planControl,
  resumeJob,
} from "../../src/app/jobs/control";
import { JOB_STATUSES, type JobStatus } from "../../src/app/jobs/state";
import { migrateUp } from "../../src/db/migrate";

// KAN-68: cancelar e retomar pela janela, sem inventar transição.

describe("control plan (pure)", () => {
  test("cancel releases the reservation before ANALYZE", () => {
    expect(planControl("queued", "cancel")).toEqual({
      to: "canceled",
      effect: "release",
    });
    expect(planControl("scanning", "cancel")).toEqual({
      to: "canceled",
      effect: "release",
    });
  });

  test("cancel after ANALYZE settles what was consumed", () => {
    for (const from of [
      "analyzing",
      "awaiting_approval",
      "publishing",
    ] as JobStatus[]) {
      expect(planControl(from, "cancel")).toEqual({
        to: "canceled",
        effect: "settle",
      });
    }
  });

  test("resume only sends a running job back to the queue", () => {
    for (const from of [
      "claimed",
      "fetching",
      "scanning",
      "analyzing",
    ] as JobStatus[]) {
      expect(planControl(from, "resume")).toEqual({
        to: "queued",
        effect: "none",
      });
    }
  });

  test("a terminal job is neither canceled nor resumed", () => {
    for (const status of [
      "completed",
      "failed",
      "canceled",
      "expired",
    ] as JobStatus[]) {
      expect(() => planControl(status, "cancel")).toThrow(JobFinished);
      expect(() => planControl(status, "resume")).toThrow(JobFinished);
    }
  });

  test("states without a resume path refuse it instead of forcing one", () => {
    // `awaiting_confirm -> queued` existe, mas é o gate 2 confirmando e
    // reservando de novo; resume não pode disparar reserva dupla.
    for (const status of [
      "draft",
      "awaiting_confirm",
      "queued",
    ] as JobStatus[]) {
      expect(() => planControl(status, "resume")).toThrow("invalid transition");
    }
  });

  test("every status has a defined answer for cancel", () => {
    for (const status of JOB_STATUSES) {
      let outcome: string;
      try {
        outcome = planControl(status, "cancel").to;
      } catch (error) {
        outcome = error instanceof JobFinished ? "finished" : "refused";
      }
      expect(["canceled", "finished"]).toContain(outcome);
    }
  });
});

const url = process.env.TEST_DATABASE_URL;
const maybe = url ? describe : describe.skip;

maybe("control over a real database", () => {
  let raw: SQL;
  let admin: ReturnType<typeof createDb>;
  let tx: TenantTx;
  const tenant = "11111111-1111-4111-8111-111111111111";
  const repo = "22222222-2222-4222-8222-222222222222";
  // `created_by` e `actor_id` são uuid no banco: nada de string literal.
  const operator = crypto.randomUUID();
  const ctx = { tenantId: tenant, actorId: operator };
  const credits = { tenantId: tenant, createdBy: operator };

  const newJob = async (status: JobStatus, reserved: bigint) => {
    // `jobs.id` não tem default: o uuid nasce aqui, como no resto da app.
    const id = crypto.randomUUID();
    await admin
      .insertInto("jobs")
      .values({
        id,
        tenant_id: tenant,
        repository_id: repo,
        commit_sha: "abc",
        mode: "scan",
        status,
        scope: {},
        band: "S",
        max_attempts: 2,
        reserved_credits: reserved.toString(),
        charged_credits: null,
      })
      .execute();
    return id;
  };

  const job = (id: string) =>
    tx.run(tenant, (t) =>
      t
        .selectFrom("jobs")
        .select(["status", "claimed_by", "heartbeat_at", "finished_at"])
        .where("id", "=", id)
        .executeTakeFirstOrThrow(),
    );

  const ledgerFor = (id: string) =>
    tx.run(tenant, async (t) => {
      const rows = await t
        .selectFrom("credit_ledger")
        .select(["entry_type", "amount"])
        .where("job_id", "=", id)
        .orderBy("id", "asc")
        .execute();
      return rows.map((r) => ({
        type: r.entry_type,
        amount: BigInt(r.amount),
      }));
    });

  beforeAll(async () => {
    raw = new SQL(url as string);
    await raw`drop schema if exists public cascade`;
    await raw`create schema public`;
    await migrateUp(raw);
    admin = createDb(url as string);
    await admin
      .insertInto("tenants")
      .values({
        id: tenant,
        name: "a",
        status: "active",
        key_ref: null,
        quotas: {},
      })
      .execute();
    await admin
      .insertInto("repositories")
      .values({
        id: repo,
        tenant_id: tenant,
        github_id: "1",
        full_name: "a/app",
        visibility: "private",
        default_branch: "main",
        size_kb: null,
        band: null,
      })
      .execute();
    tx = new TenantTx(admin);
    await tx.run(tenant, (t) =>
      grantCredits(t, credits, { amount: 1_000n, entryType: "topup" }),
    );
  });

  afterAll(async () => {
    await admin.destroy();
    await raw.close();
  });

  test("canceling a queued job releases the whole reservation", async () => {
    const id = await newJob("queued", 60n);
    await tx.run(tenant, (t) =>
      reserveCredits(t, credits, { jobId: id, cap: 60n }),
    );
    const result = await tx.run(tenant, (t) =>
      cancelJob(t, ctx, { jobId: id, reason: "user asked" }),
    );
    expect(result).toMatchObject({
      from: "queued",
      to: "canceled",
      effect: "release",
    });
    expect(result.released).toBe(60n);
    expect((await job(id)).status).toBe("canceled");
    expect((await ledgerFor(id)).at(-1)).toEqual({
      type: "release",
      amount: 60n,
    });
  });

  test("canceling after ANALYZE charges the measured tokens", async () => {
    const id = await newJob("analyzing", 100n);
    await tx.run(tenant, async (t) => {
      await reserveCredits(t, credits, { jobId: id, cap: 100n });
      await recordUsage(t, tenant, id, {
        stage: "analyzing",
        input_tokens: 30,
        output_tokens: 10,
      });
    });
    const result = await tx.run(tenant, (t) =>
      cancelJob(t, ctx, { jobId: id }),
    );
    expect(result.effect).toBe("settle");
    expect(result.debited).toBe(40n);
    expect(result.released).toBe(60n);
    expect((await ledgerFor(id)).map((e) => e.type)).toEqual([
      "reserve",
      "debit",
      "release",
    ]);
  });

  test("resuming an interrupted job puts it back in the queue", async () => {
    const id = await newJob("scanning", 50n);
    await tx.run(tenant, async (t) => {
      await t
        .updateTable("jobs")
        .set({ claimed_by: "runtime-1", heartbeat_at: new Date() })
        .where("id", "=", id)
        .execute();
    });
    const result = await tx.run(tenant, (t) =>
      resumeJob(t, ctx, { jobId: id }),
    );
    expect(result).toMatchObject({
      from: "scanning",
      to: "queued",
      effect: "none",
    });
    const row = await job(id);
    expect(row.status).toBe("queued");
    expect(row.claimed_by).toBeNull();
    expect(row.heartbeat_at).toBeNull();
    expect(row.finished_at).toBeNull();
  });

  test("both actions land in the audit trail with the outcome", async () => {
    const id = await newJob("queued", 10n);
    await tx.run(tenant, (t) => cancelJob(t, ctx, { jobId: id }));
    const events = await tx.run(tenant, (t) =>
      t
        .selectFrom("audit_events")
        .select(["action", "actor_id", "result"])
        .where("job_id", "=", id)
        .execute(),
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: "job.cancel",
      actor_id: operator,
    });
    expect(events[0].result).toMatchObject({ from: "queued", to: "canceled" });
  });

  test("a finished job comes back as JobFinished, not as an update", async () => {
    const id = await newJob("completed", 0n);
    await expect(
      tx.run(tenant, (t) => cancelJob(t, ctx, { jobId: id })),
    ).rejects.toThrow(JobFinished);
    expect((await job(id)).status).toBe("completed");
  });

  test("an unknown id is not found", async () => {
    await expect(
      tx.run(tenant, (t) =>
        resumeJob(t, ctx, { jobId: "33333333-3333-4333-8333-333333333333" }),
      ),
    ).rejects.toThrow(JobNotFound);
  });
});
