import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import type { Kysely } from "kysely";
import { auditTrail } from "../../src/app/audit/audit.repository";
import { grantManual } from "../../src/app/credits/admin";
import { availableCredits } from "../../src/app/credits/ledger";
import { jobUsage, recordUsage } from "../../src/app/credits/meter";
import {
  type Database,
  TenantTx,
  createDb,
} from "../../src/app/database/database";
import { migrateUp } from "../../src/db/migrate";

// KAN-48: atribuição manual de crédito e medição de uso.

const url = process.env.TEST_DATABASE_URL;
const safe = url !== undefined && /\/[^/?]*test[^/?]*(\?|$)/.test(url);
const real = safe ? describe : describe.skip;
const uuid = () => crypto.randomUUID();

real("manual grant + usage meter (KAN-48)", () => {
  const tenant = uuid();
  const repo = uuid();
  let admin: Kysely<Database>;
  let raw: SQL;
  let tx: TenantTx;
  let jobId: string;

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
        name: "t",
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
        status: "queued",
        scope: {},
        band: "S",
        max_attempts: 3,
        attempt: 0,
        reserved_credits: "0",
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
    tx = new TenantTx(admin);
  });

  afterAll(async () => {
    await admin.destroy();
    await raw.close();
  });

  const operatorId = uuid();

  test("manual grant adds credit and creates an audit entry", async () => {
    await tx.run(tenant, async (t) => {
      await grantManual(t, {
        tenantId: tenant,
        operatorId,
        amount: 500n,
        reason: "Initial credit allocation",
        ref: "contract-42",
      });
    });
    const balance = await tx.run(tenant, (t) =>
      availableCredits(t, { tenantId: tenant }),
    );
    expect(balance).toBe(500n);

    const trail = await tx.run(tenant, (t) =>
      auditTrail(t, { tenantId: tenant }),
    );
    expect(trail.length).toBe(1);
    expect(trail[0].action).toBe("grant_credit");
    expect(trail[0].actor_id).toBe(operatorId);
    expect((trail[0].params as Record<string, unknown>).amount).toBe(500);
  });

  test("manual grant refuses empty reason", async () => {
    await expect(
      tx.run(tenant, (t) =>
        grantManual(t, {
          tenantId: tenant,
          operatorId,
          amount: 100n,
          reason: "  ",
        }),
      ),
    ).rejects.toThrow("reason is required");
  });

  test("usage meter accumulates per job", async () => {
    await tx.run(tenant, async (t) => {
      await recordUsage(t, tenant, jobId, {
        stage: "scanning",
        model_id: "gpt-4o",
        input_tokens: 1000,
        output_tokens: 200,
        duration_ms: 5000,
        files_read: 50,
        lines_read: 3000,
      });
      await recordUsage(t, tenant, jobId, {
        stage: "analyzing",
        model_id: "gpt-4o",
        input_tokens: 2000,
        output_tokens: 800,
        cache_tokens: 500,
        duration_ms: 12000,
        files_read: 30,
        lines_read: 1500,
        findings_count: 7,
      });
    });
    const summary = await tx.run(tenant, (t) => jobUsage(t, tenant, jobId));
    expect(summary.total_input_tokens).toBe(3000);
    expect(summary.total_output_tokens).toBe(1000);
    expect(summary.total_cache_tokens).toBe(500);
    expect(summary.total_duration_ms).toBe(17000);
    expect(summary.total_files_read).toBe(80);
    expect(summary.total_lines_read).toBe(4500);
    expect(summary.total_findings).toBe(7);
    expect(summary.total_prs).toBe(0);
  });

  test("RLS isolates another tenant from the usage", async () => {
    const other = uuid();
    await admin
      .insertInto("tenants")
      .values({
        id: other,
        name: "b",
        status: "active",
        key_ref: null,
        quotas: {},
      })
      .execute();
    const summary = await tx.run(other, (t) => jobUsage(t, other, jobId));
    expect(summary.total_input_tokens).toBe(0);
  });
});
