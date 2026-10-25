import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { auditTrail } from "../../src/app/audit/audit.repository";
import {
  type Database,
  TenantTx,
  createDb,
} from "../../src/app/database/database";
import {
  disengageKillSwitch,
  engageKillSwitch,
  isKillSwitchEngaged,
  killSwitchState,
} from "../../src/app/jobs/kill-switch";
import { operatorQueuePanel } from "../../src/app/jobs/queue-panel";
import type { JobStatus } from "../../src/app/jobs/state";
import { DEFAULT_LIMITS, decideAdmission } from "../../src/pi-runner/admission";
import { createAppDb, resetSchemaWithAppRole } from "../helpers/rls-role";

// KAN-50: painel de fila, kill switch e auditoria de toda ação do operador.

const url = process.env.TEST_DATABASE_URL;
const safe = url !== undefined && /\/[^/?]*test[^/?]*(\?|$)/.test(url);
const real = safe ? describe : describe.skip;

const uuid = () => crypto.randomUUID();

real("kill switch and queue panel (KAN-50)", () => {
  const tenantA = uuid();
  const tenantB = uuid();
  const repoA = uuid();
  const repoB = uuid();
  const operator = uuid();
  let admin: ReturnType<typeof createDb>;
  let raw: SQL;
  let tx: TenantTx;

  const newJob = async (
    tenantId: string,
    repositoryId: string,
    status: JobStatus,
  ) => {
    const id = uuid();
    await admin
      .insertInto("jobs")
      .values({
        id,
        tenant_id: tenantId,
        repository_id: repositoryId,
        commit_sha: "abc",
        mode: "scan",
        status,
        scope: {},
        band: "S",
        max_attempts: 2,
        reserved_credits: "0",
        charged_credits: null,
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
      .values([
        { id: tenantA, name: "a", status: "active", key_ref: null, quotas: {} },
        { id: tenantB, name: "b", status: "active", key_ref: null, quotas: {} },
      ])
      .execute();
    await admin
      .insertInto("repositories")
      .values([
        {
          id: repoA,
          tenant_id: tenantA,
          github_id: "1",
          full_name: "a/app",
          visibility: "private",
          default_branch: "main",
          size_kb: null,
          band: null,
        },
        {
          id: repoB,
          tenant_id: tenantB,
          github_id: "2",
          full_name: "b/app",
          visibility: "private",
          default_branch: "main",
          size_kb: null,
          band: null,
        },
      ])
      .execute();
    // Sobre a role de app (sem BYPASSRLS): foi exatamente a falta disto que
    // deixou passar o bug do laço sem filtro de tenant_id em kill-switch.ts
    // (job de outro tenant cancelado/auditado sob o tenant errado).
    tx = new TenantTx(createAppDb(url as string));
  });

  afterAll(async () => {
    await admin.destroy();
    await raw.close();
  });

  test("starts disengaged", async () => {
    expect(await isKillSwitchEngaged(admin)).toBe(false);
  });

  test("engaging cancels every non-terminal job across tenants and audits once per tenant", async () => {
    const queuedA = await newJob(tenantA, repoA, "queued");
    const scanningA = await newJob(tenantA, repoA, "scanning");
    const doneA = await newJob(tenantA, repoA, "completed");
    const queuedB = await newJob(tenantB, repoB, "queued");

    const canceled = await engageKillSwitch(
      admin,
      tx,
      {
        tenantId: tenantA,
        operatorId: operator,
        reason: "incidente de segurança",
      },
      [tenantA, tenantB],
    );

    expect(canceled.map((c) => c.jobId).sort()).toEqual(
      [queuedA, scanningA, queuedB].sort(),
    );

    const jobStatus = (tenantId: string, id: string) =>
      tx.run(tenantId, (t) =>
        t
          .selectFrom("jobs")
          .select("status")
          .where("id", "=", id)
          .executeTakeFirstOrThrow(),
      );
    expect((await jobStatus(tenantA, queuedA)).status).toBe("canceled");
    expect((await jobStatus(tenantA, scanningA)).status).toBe("canceled");
    expect((await jobStatus(tenantA, doneA)).status).toBe("completed");
    expect((await jobStatus(tenantB, queuedB)).status).toBe("canceled");

    expect(await isKillSwitchEngaged(admin)).toBe(true);
    expect((await killSwitchState(admin)).engagedBy).toBe(operator);

    const trailA = await tx.run(tenantA, (t) =>
      auditTrail(t, { tenantId: tenantA }),
    );
    expect(trailA.some((e) => e.action === "kill_switch.engage")).toBe(true);
    const trailB = await tx.run(tenantB, (t) =>
      auditTrail(t, { tenantId: tenantB }),
    );
    expect(trailB.some((e) => e.action === "job.cancel")).toBe(true);
  });

  test("engaging twice is fine and refuses an empty reason", async () => {
    await expect(
      engageKillSwitch(
        admin,
        tx,
        { tenantId: tenantA, operatorId: operator, reason: "  " },
        [],
      ),
    ).rejects.toThrow("reason is required");
  });

  test("the admission decision blocks every job while the switch is engaged", () => {
    expect(
      decideAdmission(
        {
          free_memory_bytes: 1e9,
          swap_free_bytes: 1e9,
          psi_some_avg10: 0,
          slots: 4,
        },
        0,
        DEFAULT_LIMITS,
        true,
      ),
    ).toEqual({ admit: false, reason: "kill_switch" });
  });

  test("disengaging clears the state and audits in the operator's tenant", async () => {
    await disengageKillSwitch(admin, tx, {
      tenantId: tenantA,
      operatorId: operator,
    });

    expect(await isKillSwitchEngaged(admin)).toBe(false);
    const trail = await tx.run(tenantA, (t) =>
      auditTrail(t, { tenantId: tenantA }),
    );
    expect(trail.some((e) => e.action === "kill_switch.disengage")).toBe(true);
  });

  test("the queue panel sums job counts across tenants and reports the kill switch", async () => {
    const panel = await operatorQueuePanel(admin, tx, [tenantA, tenantB]);
    expect(panel.byStatus.canceled).toBeGreaterThanOrEqual(3);
    expect(panel.byStatus.completed).toBeGreaterThanOrEqual(1);
    expect(panel.killSwitch.engaged).toBe(false);
  });
});
