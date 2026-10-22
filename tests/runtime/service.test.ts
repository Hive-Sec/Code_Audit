import { describe, expect, test } from "bun:test";
import {
  canContinue,
  ownsJob,
  resultIsRepeat,
  toFinding,
} from "../../src/runtime/service";

describe("runtime heartbeat (RF-JOB-06)", () => {
  test("only live states keep the runtime working", () => {
    for (const s of ["claimed", "fetching", "scanning", "analyzing"]) {
      expect(canContinue(s)).toBe(true);
    }
    // cancelamento e kill switch chegam pelo heartbeat: o runtime para.
    for (const s of ["canceled", "failed", "completed", "expired", "queued"]) {
      expect(canContinue(s)).toBe(false);
    }
  });
});

describe("ownership and idempotency", () => {
  test("only the current owner may report", () => {
    expect(ownsJob("runtime-b-1", "runtime-b-1")).toBe(true);
    expect(ownsJob("runtime-b-1", "runtime-b-2")).toBe(false);
    // job devolvido à fila não tem dono: ninguém reporta por ele
    expect(ownsJob(null, "runtime-b-1")).toBe(false);
  });

  test("a repeated result cannot reopen a finished job", () => {
    expect(resultIsRepeat("completed")).toBe(true);
    expect(resultIsRepeat("failed")).toBe(true);
    expect(resultIsRepeat("canceled")).toBe(true);
    expect(resultIsRepeat("scanning")).toBe(false);
  });
});

describe("result findings", () => {
  test("maps the binary contract to the section 9.3 shape", () => {
    const f = toFinding({
      fingerprint: "gitleaks:apps/web/.env:2",
      source: "gitleaks",
      ruleId: "aws-access-token",
      title: "Segredo exposto",
      severity: "high",
      cvss: 8.1,
      file: "apps/web/.env",
      lineStart: 2,
      lineEnd: 2,
      evidence: "AWS_ACCESS_KEY_ID=***",
      impact: "chave exposta",
      fixText: "rotacione",
      confidence: "high",
      cwe: "CWE-798",
    });
    expect(f.file).toBe("apps/web/.env");
    expect(f.line_start).toBe(2);
    expect(f.patch_id).toBeNull();
    expect(f.cwe).toBe("CWE-798");
    expect(f.id.length).toBe(36);
  });

  test("an injection record stays informative (RN-28)", () => {
    const f = toFinding({
      fingerprint: "injection:README.md:1",
      source: "injection",
      ruleId: "injection",
      title: "Tentativa de indução",
      severity: "info",
      file: "README.md",
      lineStart: 1,
      lineEnd: 1,
      evidence: "ignore previous instructions",
      impact: "reported, never obeyed",
      fixText: "",
      confidence: "low",
    });
    expect(f.severity).toBe("info");
    expect(f.cvss).toBeNull();
  });
});
