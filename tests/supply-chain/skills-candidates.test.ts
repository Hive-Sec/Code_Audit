import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { isApproved } from "../../src/supply-chain/inventory";

interface Candidate {
  id: string;
  language: string;
  repo: string;
  commit?: string;
  license: string;
  status:
    | "shortlisted"
    | "conditional"
    | "rejected"
    | "reference-only"
    | "pending-full-review"
    | "rejected-use-as-d22-reference";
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
  test("a shortlisted skill has an approved license, a content review and adaptations", () => {
    const list = file.candidates.filter((c) => c.status === "shortlisted");
    expect(list.length).toBeGreaterThan(0);
    for (const c of list) {
      expect(ok(c)).toBe(true);
      expect(c.commit?.length).toBeGreaterThan(0);
      expect(c.content_review?.length).toBeGreaterThan(20);
      expect(c.adaptations?.length).toBeGreaterThan(0);
    }
  });

  test("a rejected skill has a reason and is never presented as approved by accident", () => {
    for (const c of file.candidates.filter(
      (x) =>
        x.status === "rejected" || x.status === "rejected-use-as-d22-reference",
    )) {
      expect(c.reason?.length).toBeGreaterThan(10);
      // Nem toda rejeição é por licença (ex.: hive-ciber-agent-reference é MIT, mas incompatível com a allowlist).
      if (c.status === "rejected") expect(ok(c)).toBe(false);
    }
  });

  test("pending-full-review never ships without the person reading every file first", () => {
    for (const c of file.candidates.filter(
      (x) => x.status === "pending-full-review",
    )) {
      expect(c.content_review).toMatch(/NÃO|não está cumprido/);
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

  test("broader coverage: Go, Ruby and a cross-language memory-safety reference are shortlisted", () => {
    for (const language of ["go", "ruby"]) {
      expect(
        file.candidates.some(
          (c) => c.language === language && c.status === "shortlisted",
        ),
      ).toBe(true);
    }
    const memSafety = file.candidates.find(
      (c) => c.id === "memory-safety-patterns",
    );
    expect(memSafety?.status).toBe("shortlisted");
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

  test("an active-attack skill source stays out of the skill pool even with an approved license", () => {
    const c = file.candidates.find(
      (x) => x.id === "hive-ciber-agent-reference",
    );
    expect(c?.status).toBe("rejected-use-as-d22-reference");
    expect(ok(c as Candidate)).toBe(true); // MIT: a licença não é o motivo da rejeição
  });

  test("a reference-only entry is never mistaken for a shortlisted skill", () => {
    const c = file.candidates.find((x) => x.id === "agentops-security");
    expect(c?.status).toBe("reference-only");
  });
});
