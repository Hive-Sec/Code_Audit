import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Kysely } from "kysely";
import { sql } from "kysely";
import {
  InsufficientCredits,
  availableCredits,
  availableFrom,
  debitCredits,
  debitFor,
  grantCredits,
  outstandingFrom,
  releaseCredits,
  reserveCredits,
  settleCredits,
} from "../../src/app/credits/ledger";
import {
  type Database,
  TenantTx,
  createDb,
} from "../../src/app/database/database";
import { migrateUp } from "../../src/db/migrate";

// KAN-47: reserva, débito, liberação e teto no razão append-only (RN-10..12).

describe("ledger arithmetic (RN-10..12)", () => {
  test("available is the plain sum, because a reservation is booked negative", () => {
    expect(
      availableFrom([
        { job_id: null, entry_type: "topup", amount: 100n },
        { job_id: "j", entry_type: "reserve", amount: -60n },
        { job_id: "j", entry_type: "debit", amount: -10n },
      ]),
    ).toBe(30n);
  });

  test("outstanding is what is left of the reservation of one job", () => {
    expect(
      outstandingFrom([
        { job_id: "j", entry_type: "reserve", amount: -60n },
        { job_id: "j", entry_type: "debit", amount: -10n },
      ]),
    ).toBe(50n);
    // Depois de liberar tudo não sobra reserva aberta, nem valor negativo.
    expect(
      outstandingFrom([
        { job_id: "j", entry_type: "reserve", amount: -60n },
        { job_id: "j", entry_type: "release", amount: 60n },
      ]),
    ).toBe(0n);
  });

  test("debit applies the margin, rounds up, and stops at the cap", () => {
    expect(debitFor(100n, 1.3, 1_000n)).toBe(130n);
    expect(debitFor(101n, 1.3, 1_000n)).toBe(132n);
    // Teto manda: consumo medido acima da faixa não cobra mais que a reserva.
    expect(debitFor(10_000n, 1.3, 200n)).toBe(200n);
    expect(debitFor(0n, 1.3, 200n)).toBe(0n);
  });

  test("nonsense input is refused", () => {
    expect(() => debitFor(-1n, 1.3, 10n)).toThrow("measured credits");
    expect(() => debitFor(10n, 0.9, 10n)).toThrow("margin");
    expect(() => debitFor(10n, Number.NaN, 10n)).toThrow("margin");
  });
});

const url = process.env.TEST_DATABASE_URL;
const safe = url !== undefined && /\/[^/?]*test[^/?]*(\?|$)/.test(url);
const real = safe ? describe : describe.skip;

const uuid = () => crypto.randomUUID();

