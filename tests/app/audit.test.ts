import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import type { Kysely } from "kysely";
import {
  appendAudit,
  auditTrail,
  verifyAudit,
} from "../../src/app/audit/audit.repository";
import {
  GENESIS,
  appendToChain,
  canonicalLine,
  chainFrom,
  hashEvent,
  stableStringify,
  verifyChain,
} from "../../src/app/audit/chain";
import {
  type Database,
  TenantTx,
  createDb,
} from "../../src/app/database/database";
import { createAppDb, resetSchemaWithAppRole } from "../helpers/rls-role";

// KAN-54: trilha de auditoria append-only com hash encadeado (RF-AUD-01..04, RNF-30).

const base = {
  tenant_id: "t",
  seq: 1,
  actor_type: "user" as const,
  actor_id: "u1",
  action: "create_job",
  target: "repo/app",
  job_id: null,
  params: { band: "S", mode: "scan" },
  result: { status: "queued" },
  created_at: "2026-10-20T12:00:00.000Z",
};

describe("audit hash chain (RNF-30)", () => {
  test("canonical line does not depend on key order", () => {
    expect(stableStringify({ a: 1, b: [2, { d: 4, c: 3 }] })).toBe(
      stableStringify({ b: [2, { c: 3, d: 4 }], a: 1 }),
    );
    expect(stableStringify({ x: undefined, y: null })).toBe('{"y":null}');
    expect(canonicalLine({ ...base })).toBe(
      canonicalLine({ ...base, params: { mode: "scan", band: "S" } }),
    );
  });

  test("the first event links to genesis and the next one links to it", () => {
    const first = appendToChain([], base);
    expect(first.prev_hash).toBe(GENESIS);
    expect(first.hash).toBe(hashEvent(GENESIS, base));

    const second = appendToChain([first], {
      ...base,
      seq: 2,
      action: "approve_gate",
    });
    expect(second.prev_hash).toBe(first.hash);
    expect(verifyChain([first, second])).toEqual({ ok: true });
  });

  test("any changed field breaks the hash of that line", () => {
    const first = appendToChain([], base);
    const second = appendToChain([first], { ...base, seq: 2 });
    // Troca o resultado de uma linha antiga: a verificação acusa exatamente ali.
    const tampered = { ...first, result: { status: "completed" } };
    expect(verifyChain([tampered, second])).toEqual({
      ok: false,
      seq: 1,
      reason: "hash does not match the content",
    });
  });

  test("a removed or reordered event breaks the link", () => {
    const first = appendToChain([], base);
    const second = appendToChain([first], { ...base, seq: 2 });
    const third = appendToChain([second], { ...base, seq: 3 });
    // Apagar a do meio deixa buraco na sequência: a cadeia para ali.
    expect(verifyChain([first, third])).toEqual({
      ok: false,
      seq: 3,
      reason: "sequence gap",
    });
    // Inverter a ordem quebra o elo e, na linha seguinte, a sequência.
    expect(verifyChain([second, first])).toEqual({
      ok: false,
      seq: 2,
      reason: "broken link to previous event",
    });
    // Reencadear apontando para o hash errado (seq contígua, elo quebrado).
    const relinked = chainFrom(GENESIS, { ...base, seq: 2 });
    expect(verifyChain([first, relinked])).toEqual({
      ok: false,
      seq: 2,
      reason: "broken link to previous event",
    });
    const forged = chainFrom(second.hash, { ...base, seq: 5 });
    expect(verifyChain([first, second, forged]).ok).toBe(false);
  });

  test("events of two tenants never form one chain", () => {
    const a = appendToChain([], base);
    const b = chainFrom(a.hash, { ...base, tenant_id: "other", seq: 2 });
    expect(verifyChain([a, b])).toEqual({
      ok: false,
      seq: 2,
      reason: "event belongs to another tenant",
    });
  });

  test("an empty chain is valid", () => {
    expect(verifyChain([])).toEqual({ ok: true });
  });
});

