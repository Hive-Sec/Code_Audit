import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import type { Kysely } from "kysely";
import { auditTrail } from "../../src/app/audit/audit.repository";
import {
  type Database,
  TenantTx,
  createDb,
} from "../../src/app/database/database";
import { parseMasterKey } from "../../src/app/findings/evidence";
import {
  InvalidFindingStatus,
  saveFindings,
  setFindingStatus,
} from "../../src/app/findings/findings.repository";
import type { Finding } from "../../src/normalizer/normalize";
import { FAKE_EVIDENCE_MASTER_KEY } from "../helpers/fake-secrets";
import { createAppDb, resetSchemaWithAppRole } from "../helpers/rls-role";

// KAN-90 (RF-FND-05): avança o ciclo de vida do finding, com auditoria e
// motivo de dispensa obrigatório para false_positive/risk_accepted.

const url = process.env.TEST_DATABASE_URL;
const safe = url !== undefined && /\/[^/?]*test[^/?]*(\?|$)/.test(url);
const real = safe ? describe : describe.skip;

const uuid = () => crypto.randomUUID();
const KEY = parseMasterKey(FAKE_EVIDENCE_MASTER_KEY);

real("finding status lifecycle (KAN-90)", () => {
  const tenant = uuid();
  const repo = uuid();
  const operator = uuid();
  let admin: Kysely<Database>;
  let raw: SQL;
  let tx: TenantTx;
  let jobId: string;
  let findingId: string;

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

    const ctx = { tenantId: tenant, jobId, repositoryId: repo, masterKey: KEY };
    const f: Finding = {
      id: uuid(),
      fingerprint: "f".repeat(64),
      source: "agent",
      rule_id: "hive-vuln-sqli",
      title: "SQL injection",
      severity: "high",
      cvss: null,
      file: "src/db.ts",
      line_start: 10,
      line_end: 11,
      evidence: "query",
      impact: "i",
      fix_text: "f",
      confidence: "high",
      patch_id: null,
      skill_id: "hive-vuln-sqli",
      skill_version: "1.0.0",
    };
    findingId = f.id;
    await tx.run(tenant, (t) => saveFindings(t, ctx, [f]));
  });

  afterAll(async () => {
    await admin.destroy();
    await raw.close();
  });

  test("marking false_positive without a reason is refused", async () => {
    await expect(
      tx.run(tenant, (t) =>
        setFindingStatus(
          t,
          { tenantId: tenant, jobId, repositoryId: repo, masterKey: KEY },
          {
            findingId,
            status: "false_positive",
            actorId: operator,
            actorType: "operator",
          },
        ),
      ),
    ).rejects.toThrow(InvalidFindingStatus);
  });

  test("advancing to in_fix needs no reason and is audited", async () => {
    await tx.run(tenant, (t) =>
      setFindingStatus(
        t,
        { tenantId: tenant, jobId, repositoryId: repo, masterKey: KEY },
        {
          findingId,
          status: "in_fix",
          actorId: operator,
          actorType: "operator",
        },
      ),
    );
    const row = await admin
      .selectFrom("findings")
      .select(["status", "dismiss_reason"])
      .where("id", "=", findingId)
      .executeTakeFirstOrThrow();
    expect(row.status).toBe("in_fix");
    expect(row.dismiss_reason).toBeNull();

    const trail = await tx.run(tenant, (t) =>
      auditTrail(t, { tenantId: tenant }),
    );
    expect(
      trail.some(
        (e) => e.action === "finding.status" && e.target === findingId,
      ),
    ).toBe(true);
  });

  test("marking false_positive with a reason records it", async () => {
    await tx.run(tenant, (t) =>
      setFindingStatus(
        t,
        { tenantId: tenant, jobId, repositoryId: repo, masterKey: KEY },
        {
          findingId,
          status: "false_positive",
          actorId: operator,
          actorType: "operator",
          dismissReason: "not reachable from untrusted input",
        },
      ),
    );
    const row = await admin
      .selectFrom("findings")
      .select(["status", "dismiss_reason"])
      .where("id", "=", findingId)
      .executeTakeFirstOrThrow();
    expect(row.status).toBe("false_positive");
    expect(row.dismiss_reason).toBe("not reachable from untrusted input");
  });

  test("an unknown status is refused by the database check constraint", async () => {
    await expect(
      admin
        .updateTable("findings")
        .set({ status: "deleted_forever" })
        .where("id", "=", findingId)
        .execute(),
    ).rejects.toThrow();
  });
});
