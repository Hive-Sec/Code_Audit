import { describe, expect, test } from "bun:test";
import type { Transaction } from "kysely";
import type { Database } from "../../src/app/database/database";
import { parseMasterKey, sealEvidence } from "../../src/app/findings/evidence";
import { loadReport } from "../../src/app/report/report.repository";
import {
  type ReportFinding,
  type ReportJob,
  buildReport,
  sarifLevel,
  toSarif,
} from "../../src/app/report/sarif";
import { FAKE_EVIDENCE_MASTER_KEY } from "../helpers/fake-secrets";

const KEY = parseMasterKey(FAKE_EVIDENCE_MASTER_KEY);
const TENANT = "11111111-1111-1111-1111-111111111111";
const JOB = "22222222-2222-2222-2222-222222222222";
const FP = "f".repeat(64);

const job: ReportJob = {
  id: JOB,
  commit_sha: "abc123",
  mode: "scan",
  band: "medium",
  prompt_version: "p1",
  catalog_version: "c1",
  tool_versions: { gitleaks: "8.30.1" },
  model_ids: { analyze: "m1" },
};

const meta = { pi_version: "1.3.0", extension_schema_version: "1.0.0" };
const fixed = { meta, now: () => new Date("2026-01-01T00:00:00.000Z") };

const finding = (over: Partial<ReportFinding> = {}): ReportFinding => ({
  fingerprint: FP,
  source: "agent",
  rule_id: "hive-vuln-sqli",
  title: "SQL injection",
  severity: "high",
  cvss: null,
  file_path: "src/db.ts",
  line_start: 10,
  line_end: 11,
  evidence: "query(`select ${id}`)",
  impact: "i",
  fix_text: "f",
  confidence: "high",
  status: "open",
  ...over,
});

describe("report model (RF-RPT-04/05/06)", () => {
  test("carries reproduction metadata from the job row", () => {
    const r = buildReport(job, [finding()], [], fixed);
    expect(r.reproduction).toMatchObject({
      job_id: JOB,
      commit_sha: "abc123",
      pi_version: "1.3.0",
      extension_schema_version: "1.0.0",
      prompt_version: "p1",
      catalog_version: "c1",
      model_ids: { analyze: "m1" },
      skills: {},
    });
    expect(r.generated_at).toBe("2026-01-01T00:00:00.000Z");
  });

  test("defaults to English and switches headings with the locale", () => {
    expect(buildReport(job, [], [], fixed).locale).toBe("en-US");
    const pt = buildReport(job, [], [], { ...fixed, locale: "pt-BR" });
    expect(pt.locale).toBe("pt-BR");
    expect(pt.sections.findings).toBe("Achados");
    expect(pt.sections.injections).toBe("Tentativas de indução detectadas");
  });

  test("orders by severity and separates injection attempts", () => {
    const r = buildReport(
      job,
      [
        finding({ severity: "low", file_path: "a.ts" }),
        finding({ severity: "critical", file_path: "b.ts" }),
        finding({
          source: "injection",
          severity: "info",
          rule_id: "injection:instruction",
          file_path: "README.md",
        }),
      ],
      [],
      fixed,
    );
    expect(r.findings.map((f) => f.severity)).toEqual([
      "critical",
      "low",
      "info",
    ]);
    expect(r.injections).toHaveLength(1);
    expect(r.injections[0].rule_id).toBe("injection:instruction");
  });

  test("passes coverage through when the caller has it", () => {
    const coverage = [
      {
        area: "auth",
        skill_id: "hive-vuln",
        skill_version: "1.0.0",
        result: "clean",
      },
    ];
    expect(buildReport(job, [], coverage, fixed).coverage).toEqual(coverage);
  });
});

describe("SARIF export (RF-RPT-02)", () => {
  test("emits 2.1.0 with one rule per distinct rule id and one result per finding", () => {
    const model = buildReport(
      job,
      [
        finding({ file_path: "a.ts", severity: "critical" }),
        finding({ file_path: "b.ts", severity: "medium", rule_id: "other" }),
      ],
      [],
      fixed,
    );
    const log = toSarif(model);
    expect(log.version).toBe("2.1.0");
    expect(log.runs[0].tool.driver.rules.map((r) => r.id)).toEqual([
      "hive-vuln-sqli",
      "other",
    ]);
    expect(log.runs[0].results).toHaveLength(2);
    expect(log.runs[0].results[0]).toMatchObject({
      ruleId: "hive-vuln-sqli",
      level: "error",
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: "a.ts" },
            region: { startLine: 10, endLine: 11 },
          },
        },
      ],
      partialFingerprints: { hiveFingerprint: FP },
    });
    expect(log.runs[0].results[0].properties).toMatchObject({
      severity: "critical",
      evidence: "query(`select ${id}`)",
    });
    expect(log.runs[0].results[1].level).toBe("warning");
  });

  test("maps severity onto the three SARIF levels", () => {
    expect(sarifLevel("critical")).toBe("error");
    expect(sarifLevel("high")).toBe("error");
    expect(sarifLevel("medium")).toBe("warning");
    expect(sarifLevel("low")).toBe("note");
    expect(sarifLevel("info")).toBe("note");
  });

  test("keeps reproduction and coverage reachable from the run", () => {
    const coverage = [
      {
        area: "auth",
        skill_id: "hive-vuln",
        skill_version: "1.0.0",
        result: "clean",
      },
    ];
    const log = toSarif(buildReport(job, [], coverage, fixed));
    expect(log.runs[0].automationDetails.id).toBe(JOB);
    expect(log.runs[0].properties.reproduction).toMatchObject({
      commit_sha: "abc123",
    });
    expect(log.runs[0].properties.coverage).toEqual(coverage);
  });

  test("never contains unsealed evidence: the report only sees masked text", () => {
    const model = buildReport(
      job,
      [finding({ evidence: "AKIA****1234" })],
      [],
      fixed,
    );
    const text = JSON.stringify(toSarif(model));
    expect(text).toContain("AKIA****1234");
    expect(text).not.toContain("secretKvJ9");
  });
});

/** Tx falsa: devolve a linha de jobs e as linhas de findings preparadas. */
function fakeTx(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "where"]) chain[m] = () => chain;
  chain.executeTakeFirstOrThrow = async () => rows[0];
  chain.execute = async () => rows.slice(1);
  return { selectFrom: () => chain } as unknown as Transaction<Database>;
}

describe("loadReport", () => {
  const jobRow = {
    id: JOB,
    commit_sha: "abc123",
    mode: "scan",
    band: "medium",
    prompt_version: "p1",
    catalog_version: "c1",
    tool_versions: { gitleaks: "8.30.1" },
    model_ids: { analyze: "m1" },
  };

  test("opens the sealed evidence and builds the report", async () => {
    const tx = fakeTx([
      jobRow,
      {
        fingerprint: FP,
        source: "agent",
        rule_id: "hive-vuln-sqli",
        title: "SQL injection",
        severity: "high",
        cvss: null,
        file_path: "src/db.ts",
        line_start: 10,
        line_end: 11,
        evidence_enc: sealEvidence(KEY, TENANT, FP, "query(`select ${id}`)"),
        impact: "i",
        fix_text: "f",
        confidence: "high",
        status: "open",
      },
    ]);
    const r = await loadReport(
      tx,
      { tenantId: TENANT, jobId: JOB, masterKey: KEY },
      fixed,
    );
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0].evidence).toBe("query(`select ${id}`)");
    expect(r.reproduction.tool_versions).toEqual({ gitleaks: "8.30.1" });
    expect(r.coverage).toEqual([]);
  });
});