real("credit ledger persistence (KAN-47)", () => {
  const tenant = uuid();
  const other = uuid();
  const repo = uuid();
  const ctx = { tenantId: tenant };
  let admin: Kysely<Database>;
  let tx: TenantTx;
  let reservedJob = "";

  const newJob = async (tenantId = tenant) => {
    const id = uuid();
    await admin
      .insertInto("jobs")
      .values({
        id,
        tenant_id: tenantId,
        repository_id: repo,
        commit_sha: "sha",
        mode: "scan",
        status: "queued",
        scope: {},
        band: "S",
        max_attempts: 3,
        attempt: 0,
        reserved_credits: "60",
        charged_credits: null,
        claimed_by: null,
        heartbeat_at: null,
        failure_code: null,
        prompt_version: null,
        catalog_version: null,
        tool_versions: null,
        model_ids: null,
        created_by: null,
        finished_at: null,
      })
      .execute();
    return id;
  };

  beforeAll(async () => {
    const setup = createDb(url as string);
    await sql`drop schema if exists public cascade`.execute(setup);
    await sql`create schema public`.execute(setup);
    await migrateUp(setup as unknown as Parameters<typeof migrateUp>[0]);
    await setup.destroy();

    admin = createDb(url as string);
    await admin
      .insertInto("tenants")
      .values([
        { id: tenant, name: "a", status: "active", key_ref: null, quotas: {} },
        { id: other, name: "b", status: "active", key_ref: null, quotas: {} },
      ])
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
  });

  afterAll(async () => {
    await admin.destroy();
  });

  const ledger = () =>
    tx.run(tenant, async (t) => {
      const rows = await t
        .selectFrom("credit_ledger")
        .select(["entry_type", "amount", "job_id"])
        .orderBy("id", "asc")
        .execute();
      return rows.map((r) => ({
        job: r.job_id,
        type: r.entry_type,
        amount: BigInt(r.amount),
      }));
    });

  const available = () => tx.run(tenant, (t) => availableCredits(t, ctx));

  test("grant tops the balance up and the ledger keeps the entry", async () => {
    await tx.run(tenant, (t) =>
      grantCredits(t, ctx, { amount: 100n, entryType: "topup", ref: "pix-1" }),
    );
    expect(await available()).toBe(100n);
    expect(await ledger()).toEqual([
      { job: null, type: "topup", amount: 100n },
    ]);
  });

  test("reserving the band cap takes it out of the available balance", async () => {
    reservedJob = await newJob();
    const reserved = await tx.run(tenant, (t) =>
      reserveCredits(t, ctx, { jobId: reservedJob, cap: 60n }),
    );
    expect(reserved).toBe(60n);
    expect(await available()).toBe(40n);
    expect((await ledger()).at(-1)).toEqual({
      job: reservedJob,
      type: "reserve",
      amount: -60n,
    });
  });

  test("reserving the same job twice does not reserve twice", async () => {
    const again = await tx.run(tenant, (t) =>
      reserveCredits(t, ctx, { jobId: reservedJob, cap: 60n }),
    );
    expect(again).toBe(60n);
    expect(await available()).toBe(40n);
    expect((await ledger()).filter((e) => e.type === "reserve")).toHaveLength(
      1,
    );
  });

  test("a reservation above the balance is refused (gate 2)", async () => {
    const job = await newJob();
    await expect(
      tx.run(tenant, (t) => reserveCredits(t, ctx, { jobId: job, cap: 41n })),
    ).rejects.toThrow(InsufficientCredits);
    expect(await available()).toBe(40n);
  });

  test("settle debits the measured consumption and returns the leftover", async () => {
    const job = await newJob();
    await tx.run(tenant, (t) =>
      reserveCredits(t, ctx, { jobId: job, cap: 30n }),
    );
    const { debited, released } = await tx.run(tenant, (t) =>
      settleCredits(t, ctx, { jobId: job, measured: 10n, margin: 1.3 }),
    );
    expect(debited).toBe(13n);
    expect(released).toBe(17n);
    expect(await available()).toBe(27n);
    expect((await ledger()).filter((e) => e.job === job)).toEqual([
      { job, type: "reserve", amount: -30n },
      { job, type: "debit", amount: -13n },
      { job, type: "release", amount: 17n },
    ]);
  });

  test("the debit never goes past the cap", async () => {
    const job = await newJob();
    await tx.run(tenant, (t) =>
      reserveCredits(t, ctx, { jobId: job, cap: 5n }),
    );
    const debited = await tx.run(tenant, (t) =>
      debitCredits(t, ctx, { jobId: job, measured: 1_000_000n, margin: 1.3 }),
    );
    expect(debited).toBe(5n);
    expect(await available()).toBe(22n);
  });

  test("failure releases the whole reservation (RN-12)", async () => {
    const job = await newJob();
    await tx.run(tenant, (t) =>
      reserveCredits(t, ctx, { jobId: job, cap: 7n }),
    );
    expect(
      await tx.run(tenant, (t) => releaseCredits(t, ctx, { jobId: job })),
    ).toBe(7n);
    // Liberar de novo não devolve crédito duas vezes.
    expect(
      await tx.run(tenant, (t) => releaseCredits(t, ctx, { jobId: job })),
    ).toBe(0n);
    expect(await available()).toBe(22n);
  });

  test("another tenant's job is not reachable through this ledger (RLS)", async () => {
    const otherJob = await newJob(other);
    await expect(
      tx.run(tenant, (t) =>
        reserveCredits(t, ctx, { jobId: otherJob, cap: 1n }),
      ),
    ).rejects.toThrow();
    expect(await available()).toBe(22n);
  });

  test("the ledger refuses update and delete", async () => {
    await expect(
      admin.updateTable("credit_ledger").set({ amount: "1" }).execute(),
    ).rejects.toThrow("append-only");
    await expect(admin.deleteFrom("credit_ledger").execute()).rejects.toThrow(
      "append-only",
    );
  });
});
