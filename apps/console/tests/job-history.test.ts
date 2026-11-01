import { describe, expect, test } from "bun:test";
import { sampleCompletedJob } from "../src/mock/job-sample";
import { canOpenHistoricalJob } from "../src/utils/job-history";

describe("KAN-81: read-only job history", () => {
  test("only completed jobs can be reopened", () => {
    expect(canOpenHistoricalJob("completed")).toBe(true);
    expect(canOpenHistoricalJob("failed")).toBe(false);
    expect(canOpenHistoricalJob("canceled")).toBe(false);
  });

  test("the historical sample is completed and no longer live", () => {
    expect(sampleCompletedJob.job.isLive).toBe(false);
    expect(
      sampleCompletedJob.stages.every((stage) => stage.status === "done"),
    ).toBe(true);
  });

  test("the completed record retains findings and report context", () => {
    expect(sampleCompletedJob.job.repository).toBe("hive-sec/code-audit");
    expect(sampleCompletedJob.job.commitSha).toBe("31c3ca2");
    expect(sampleCompletedJob.stages.map((stage) => stage.label)).toEqual([
      "Escopo",
      "Varredura",
      "Análise",
      "Correção",
      "Relatório",
    ]);
  });
});
