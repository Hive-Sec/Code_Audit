import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { isApproved } from "../../src/supply-chain/inventory";

interface Candidate {
  id: string;
  language: string;
  repo: string;
  commit?: string;
  license: string;
  status: "shortlisted" | "conditional" | "rejected";
  reason?: string;
  adaptations?: string[];
  content_review?: string;
}

const file = JSON.parse(
  readFileSync("third-party/skills-candidates.json", "utf8"),
) as {
  candidates: Candidate[];
};
const policy = JSON.parse(
  readFileSync("third-party/license-policy.json", "utf8"),
) as {
  allowed: string[];
};
const allowed = new Set(policy.allowed);
const ok = (c: Candidate) => c.license !== "" && isApproved(c.license, allowed);

describe("D-23: pool of third-party skills", () => {
  test("a shortlisted skill has an approved license and a pinned commit", () => {
    const list = file.candidates.filter((c) => c.status === "shortlisted");
    expect(list.length).toBeGreaterThan(0);
    for (const c of list) {
      expect(ok(c)).toBe(true);
      expect(c.commit).toMatch(/^[0-9a-f]{40}$/);
      expect(c.content_review?.length).toBeGreaterThan(20);
      expect(c.adaptations?.length).toBeGreaterThan(0);
    }
  });

  test("a rejected skill has a reason and is never presented as approved by accident", () => {
    for (const c of file.candidates.filter((x) => x.status === "rejected")) {
      expect(c.reason?.length).toBeGreaterThan(10);
      expect(ok(c)).toBe(false);
    }
  });

  test("the first release has at least one shortlisted skill for each language of D-06", () => {
    for (const language of ["typescript", "python"]) {
      expect(
        file.candidates.some(
          (c) => c.language === language && c.status === "shortlisted",
        ),
      ).toBe(true);
    }
  });

  test("share-alike, source-available and unlicensed skills are not approved", () => {
    for (const id of [
      "trailofbits-skills",
      "getsentry-warden",
      "bromanko-typescript-security-review",
    ]) {
      const c = file.candidates.find((x) => x.id === id);
      expect(c).toBeDefined();
      expect(ok(c as Candidate)).toBe(false);
    }
  });
});
