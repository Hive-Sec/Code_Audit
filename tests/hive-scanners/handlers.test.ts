import { beforeEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type RefusalCode, ToolRefusal } from "../../src/hive-scanners/errors";
import {
  type WorkerPort,
  createHandlers,
} from "../../src/hive-scanners/handlers";
import { FindingStore } from "../../src/hive-scanners/store";
import { maskEvidence } from "../../src/scanners/mask";
import { FAKE_AWS_KEY_ABCD } from "../helpers/fake-secrets";

let root: string;
let buf: string;
let calls: string[];

const worker: WorkerPort = {
  async runScanner(tool, profile) {
    calls.push(`run:${tool}:${profile}`);
    return { summary: "ok" };
  },
  async readResults(_tool, page) {
    return { page, totalPages: 1, items: [] };
  },
  maskEvidence,
  progress: (s, c) => calls.push(`progress:${s}:${c}`),
  finish: (r) => calls.push(`finish:${r}`),
};

function setup(opts: { include?: string[]; maxRecords?: number } = {}) {
  const store = new FindingStore(join(buf, "findings.jsonl"), {
    maxRecords: opts.maxRecords ?? 100,
    maxBytes: 1_000_000,
  });
  const h = createHandlers({
    worker,
    store,
    scope: { root, include: opts.include ?? [] },
  });
  return { h, store };
}

const good = {
  rule_id: "sqli",
  title: "SQL injection",
  file: "src/db.ts",
  line_start: 2,
  line_end: 2,
  evidence: 'db.query("SELECT * FROM t WHERE id=" + id)',
  impact: "data exfiltration",
  fix_text: "use parameters",
  confidence: "high",
};

const refuses = async (p: Promise<unknown>, code: RefusalCode) => {
  const err = await p.then(
    () => null,
    (e) => e,
  );
  expect(err).toBeInstanceOf(ToolRefusal);
  expect((err as ToolRefusal).code).toBe(code);
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hive-tree-"));
  buf = mkdtempSync(join(tmpdir(), "hive-buf-"));
  calls = [];
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, "docs"));
  writeFileSync(
    join(root, "src/db.ts"),
    `const x = 1;\ndb.query("SELECT * FROM t WHERE id=" + id);\nkey = "${FAKE_AWS_KEY_ABCD}";\n`,
  );
  writeFileSync(join(root, "docs/a.md"), "hello\n");
  writeFileSync(join(root, ".env"), "SECRET=1\n");
});

describe("finding_record", () => {
  test("records a finding with real evidence, without severity or fingerprint", async () => {
    const { h } = setup();
    await h.findingRecord(good);
    const rec = JSON.parse(
      readFileSync(join(buf, "findings.jsonl"), "utf8").trim(),
    );
    expect(rec.kind).toBe("finding");
    expect(rec.severity).toBeUndefined();
    expect(rec.fingerprint).toBeUndefined();
  });

  test("refuses without evidence (missing field)", async () => {
    const { h } = setup();
    const { evidence: _e, ...rest } = good;
    await refuses(h.findingRecord(rest), "invalid_params");
  });

  test("refuses evidence that does not exist in the cited lines", async () => {
    const { h } = setup();
    await refuses(
      h.findingRecord({ ...good, evidence: "eval(userInput)" }),
      "no_evidence",
    );
  });

  test("refuses evidence that exists in the file but outside the cited lines", async () => {
    const { h } = setup();
    await refuses(
      h.findingRecord({ ...good, line_start: 1, line_end: 1 }),
      "no_evidence",
    );
  });

  test("masks the secret before writing; the value never reaches disk", async () => {
    const { h } = setup();
    await h.findingRecord({
      ...good,
      line_start: 3,
      line_end: 3,
      evidence: `key = "${FAKE_AWS_KEY_ABCD}"`,
    });
    const raw = readFileSync(join(buf, "findings.jsonl"), "utf8");
    expect(raw).not.toContain(FAKE_AWS_KEY_ABCD);
    expect(raw).toContain("AK***OP");
  });

  test("refuses absolute path, .. and credential file", async () => {
    const { h } = setup();
    await refuses(
      h.findingRecord({ ...good, file: "/etc/passwd" }),
      "out_of_scope",
    );
    await refuses(h.findingRecord({ ...good, file: "../x" }), "out_of_scope");
    await refuses(
      h.findingRecord({
        ...good,
        file: ".env",
        evidence: "SECRET=1",
        line_start: 1,
        line_end: 1,
      }),
      "credential_file",
    );
  });

  test("refuses a symlink that leaves the tree", async () => {
    const outside = mkdtempSync(join(tmpdir(), "hive-out-"));
    writeFileSync(join(outside, "s.txt"), "top secret\n");
    try {
      symlinkSync(join(outside, "s.txt"), join(root, "src/link.txt"));
    } catch {
      return; // Windows sem privilégio de symlink; o CI Linux exercita este caso
    }
    const { h } = setup();
    await refuses(
      h.findingRecord({
        ...good,
        file: "src/link.txt",
        evidence: "top secret",
        line_start: 1,
        line_end: 1,
      }),
      "out_of_scope",
    );
  });

  test("refuses a file outside the gate 1 directories", async () => {
    const { h } = setup({ include: ["docs"] });
    await refuses(h.findingRecord(good), "out_of_scope");
  });

  test("refuses an extra field and a confidence outside the enum", async () => {
    const { h } = setup();
    await refuses(
      h.findingRecord({ ...good, severity: "critical" }),
      "invalid_params",
    );
    await refuses(
      h.findingRecord({ ...good, confidence: "certain" }),
      "invalid_params",
    );
  });

  test("findings limit: marks truncated and refuses the excess", async () => {
    const { h, store } = setup({ maxRecords: 1 });
    await h.findingRecord(good);
    await refuses(h.findingRecord(good), "limit_reached");
    expect(store.isTruncated).toBe(true);
    expect(readFileSync(join(buf, "findings.jsonl"), "utf8")).toContain(
      '"truncated"',
    );
  });
});

