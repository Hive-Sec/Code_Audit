import { describe, expect, test } from "bun:test";
import { sampleFindings } from "../src/mock/findings-sample";
import { filterFindings } from "../src/utils/finding-filters";

describe("KAN-80: findings filters", () => {
  test("filters by severity without changing a finding's severity", () => {
    const before = sampleFindings.map((finding) => [
      finding.id,
      finding.severity,
    ]);
    const filtered = filterFindings(sampleFindings, {
      severity: "high",
      source: "all",
      file: "",
    });
    expect(filtered.map((finding) => finding.id)).toEqual(["FND-0042"]);
    expect(
      sampleFindings.map((finding) => [finding.id, finding.severity]),
    ).toEqual(before);
  });

  test("filters by any origin joined during deduplication", () => {
    const filtered = filterFindings(sampleFindings, {
      severity: "all",
      source: "osv",
      file: "",
    });
    expect(filtered.map((finding) => finding.id)).toEqual(["FND-0081"]);
  });

  test("filters file paths case-insensitively by substring", () => {
    const filtered = filterFindings(sampleFindings, {
      severity: "all",
      source: "all",
      file: "BUN.LOCK",
    });
    expect(filtered.map((finding) => finding.id)).toEqual(["FND-0081"]);
  });

  test("combines severity, source and file filters", () => {
    const filtered = filterFindings(sampleFindings, {
      severity: "critical",
      source: "trivy",
      file: "bun.lock",
    });
    expect(filtered.map((finding) => finding.id)).toEqual(["FND-0081"]);
  });

  test("keeps findings without evidence out of every filtered result", () => {
    const filtered = filterFindings(sampleFindings, {
      severity: "all",
      source: "all",
      file: "",
    });
    expect(filtered.some((finding) => finding.id === "FND-0999")).toBe(false);
  });
});
