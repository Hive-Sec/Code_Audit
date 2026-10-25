import { describe, expect, test } from "bun:test";
import {
  type Capacity,
  DEFAULT_LIMITS,
  decideAdmission,
} from "../../src/pi-runner/admission";

// KAN-38 (RF-JOB-10, RNF-19): admissão por memória, swap, PSI e concorrência.

const MiB = 1024 * 1024;

const capacity = (over: Partial<Capacity> = {}): Capacity => ({
  free_memory_bytes: 4096 * MiB,
  swap_free_bytes: 2048 * MiB,
  psi_some_avg10: 0,
  slots: 4,
  ...over,
});

describe("admission signal", () => {
  test("a roomy host admits", () => {
    expect(decideAdmission(capacity(), 0)).toEqual({
      admit: true,
      reason: "ok",
    });
  });

  test("full memory blocks even with an idle CPU", () => {
    const decision = decideAdmission(
      capacity({ free_memory_bytes: 64 * MiB }),
      0,
    );
    expect(decision).toEqual({ admit: false, reason: "low_memory" });
  });

  test("swap already consumed blocks", () => {
    expect(decideAdmission(capacity({ swap_free_bytes: 8 * MiB }), 0)).toEqual({
      admit: false,
      reason: "low_swap",
    });
  });

  test("PSI above the limit blocks", () => {
    expect(
      decideAdmission(
        capacity({ psi_some_avg10: DEFAULT_LIMITS.max_psi_some_avg10 + 0.1 }),
        0,
      ),
    ).toEqual({ admit: false, reason: "high_psi" });
  });

  test("the limit is inclusive on the PSI boundary", () => {
    expect(
      decideAdmission(
        capacity({ psi_some_avg10: DEFAULT_LIMITS.max_psi_some_avg10 }),
        0,
      ).admit,
    ).toBe(true);
  });

  test("concurrency is capped by the smaller of slots and the measured ceiling", () => {
    expect(decideAdmission(capacity({ slots: 10 }), 2)).toEqual({
      admit: false,
      reason: "at_capacity",
    });
    expect(decideAdmission(capacity({ slots: 1 }), 1)).toEqual({
      admit: false,
      reason: "at_capacity",
    });
  });

  test("concurrency wins over memory in the reported reason", () => {
    expect(
      decideAdmission(capacity({ slots: 1, free_memory_bytes: 1 * MiB }), 1)
        .reason,
    ).toBe("at_capacity");
  });

  test("the kill switch (KAN-50) blocks even a roomy, idle host", () => {
    expect(decideAdmission(capacity(), 0, DEFAULT_LIMITS, true)).toEqual({
      admit: false,
      reason: "kill_switch",
    });
  });

  test("the kill switch wins over every other reason", () => {
    expect(
      decideAdmission(
        capacity({ free_memory_bytes: 1 * MiB, slots: 1 }),
        5,
        DEFAULT_LIMITS,
        true,
      ).reason,
    ).toBe("kill_switch");
  });
});

describe("saturation (T-14)", () => {
  test("a burst stops at the memory ceiling and leaves the rest queued", () => {
    const limits = DEFAULT_LIMITS;
    const cost_per_job = 700 * MiB;
    let free = 2000 * MiB;
    const admitted: number[] = [];
    const rejected: number[] = [];
    const admittedWithFree: number[] = [];
    // Cada job ocupa 700 MiB; a memória só cai, como num host real.
    for (let i = 0; i < 5; i++) {
      const decision = decideAdmission(
        capacity({ free_memory_bytes: free, slots: 10 }),
        admitted.length,
        { ...limits, max_concurrency: 4 },
      );
      if (decision.admit) {
        admitted.push(i);
        admittedWithFree.push(free);
        free -= cost_per_job;
      } else {
        rejected.push(i);
      }
    }
    expect(admitted).toHaveLength(3);
    expect(rejected).toHaveLength(2);
    // Todo job aceito entrou com pelo menos a reserva mínima ainda livre.
    for (const at of admittedWithFree) {
      expect(at).toBeGreaterThanOrEqual(limits.min_free_memory_bytes);
    }
    // O burst consumiu a reserva: o próximo lote só entra depois que jobs saírem.
    expect(rejected[0]).toBe(3);
  });

  test("load average plays no part: only the declared signal decides", () => {
    // O worker não reporta load average; a decisão é a mesma para qualquer valor
    // que o host tenha no /proc/loadavg, porque esse campo não entra na conta.
    const busyCpuButFullMemory = decideAdmission(
      capacity({ free_memory_bytes: 0 }),
      0,
    );
    expect(busyCpuButFullMemory.reason).toBe("low_memory");
  });
});
