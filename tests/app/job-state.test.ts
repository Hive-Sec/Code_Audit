import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  InvalidTransition,
  JOB_STATUSES,
  type JobStatus,
  TERMINAL_STATUSES,
  TRANSITIONS,
  assertTransition,
  canTransition,
  creditEffect,
} from "../../src/app/jobs/state";

describe("job state machine (spec §8.1, KAN-46)", () => {
  test("the states are exactly the ones the jobs table accepts", () => {
    const migration = readFileSync("db/migrations/0001_core.up.sql", "utf8");
    const block = migration.slice(
      migration.indexOf("status           text not null check (status in ("),
    );
    const declared = block
      .slice(0, block.indexOf("))"))
      .match(/'([a-z_]+)'/g)
      ?.map((s) => s.replaceAll("'", ""));
    expect([...(declared ?? [])].sort()).toEqual([...JOB_STATUSES].sort());
  });

  test("every state declares its exits and terminals declare none", () => {
    for (const status of JOB_STATUSES) {
      expect(TRANSITIONS[status]).toBeDefined();
      expect([...TRANSITIONS[status]]).toEqual([
        ...new Set(TRANSITIONS[status]),
      ]);
      if (TERMINAL_STATUSES.includes(status)) {
        expect(TRANSITIONS[status]).toEqual([]);
      } else {
        expect(TRANSITIONS[status].length).toBeGreaterThan(0);
      }
    }
    for (const tos of Object.values(TRANSITIONS)) {
      for (const to of tos) expect(JOB_STATUSES).toContain(to);
    }
  });

  test("the happy path plus both repair paths are accepted", () => {
    const scan: JobStatus[] = [
      "draft",
      "awaiting_confirm",
      "queued",
      "claimed",
      "fetching",
      "scanning",
      "analyzing",
      "completed",
    ];
    const fix: JobStatus[] = [
      ...scan.slice(0, 7),
      "awaiting_approval",
      "publishing",
      "completed",
    ];
    for (const path of [scan, fix]) {
      for (let i = 1; i < path.length; i += 1) {
        expect(canTransition(path[i - 1], path[i])).toBe(true);
        expect(() => assertTransition(path[i - 1], path[i])).not.toThrow();
      }
    }
    // Retry por perda de heartbeat (T-10) e morte por tentativas esgotadas.
    expect(canTransition("scanning", "queued")).toBe(true);
    expect(canTransition("analyzing", "failed")).toBe(true);
  });

  test("invalid transitions are refused", () => {
    const invalid: [JobStatus, JobStatus][] = [
      ["draft", "analyzing"],
      ["draft", "queued"],
      ["queued", "publishing"],
      ["completed", "queued"],
      ["failed", "claimed"],
      ["awaiting_approval", "completed"],
      ["publishing", "queued"],
      ["expired", "canceled"],
    ];
    for (const [from, to] of invalid) {
      expect(canTransition(from, to)).toBe(false);
      expect(() => assertTransition(from, to)).toThrow(InvalidTransition);
      expect(() => assertTransition(from, to)).toThrow(
        `invalid transition ${from} -> ${to}`,
      );
      // Nenhuma transição inválida mexe em crédito.
      expect(() => creditEffect(from, to)).toThrow(InvalidTransition);
    }
  });

  test("cancel and failure release the reservation; analysis onwards settles", () => {
    expect(creditEffect("awaiting_confirm", "queued")).toBe("reserve");
    // Voltar para a fila por heartbeat não reserva duas vezes.
    for (const from of [
      "claimed",
      "fetching",
      "scanning",
      "analyzing",
    ] as JobStatus[]) {
      expect(creditEffect(from, "queued")).toBe("none");
    }
    for (const from of [
      "draft",
      "awaiting_confirm",
      "queued",
      "claimed",
      "fetching",
      "scanning",
    ] as JobStatus[]) {
      expect(creditEffect(from, "canceled")).toBe("release");
    }
    // `publishing` já passou de ANALYZE: o kill switch fecha, não libera.
    for (const from of [
      "analyzing",
      "awaiting_approval",
      "publishing",
    ] as JobStatus[]) {
      expect(creditEffect(from, "canceled")).toBe("settle");
    }
    for (const from of [
      "claimed",
      "fetching",
      "scanning",
      "analyzing",
      "publishing",
    ] as JobStatus[]) {
      expect(creditEffect(from, "failed")).toBe("release");
    }
    expect(creditEffect("analyzing", "completed")).toBe("settle");
    expect(creditEffect("analyzing", "awaiting_approval")).toBe("charge");
    expect(creditEffect("awaiting_approval", "expired")).toBe("settle");
    expect(creditEffect("publishing", "completed")).toBe("settle");
    expect(creditEffect("draft", "awaiting_confirm")).toBe("none");
  });
});
