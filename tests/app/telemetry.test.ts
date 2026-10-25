import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import type { Kysely } from "kysely";
import {
  recordUsage,
  usageByDay,
  usageByModel,
  usageBySkill,
  usageByStage,
} from "../../src/app/credits/meter";
import {
  type Database,
  TenantTx,
  createDb,
} from "../../src/app/database/database";
import { createAppDb, resetSchemaWithAppRole } from "../helpers/rls-role";

// KAN-88 (RF-IA-15): telemetria por job, etapa, modelo, skill, tenant e dia.

const url = process.env.TEST_DATABASE_URL;
const safe = url !== undefined && /\/[^/?]*test[^/?]*(\?|$)/.test(url);
const real = safe ? describe : describe.skip;

const uuid = () => crypto.randomUUID();

real("agent telemetry (KAN-88)", () => {
  const tenant = uuid();
  const repo = uuid();
  let admin: Kysely<Database>;
  let raw: SQL;
  let tx: TenantTx;
  let jobA: string;
  let jobB: string;

  const newJob = async () => {
    const id = uuid();
    await admin
      .insertInto("jobs")
      .values({
        id,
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
    return id;
  };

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
    tx = new TenantTx(createAppDb(url as string));
    jobA = await newJob();
    jobB = await newJob();

    await tx.run(tenant, async (t) => {
      await recordUsage(t, tenant, jobA, {
        stage: "triage",
        model_id: "cheap-model",
        input_tokens: 1000,
        output_tokens: 200,
        turns: 3,
        context_tokens: 4000,
        prompt_version: "v1",
        pi_version: "1.3.0",
        extension_version: "1.0.0",
        skills: [{ id: "hive-review", version: "1.0.0" }],
      });
      await recordUsage(t, tenant, jobA, {
        stage: "analysis",
        model_id: "strong-model",
        input_tokens: 5000,
        output_tokens: 1500,
        cache_tokens: 2000,
        turns: 8,
        skills: [
          { id: "hive-review", version: "1.0.0" },
          { id: "hive-vuln-sqli", version: "1.0.0" },
        ],
      });
      await recordUsage(t, tenant, jobB, {
        stage: "triage",
        model_id: "cheap-model",
        input_tokens: 300,
        output_tokens: 50,
      });
    });
  });

  afterAll(async () => {
    await admin.destroy();
    await raw.close();
  });

  test("records turns, context size, versions and skills without any free text", async () => {
    const row = await admin
      .selectFrom("usage_meter")
      .selectAll()
      .where("job_id", "=", jobA)
      .where("stage", "=", "triage")
      .executeTakeFirstOrThrow();
    expect(row.turns).toBe(3);
    expect(row.context_tokens).toBe(4000);
    expect(row.prompt_version).toBe("v1");
    expect(row.pi_version).toBe("1.3.0");
    expect(row.extension_version).toBe("1.0.0");
    expect(row.skills).toEqual([{ id: "hive-review", version: "1.0.0" }]);
  });

  test("usageByStage sums tokens per stage within one job", async () => {
    const byStage = await tx.run(tenant, (t) => usageByStage(t, tenant, jobA));
    expect(byStage.triage).toEqual({
      input_tokens: 1000,
      output_tokens: 200,
      cache_tokens: 0,
    });
    expect(byStage.analysis).toEqual({
      input_tokens: 5000,
      output_tokens: 1500,
      cache_tokens: 2000,
    });
  });

  test("usageByModel sums tokens per model across jobs in the tenant", async () => {
    const byModel = await tx.run(tenant, (t) =>
      usageByModel(t, tenant, {
        from: new Date(Date.now() - 86_400_000),
        to: new Date(Date.now() + 86_400_000),
      }),
    );
    expect(byModel["cheap-model"]).toEqual({
      input_tokens: 1300,
      output_tokens: 250,
      cache_tokens: 0,
    });
    expect(byModel["strong-model"]).toEqual({
      input_tokens: 5000,
      output_tokens: 1500,
      cache_tokens: 2000,
    });
  });

  test("usageBySkill attributes the whole stage's tokens to each skill loaded in it", async () => {
    const bySkill = await tx.run(tenant, (t) =>
      usageBySkill(t, tenant, {
        from: new Date(Date.now() - 86_400_000),
        to: new Date(Date.now() + 86_400_000),
      }),
    );
    // hive-review participou das duas etapas do jobA: soma as duas.
    expect(bySkill["hive-review@1.0.0"]).toEqual({
      input_tokens: 6000,
      output_tokens: 1700,
      cache_tokens: 2000,
    });
    expect(bySkill["hive-vuln-sqli@1.0.0"]).toEqual({
      input_tokens: 5000,
      output_tokens: 1500,
      cache_tokens: 2000,
    });
  });

  test("usageByDay groups by calendar day", async () => {
    const byDay = await tx.run(tenant, (t) =>
      usageByDay(t, tenant, {
        from: new Date(Date.now() - 86_400_000),
        to: new Date(Date.now() + 86_400_000),
      }),
    );
    const today = new Date().toISOString().slice(0, 10);
    expect(byDay[today]).toEqual({
      input_tokens: 6300,
      output_tokens: 1750,
      cache_tokens: 2000,
    });
  });

  test("no free text sneaks into the telemetry row (only ids/versions, never a prompt or code snippet)", async () => {
    const row = await admin
      .selectFrom("usage_meter")
      .selectAll()
      .where("job_id", "=", jobA)
      .where("stage", "=", "triage")
      .executeTakeFirstOrThrow();
    // Só os campos esperados têm texto; nenhum deles é um prompt de verdade
    // (o próprio SYSTEM_PROMPT, uma evidência, um trecho de código).
    const textFields = [
      row.model_id,
      row.prompt_version,
      row.pi_version,
      row.extension_version,
    ]
      .filter((v): v is string => typeof v === "string")
      .join(" ");
    expect(textFields.length).toBeLessThan(100);
    expect(textFields).not.toContain("IDENTITY");
    expect(textFields).not.toContain("\n");
  });
});
