import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import type { Kysely } from "kysely";
import {
  type PricingInputs,
  efficiencyByModel,
  efficiencyBySkill,
  jobMargin,
  tenantMargin,
} from "../../src/app/credits/cost-panel";
import {
  grantCredits,
  reserveCredits,
  settleCredits,
} from "../../src/app/credits/ledger";
import { recordUsage } from "../../src/app/credits/meter";
import {
  type Database,
  TenantTx,
  createDb,
} from "../../src/app/database/database";
import { createAppDb, resetSchemaWithAppRole } from "../helpers/rls-role";

// KAN-89: margem por job/cliente e eficiência por modelo/skill, sobre o
// ledger (KAN-47) e a telemetria (KAN-88) reais.

const url = process.env.TEST_DATABASE_URL;
const safe = url !== undefined && /\/[^/?]*test[^/?]*(\?|$)/.test(url);
const real = safe ? describe : describe.skip;

const uuid = () => crypto.randomUUID();

const pricing: PricingInputs = {
  creditValueCents: 2,
  pricePerInputTokenCents: 0.01,
  pricePerOutputTokenCents: 0.02,
};

real("cost panel (KAN-89)", () => {
  const tenant = uuid();
  const repo = uuid();
  let admin: Kysely<Database>;
  let raw: SQL;
  let tx: TenantTx;
  let jobId: string;

  beforeAll(async () => {
    await resetSchemaWithAppRole(url as string);
    raw = new SQL(url as string);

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
    jobId = uuid();
    await admin
      .insertInto("jobs")
      .values({
        id: jobId,
        tenant_id: tenant,
        repository_id: repo,
        commit_sha: "sha",
        mode: "scan",
        status: "analyzing",
        scope: {},
        band: "S",
        max_attempts: 3,
        attempt: 0,
        reserved_credits: "0",
        charged_credits: null,
        claimed_by: null,
        heartbeat_at: null,
      })
      .execute();
    tx = new TenantTx(createAppDb(url as string));

    await tx.run(tenant, async (t) => {
      await grantCredits(
        t,
        { tenantId: tenant },
        { amount: 1000n, entryType: "topup" },
      );
      await reserveCredits(t, { tenantId: tenant }, { jobId, cap: 100n });
      // 1000 input + 200 output a 0.01/0.02 => custo 10 + 4 = 14 créditos de
      // consumo medido; settleCredits debita isso com margem 1 (sem arredondar
      // para cima), libera o resto da reserva.
      await settleCredits(
        t,
        { tenantId: tenant },
        {
          jobId,
          measured: 14n,
          margin: 1,
        },
      );
      await recordUsage(t, tenant, jobId, {
        stage: "analysis",
        model_id: "cheap-model",
        input_tokens: 1000,
        output_tokens: 200,
        cache_tokens: 500,
        turns: 4,
        context_tokens: 3000,
        skills: [{ id: "hive-review", version: "1.0.0" }],
      });
    });
  });

  afterAll(async () => {
    await admin.destroy();
    await raw.close();
  });

  test("jobMargin compares what was charged to the estimated provider cost", async () => {
    const margin = await tx.run(tenant, (t) =>
      jobMargin(
        t,
        tenant,
        jobId,
        { input_tokens: 1000, output_tokens: 200, cache_tokens: 500 },
        pricing,
      ),
    );
    expect(margin.chargedCredits).toBe(14n);
    expect(margin.chargedCents).toBe(28);
    expect(margin.estimatedCostCents).toBeCloseTo(1000 * 0.01 + 200 * 0.02, 6);
    expect(margin.marginCents).toBeCloseTo(28 - (1000 * 0.01 + 200 * 0.02), 6);
    expect(margin.cacheHitRate).toBeCloseTo(500 / 1500, 6);
  });

  test("efficiencyByModel reports cache hit rate and averages per model", async () => {
    const byModel = await tx.run(tenant, (t) =>
      efficiencyByModel(t, tenant, {
        from: new Date(Date.now() - 86_400_000),
        to: new Date(Date.now() + 86_400_000),
      }),
    );
    const cheap = byModel["cheap-model"];
    expect(cheap?.avgTurns).toBe(4);
    expect(cheap?.avgContextTokens).toBe(3000);
    expect(cheap?.cacheHitRate).toBeCloseTo(500 / 1500, 6);
  });

  test("efficiencyBySkill reports the same shape per skill", async () => {
    const bySkill = await tx.run(tenant, (t) =>
      efficiencyBySkill(t, tenant, {
        from: new Date(Date.now() - 86_400_000),
        to: new Date(Date.now() + 86_400_000),
      }),
    );
    expect(bySkill["hive-review@1.0.0"]?.avgTurns).toBe(4);
  });

  test("tenantMargin sums the whole tenant in the period", async () => {
    const margin = await tx.run(tenant, (t) =>
      tenantMargin(
        t,
        tenant,
        {
          from: new Date(Date.now() - 86_400_000),
          to: new Date(Date.now() + 86_400_000),
        },
        pricing,
      ),
    );
    expect(margin.chargedCents).toBe(28);
    expect(margin.estimatedCostCents).toBeCloseTo(1000 * 0.01 + 200 * 0.02, 6);
  });
});
