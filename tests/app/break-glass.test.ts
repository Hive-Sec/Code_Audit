import { describe, expect, test } from "bun:test";
import {
  SelfApprovalNotAllowed,
  assertCanApprove,
  breakGlassStatus,
  isBreakGlassActive,
} from "../../src/app/breakglass/break-glass";

// KAN-52 (RF-ADM-04, RN-05, T-18): motivo, prazo e duas aprovações distintas.

const requester = "requester";
const approverA = "approver-a";
const approverB = "approver-b";

const request = (
  over: Partial<{ expiresAt: Date; revokedAt: Date | null }> = {},
) => ({
  requestedBy: requester,
  expiresAt: over.expiresAt ?? new Date("2026-01-01T13:00:00Z"),
  revokedAt: over.revokedAt ?? null,
});

const t0 = new Date("2026-01-01T12:00:00Z");

describe("breakGlassStatus", () => {
  test("pending with zero or one approval", () => {
    expect(breakGlassStatus(request(), [], t0)).toBe("pending");
    expect(breakGlassStatus(request(), [approverA], t0)).toBe("pending");
  });

  test("active once two distinct people (neither the requester) approve", () => {
    expect(breakGlassStatus(request(), [approverA, approverB], t0)).toBe(
      "active",
    );
  });

  test("the requester never counts as one of the two approvers", () => {
    expect(breakGlassStatus(request(), [approverA, requester], t0)).toBe(
      "pending",
    );
  });

  test("duplicate approvals from the same person do not count twice", () => {
    expect(breakGlassStatus(request(), [approverA, approverA], t0)).toBe(
      "pending",
    );
  });

  test("expired once past the deadline, even with enough approvals", () => {
    const after = new Date("2026-01-01T14:00:00Z");
    expect(breakGlassStatus(request(), [approverA, approverB], after)).toBe(
      "expired",
    );
  });

  test("revoked wins over everything else, even before the deadline", () => {
    const revokedAt = new Date("2026-01-01T12:30:00Z");
    expect(
      breakGlassStatus(
        request({ revokedAt }),
        [approverA, approverB],
        new Date("2026-01-01T12:45:00Z"),
      ),
    ).toBe("revoked");
  });

  test("isBreakGlassActive mirrors the status", () => {
    expect(isBreakGlassActive(request(), [approverA, approverB], t0)).toBe(
      true,
    );
    expect(isBreakGlassActive(request(), [approverA], t0)).toBe(false);
  });
});

describe("assertCanApprove", () => {
  test("refuses the requester approving their own request", () => {
    expect(() => assertCanApprove(requester, requester)).toThrow(
      SelfApprovalNotAllowed,
    );
  });

  test("allows anyone else", () => {
    expect(() => assertCanApprove(requester, approverA)).not.toThrow();
  });
});
