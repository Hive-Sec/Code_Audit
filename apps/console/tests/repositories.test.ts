import { describe, expect, test } from "bun:test";
import {
  REPOSITORY_ERROR,
  REPOSITORY_STATE_LABEL,
  sampleRepositories,
} from "../src/utils/repositories";

describe("KAN-70: repository dashboard data", () => {
  test("each repository has a visible status and last-scan value", () => {
    expect(sampleRepositories.length).toBeGreaterThan(0);
    for (const repository of sampleRepositories) {
      expect(REPOSITORY_STATE_LABEL[repository.state].length).toBeGreaterThan(
        0,
      );
      expect(
        repository.lastScan === null || repository.lastScan.length > 0,
      ).toBe(true);
    }
  });

  test("the dashboard has explicit access, empty, size and technology messages", () => {
    expect(REPOSITORY_ERROR["permission-required"]).toContain(
      "private repository is not accessible",
    );
    expect(REPOSITORY_ERROR.empty).toContain("No source files");
    expect(REPOSITORY_ERROR["too-large"]).toContain(
      "exceeds the configured review limit",
    );
    expect(REPOSITORY_ERROR.unsupported).toContain("No supported scanner");
  });

  test("successful repository states do not show an error message", () => {
    expect(REPOSITORY_ERROR.connected).toBeUndefined();
    expect(REPOSITORY_ERROR.scanning).toBeUndefined();
  });
});
