import { describe, expect, test } from "bun:test";
import { type GateState, advanceGate } from "../src/utils/scan-gates";

describe("KAN-67: explicit scope and execution gates", () => {
  test("review opens Gate 1 but never confirms it automatically", () => {
    expect(advanceGate("configure", "review")).toBe("scope");
    expect(advanceGate("scope", "review")).toBe("scope");
  });

  test("Gate 1 approval is required before Gate 2 appears", () => {
    expect(advanceGate("scope", "approve")).toBe("run");
    expect(advanceGate("configure", "approve")).toBe("configure");
  });

  test("Gate 2 approval is required before the prototype completes", () => {
    expect(advanceGate("run", "approve")).toBe("demo-complete");
    expect(advanceGate("scope", "approve")).not.toBe("demo-complete");
  });

  test("rejecting either gate returns to configuration without advancing", () => {
    expect(advanceGate("scope", "reject")).toBe("configure");
    expect(advanceGate("run", "reject")).toBe("configure");
  });

  test("unsupported actions and completed flow do not change state", () => {
    const states: GateState[] = ["configure", "scope", "run", "demo-complete"];
    for (const state of states) {
      expect(advanceGate(state, "reject")).toBe(
        state === "scope" || state === "run" ? "configure" : state,
      );
    }
    expect(advanceGate("demo-complete", "approve")).toBe("demo-complete");
  });
});