const url = process.env.TEST_DATABASE_URL;
const safe = url !== undefined && /\/[^/?]*test[^/?]*(\?|$)/.test(url);
const real = safe ? describe : describe.skip;

const uuid = () => crypto.randomUUID();

real("audit trail persistence (KAN-54)", () => {
  const tenant = uuid();
  const other = uuid();
  let admin: Kysely<Database>;
  let raw: SQL;
  let tx: TenantTx;

  const append = (action: string, jobId: string | null = null) =>
    tx.run(tenant, (t) =>
      appendAudit(
        t,
        { tenantId: tenant },
        { actor_type: "operator", action, job_id: jobId },
      ),
    );

  beforeAll(async () => {
    await resetSchemaWithAppRole(url as string);
    raw = new SQL(url as string);

    admin = createDb(url as string);
    await admin
      .insertInto("tenants")
      .values([
        { id: tenant, name: "a", status: "active", key_ref: null, quotas: {} },
        { id: other, name: "b", status: "active", key_ref: null, quotas: {} },
      ])
      .execute();
    // TenantTx sobre a role de app (sem BYPASSRLS): o teste de isolamento por
    // tenant (abaixo) só vale alguma coisa se a RLS estiver de fato em jogo.
    tx = new TenantTx(createAppDb(url as string));
  });

  afterAll(async () => {
    await admin.destroy();
    await raw.close();
  });

  test("writes are chained in order and the chain verifies", async () => {
    const first = await append("login");
    const second = await append("grant_credit");
    const third = await append("approve_gate");

    expect([first.seq, second.seq, third.seq]).toEqual([1, 2, 3]);
    expect(first.prev_hash).toBe(GENESIS);
    expect(second.prev_hash).toBe(first.hash);
    expect(third.prev_hash).toBe(second.hash);
    expect(
      await tx.run(tenant, (t) => verifyAudit(t, { tenantId: tenant })),
    ).toEqual({
      ok: true,
    });
  });

  test("each tenant has its own chain", async () => {
    const theirs = await tx.run(other, (t) =>
      appendAudit(
        t,
        { tenantId: other },
        { actor_type: "system", action: "sweep" },
      ),
    );
    expect(theirs.seq).toBe(1);
    expect(theirs.prev_hash).toBe(GENESIS);
    // A RLS esconde a trilha do outro tenant.
    const mine = await tx.run(tenant, (t) =>
      auditTrail(t, { tenantId: tenant }),
    );
    expect(mine.some((e) => e.tenant_id === other)).toBe(false);
  });

  test("rows cannot be changed or deleted, even by the table owner", async () => {
    const update = admin
      .updateTable("audit_events")
      .set({ action: "nothing" })
      .where("tenant_id", "=", tenant);
    await expect(update.execute()).rejects.toThrow("append-only");
    const del = admin
      .deleteFrom("audit_events")
      .where("tenant_id", "=", tenant);
    await expect(del.execute()).rejects.toThrow("append-only");
  });

  test("a forged row is detected by the verifier", async () => {
    // Simula adulteração direta no banco (o trigger impede pela aplicação, mas o
    // verificador tem que pegar o caso de alguém com acesso ao arquivo/backup).
    const events = await tx.run(tenant, (t) =>
      auditTrail(t, { tenantId: tenant }),
    );
    await raw`alter table audit_events disable trigger audit_events_no_update_delete`;
    await raw`update audit_events set result = '{"status":"tampered"}' where tenant_id = ${tenant} and seq = 2`;
    await raw`alter table audit_events enable trigger audit_events_no_update_delete`;

    const check = await tx.run(tenant, (t) =>
      verifyAudit(t, { tenantId: tenant }),
    );
    expect(check).toEqual({
      ok: false,
      seq: 2,
      reason: "hash does not match the content",
    });
    expect(events.length).toBeGreaterThanOrEqual(3);
  });
});
