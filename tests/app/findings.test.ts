import { describe, expect, test } from "bun:test";
import type { Transaction } from "kysely";
import type { Database } from "../../src/app/database/database";
import {
  openEvidence,
  parseMasterKey,
  sealEvidence,
} from "../../src/app/findings/evidence";
import {
  type FindingsContext,
  type FindingsRow,
  saveFindings,
  toRow,
} from "../../src/app/findings/findings.repository";
import type { Finding } from "../../src/normalizer/normalize";
import { FAKE_EVIDENCE_MASTER_KEY } from "../helpers/fake-secrets";

const KEY = parseMasterKey(FAKE_EVIDENCE_MASTER_KEY);
const TENANT = "11111111-1111-1111-1111-111111111111";
const JOB = "22222222-2222-2222-2222-222222222222";
const REPO = "33333333-3333-3333-3333-333333333333";

const ctx: FindingsContext = {
  tenantId: TENANT,
  jobId: JOB,
  repositoryId: REPO,
  masterKey: KEY,
};

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: crypto.randomUUID(),
  fingerprint: "f".repeat(64),
  source: "agent",
  rule_id: "hive-vuln-sqli",
  title: "SQL injection",
  severity: "high",
  cvss: null,
  file: "src/db.ts",
  line_start: 10,
  line_end: 11,
  evidence: "query(`select ${id}`)",
  impact: "i",
  fix_text: "f",
  confidence: "high",
  patch_id: null,
  ...over,
});

describe("evidence encryption (RN-32)", () => {
  test("round-trips and never stores the plaintext", () => {
    const sealed = sealEvidence(KEY, TENANT, "f".repeat(64), "select secret");
    expect(sealed.toString("latin1")).not.toContain("select secret");
    expect(openEvidence(KEY, TENANT, "f".repeat(64), sealed)).toBe(
      "select secret",
    );
  });

  test("another tenant cannot open it", () => {
    const sealed = sealEvidence(KEY, TENANT, "f".repeat(64), "x");
    const other = "44444444-4444-4444-4444-444444444444";
    expect(() => openEvidence(KEY, other, "f".repeat(64), sealed)).toThrow();
  });

  test("a tampered fingerprint fails the tag check", () => {
    const sealed = sealEvidence(KEY, TENANT, "f".repeat(64), "x");
    expect(() => openEvidence(KEY, TENANT, "e".repeat(64), sealed)).toThrow();
  });

  test("rejects a master key that is not 32 bytes of hex", () => {
    expect(() => parseMasterKey("abc")).toThrow();
  });
});

describe("finding row", () => {
  test("maps the section 9.3 finding onto the findings table", () => {
    const f = finding();
    const row = toRow(f, ctx);
    expect(row).toMatchObject({
      tenant_id: TENANT,
      job_id: JOB,
      repository_id: REPO,
      fingerprint: f.fingerprint,
      source: "agent",
      severity: "high",
      file_path: "src/db.ts",
      line_start: 10,
      line_end: 11,
      confidence: "high",
      status: "open",
      first_seen_job: JOB,
    });
    expect(openEvidence(KEY, TENANT, f.fingerprint, row.evidence_enc)).toBe(
      f.evidence,
    );
  });

  test("a known fingerprint keeps the job that first saw it (RN-29)", () => {
    const row = toRow(finding(), ctx, "55555555-5555-5555-5555-555555555555");
    expect(row.first_seen_job).toBe("55555555-5555-5555-5555-555555555555");
  });

  test("carries cwe/skill_id/skill_version through when the agent set them (KAN-90)", () => {
    const row = toRow(
      finding({
        cwe: "CWE-89",
        skill_id: "hive-vuln-sqli",
        skill_version: "1.0.0",
      }),
      ctx,
    );
    expect(row.cwe).toBe("CWE-89");
    expect(row.skill_id).toBe("hive-vuln-sqli");
    expect(row.skill_version).toBe("1.0.0");
  });

  test("a scanner finding with none of those fields stores null, not undefined", () => {
    const row = toRow(finding(), ctx);
    expect(row.cwe).toBeNull();
    expect(row.skill_id).toBeNull();
    expect(row.skill_version).toBeNull();
  });
});

/** Tx falsa: registra o que a Kysely receberia e devolve o histórico combinado. */
function fakeTx(prior: { fingerprint: string; first_seen_job: string }[]) {
  const state: { rows: FindingsRow[] } = { rows: [] };
  const query = {
    select: () => query,
    where: () => query,
    orderBy: () => query,
    execute: async () => prior,
  };
  const tx = {
    selectFrom: () => query,
    insertInto: () => ({
      values: (rows: FindingsRow[]) => {
        state.rows = rows;
        return {
          onConflict: () => ({ execute: async () => undefined }),
        };
      },
    }),
  } as unknown as Transaction<Database>;
  return { tx, state };
}

describe("saveFindings", () => {
  test("inserts one row per finding, sealed, inheriting first_seen_job", async () => {
    const older = "66666666-6666-6666-6666-666666666666";
    const { tx, state } = fakeTx([
      { fingerprint: "f".repeat(64), first_seen_job: older },
    ]);
    const f = finding();
    expect(await saveFindings(tx, ctx, [f])).toBe(1);
    expect(state.rows).toHaveLength(1);
    expect(state.rows[0].first_seen_job).toBe(older);
    expect(
      openEvidence(KEY, TENANT, f.fingerprint, state.rows[0].evidence_enc),
    ).toBe(f.evidence);
  });

  test("an empty list touches nothing", async () => {
    const { tx, state } = fakeTx([]);
    expect(await saveFindings(tx, ctx, [])).toBe(0);
    expect(state.rows).toHaveLength(0);
  });
});