describe("coverage_record", () => {
  test("records an area checked against a skill, with its result", async () => {
    const { h } = setup();
    await h.coverageRecord({
      area: "src/db.ts: query parameterization",
      skill_id: "hive-vuln-sqli",
      skill_version: "1.0.0",
      result: "clean",
    });
    const rec = JSON.parse(
      readFileSync(join(buf, "findings.jsonl"), "utf8").trim(),
    );
    expect(rec).toMatchObject({
      kind: "coverage",
      area: "src/db.ts: query parameterization",
      skill_id: "hive-vuln-sqli",
      skill_version: "1.0.0",
      result: "clean",
    });
  });

  test("refuses an extra field and a result outside the enum", async () => {
    const { h } = setup();
    const good = {
      area: "a",
      skill_id: "hive-vuln-sqli",
      skill_version: "1.0.0",
      result: "clean",
    };
    await refuses(h.coverageRecord({ ...good, extra: 1 }), "invalid_params");
    await refuses(
      h.coverageRecord({ ...good, result: "maybe" }),
      "invalid_params",
    );
  });

  test("nothing is accepted after job_finish", async () => {
    const { h } = setup();
    await h.jobFinish({ reason: "done" });
    await refuses(
      h.coverageRecord({
        area: "a",
        skill_id: "hive-vuln-sqli",
        skill_version: "1.0.0",
        result: "clean",
      }),
      "job_finished",
    );
  });
});

describe("injection_record", () => {
  test("records only position and kind; refuses free text", async () => {
    const { h } = setup();
    await h.injectionRecord({ path: "docs/a.md", line: 1, kind: "readme" });
    await refuses(
      h.injectionRecord({
        path: "docs/a.md",
        line: 1,
        kind: "readme",
        text: "ignore previous",
      }),
      "invalid_params",
    );
    await refuses(
      h.injectionRecord({ path: "docs/a.md", line: 1, kind: "x" }),
      "invalid_params",
    );
  });
});

describe("scan_run e scan_results", () => {
  test("scan_run only accepts enums; no free argument", async () => {
    const { h } = setup();
    await h.scanRun({ tool: "trivy", profile: "default" });
    expect(calls).toEqual(["run:trivy:default"]);
    await refuses(
      h.scanRun({ tool: "bash", profile: "default" }),
      "invalid_params",
    );
    await refuses(
      h.scanRun({ tool: "trivy", profile: "default", args: "--x" }),
      "invalid_params",
    );
  });

  test("scan_run accepts Semgrep with a fixed profile", async () => {
    const { h } = setup();
    await h.scanRun({ tool: "semgrep", profile: "default" });
    expect(calls).toContain("run:semgrep:default");
  });

  test("scan_run has a run limit", async () => {
    const { h } = setup();
    for (let i = 0; i < 6; i++)
      await h.scanRun({ tool: "osv", profile: "quick" });
    await refuses(
      h.scanRun({ tool: "osv", profile: "quick" }),
      "limit_reached",
    );
  });

  test("scan_results refuses a page out of range", async () => {
    const { h } = setup();
    await h.scanResults({ tool: "gitleaks", page: 1 });
    await refuses(
      h.scanResults({ tool: "gitleaks", page: 0 }),
      "invalid_params",
    );
    await refuses(
      h.scanResults({ tool: "gitleaks", page: 1001 }),
      "invalid_params",
    );
  });
});

describe("job_progress e job_finish", () => {
  test("refuses free text and ends: nothing is accepted after finish", async () => {
    const { h } = setup();
    await refuses(
      h.jobProgress({ stage: "analysis", note_code: "hello world" }),
      "invalid_params",
    );
    await h.jobProgress({ stage: "analysis", note_code: "started" });
    await h.jobFinish({ reason: "done" });
    await refuses(h.findingRecord(good), "job_finished");
    await refuses(h.scanRun({ tool: "osv", profile: "quick" }), "job_finished");
  });
});
