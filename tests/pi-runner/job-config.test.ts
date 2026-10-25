import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  JobConfigError,
  loadJobConfig,
  parseJobConfig,
} from "../../src/pi-runner/job-config";

// KAN-64: config falha fechada — campo ausente ou do tipo errado recusa.

const base = {
  mode: "scan",
  treeRoot: "/work/tree",
  include: [],
  bufferPath: "/work/buffer.jsonl",
  scanResultsPath: "/work/scan-results.json",
  auditPath: "/work/audit.jsonl",
};

describe("parseJobConfig", () => {
  test("accepts a complete scan config and fills default limits", () => {
    const config = parseJobConfig(base);
    expect(config.mode).toBe("scan");
    expect(config.editTarget).toBeNull();
    expect(config.limits.maxScanRuns).toBe(6);
  });

  test("refuses anything that is not an object", () => {
    expect(() => parseJobConfig(null)).toThrow(JobConfigError);
    expect(() => parseJobConfig("scan")).toThrow(JobConfigError);
    expect(() => parseJobConfig([])).toThrow(JobConfigError);
  });

  test("refuses an invalid mode", () => {
    expect(() => parseJobConfig({ ...base, mode: "delete" })).toThrow(
      JobConfigError,
    );
  });

  for (const field of [
    "treeRoot",
    "bufferPath",
    "scanResultsPath",
    "auditPath",
  ] as const) {
    test(`refuses a missing ${field}`, () => {
      const rest: Record<string, unknown> = { ...base };
      delete rest[field];
      expect(() => parseJobConfig(rest)).toThrow(JobConfigError);
    });
  }

  test("refuses include with a non-string entry", () => {
    expect(() => parseJobConfig({ ...base, include: ["src", 1] })).toThrow(
      JobConfigError,
    );
  });

  test("fix mode requires editTarget", () => {
    expect(() => parseJobConfig({ ...base, mode: "fix" })).toThrow(
      JobConfigError,
    );
    const config = parseJobConfig({
      ...base,
      mode: "fix",
      editTarget: "src/a.ts",
    });
    expect(config.editTarget).toBe("src/a.ts");
  });

  test("limits in the config override only the fields given", () => {
    const config = parseJobConfig({
      ...base,
      limits: { maxScanRuns: 1 },
    });
    expect(config.limits.maxScanRuns).toBe(1);
    expect(config.limits.maxFileBytes).toBe(2 * 1024 * 1024);
  });
});

describe("loadJobConfig", () => {
  const dir = mkdtempSync(join(tmpdir(), "hive-job-config-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("reads and validates a real file", () => {
    const path = join(dir, "job.json");
    writeFileSync(path, JSON.stringify(base));
    expect(loadJobConfig(path).treeRoot).toBe("/work/tree");
  });

  test("a missing file fails closed, not with a filesystem error leaking a path assumption", () => {
    expect(() => loadJobConfig(join(dir, "missing.json"))).toThrow(
      JobConfigError,
    );
  });

  test("malformed JSON fails closed", () => {
    const path = join(dir, "broken.json");
    writeFileSync(path, "{not json");
    expect(() => loadJobConfig(path)).toThrow(JobConfigError);
  });
});
