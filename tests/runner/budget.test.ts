import { beforeEach, describe, expect, test } from "bun:test";
import type { Transaction } from "kysely";
import type { Database } from "../../src/app/database/database";
import { type RefusalCode, ToolRefusal } from "../../src/hive-scanners/errors";
import { type GuardConfig, guardToolCall } from "../../src/hive-scanners/guard";
import {
  BAND_LIMITS,
  JobBudgetTracker,
  calculateBudgetSettlement,
  getBandLimits,
  normalizeBand,
  settleJobBudgetCredits,
} from "../../src/runner/budget";
import {
  type InferenceProxyConfig,
  type InferenceProxyDeps,
  InferenceProxyError,
  type InferenceRequest,
  handleInferenceRequest,
} from "../../src/runner/inference-proxy";

describe("repository bands and quotas (RF-IA-06, P-07, RN-08..09)", () => {
  test("defines limits for small, medium, and large bands", () => {
    expect(BAND_LIMITS.small.maxTokens).toBe(50_000);
    expect(BAND_LIMITS.small.maxTurns).toBe(15);
    expect(BAND_LIMITS.small.reservedCreditsCap).toBe(60n);

    expect(BAND_LIMITS.medium.maxTokens).toBe(150_000);
    expect(BAND_LIMITS.medium.maxTurns).toBe(35);
    expect(BAND_LIMITS.medium.reservedCreditsCap).toBe(200n);

    expect(BAND_LIMITS.large.maxTokens).toBe(400_000);
    expect(BAND_LIMITS.large.maxTurns).toBe(60);
    expect(BAND_LIMITS.large.reservedCreditsCap).toBe(600n);
  });

  test("normalizes band names and aliases", () => {
    expect(normalizeBand("small")).toBe("small");
    expect(normalizeBand("S")).toBe("small");
    expect(normalizeBand("pequeno")).toBe("small");
    expect(normalizeBand("p")).toBe("small");

    expect(normalizeBand("medium")).toBe("medium");
    expect(normalizeBand("M")).toBe("medium");
    expect(normalizeBand("medio")).toBe("medium");
    expect(normalizeBand("médio")).toBe("medium");

    expect(normalizeBand("large")).toBe("large");
    expect(normalizeBand("L")).toBe("large");
    expect(normalizeBand("grande")).toBe("large");
    expect(normalizeBand("g")).toBe("large");

    expect(() => normalizeBand("huge")).toThrow("unknown repository band");
  });

  test("getBandLimits returns the matching configuration", () => {
    const limits = getBandLimits("pequeno");
    expect(limits.band).toBe("small");
    expect(limits.maxTurns).toBe(15);
  });
});

describe("turn limit enforcement (P-07)", () => {
  test("tracks turns and stops when ceiling is reached", () => {
    const tracker = new JobBudgetTracker("job-1", "small");
    expect(tracker.consumedTurns).toBe(0);

    for (let i = 1; i <= 14; i++) {
      const res = tracker.recordTurn();
      expect(res.allowed).toBe(true);
      expect(res.turns).toBe(i);
      expect(tracker.isBudgetReached).toBe(false);
    }

    // 15º turno atinge o teto da faixa small
    const finalTurn = tracker.recordTurn();
    expect(finalTurn.allowed).toBe(true);
    expect(finalTurn.turns).toBe(15);
    expect(tracker.isBudgetReached).toBe(true);
    expect(tracker.warning).toContain(
      "Teto de gasto atingido para a faixa 'small'",
    );
    expect(tracker.warning).toContain("15/15 turnos");

    // 16º turno é bloqueado
    const blockedTurn = tracker.recordTurn();
    expect(blockedTurn.allowed).toBe(false);
    expect(blockedTurn.turns).toBe(15);
  });

  test("integration with guardToolCall: refuses when turn limit is reached", () => {
    const tracker = new JobBudgetTracker("job-guard", "small");
    // Consumir 15 turnos
    for (let i = 0; i < 15; i++) {
      tracker.recordTurn();
    }
    expect(tracker.isBudgetReached).toBe(true);

    const cfg: GuardConfig = {
      mode: "scan",
      scope: { root: ".", include: [] },
      audit: () => {},
      budget: tracker,
    };

    let err: unknown;
    try {
      guardToolCall(cfg, "ls", {});
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ToolRefusal);
    expect((err as ToolRefusal).code).toBe("limit_reached");
    expect((err as ToolRefusal).message).toContain("Teto de gasto atingido");
  });
});

describe("token limit enforcement (RF-IA-06, P-10)", () => {
  test("tracks token usage and flags budget ceiling when exceeded", () => {
    const tracker = new JobBudgetTracker("job-tokens", "small"); // teto 50_000
    expect(tracker.consumedTokens).toBe(0);

    const step1 = tracker.recordTokens(10_000, 2_000);
    expect(step1.allowed).toBe(true);
    expect(step1.tokens).toBe(12_000);
    expect(tracker.isBudgetReached).toBe(false);

    const step2 = tracker.recordTokens(30_000, 5_000);
    expect(step2.allowed).toBe(true);
    expect(step2.tokens).toBe(47_000);
    expect(tracker.isBudgetReached).toBe(false);

    // Ultrapassa 50_000
    const step3 = tracker.recordTokens(4_000, 1_000);
    expect(step3.allowed).toBe(false);
    expect(step3.tokens).toBe(52_000);
    expect(tracker.isBudgetReached).toBe(true);
    expect(tracker.warning).toContain(
      "Teto de gasto atingido para a faixa 'small'",
    );
    expect(tracker.warning).toContain("52000/50000 tokens");
  });

  test("integration with inference-proxy: rejects request when token ceiling reached", async () => {
    const tracker = new JobBudgetTracker("job-proxy", "small");
    // Força atingimento do teto
    tracker.recordTokens(50_000, 100);
    expect(tracker.isBudgetReached).toBe(true);

    const cfg: InferenceProxyConfig = {
      providerBaseUrl: "https://llm.example/v1",
      providerApiKey: () => "valid-key",
      spendLimitCents: 1000,
      pricePerInputTokenCents: 0.001,
      pricePerOutputTokenCents: 0.002,
    };

    let forwarded = false;
    const deps: InferenceProxyDeps = {
      forward: async () => {
        forwarded = true;
        return { status: 200, json: {} };
      },
      spentCentsSoFar: () => 0,
      record: async () => {},
      jobBudget: tracker,
    };

    const req: InferenceRequest = {
      tenantId: "t-1",
      jobId: "job-proxy",
      model: "fast-model",
      body: { prompt: "hi" },
    };

    let err: unknown;
    try {
      await handleInferenceRequest(req, cfg, deps);
    } catch (e) {
      err = e;
    }

    expect(forwarded).toBe(false);
    expect(err).toBeInstanceOf(InferenceProxyError);
    expect((err as InferenceProxyError).code).toBe("job_budget_ceiling");
    expect((err as InferenceProxyError).status).toBe(402);
  });
});

describe("early stop when hypotheses are exhausted (Critério 2)", () => {
  test("stops early with reason exhausted and records turn/token savings", () => {
    const tracker = new JobBudgetTracker("job-exhausted", "medium"); // teto: 35 turnos, 150k tokens, 200n reserva
    // O agente rodou apenas 5 turnos e gastou 20.000 tokens
    for (let i = 0; i < 5; i++) tracker.recordTurn();
    tracker.recordTokens(15_000, 5_000);

    const stop = tracker.earlyStop("exhausted");
    expect(stop.finished).toBe(true);
    expect(stop.reason).toBe("exhausted");
    expect(stop.summary).toContain("agente esgotou as hipóteses");
    expect(stop.summary).toContain("5/35 turnos");
    expect(stop.summary).toContain("20000/150000 tokens");
    expect(tracker.isFinished).toBe(true);
    expect(tracker.finishReason).toBe("exhausted");

    // Prova liquidação: reserva de 200n, debita apenas 20n (medido), devolve 180n!
    const settlement = tracker.calculateSettlement(20n, 1.0);
    expect(settlement.debited).toBe(20n);
    expect(settlement.released).toBe(180n);
  });

  test("stops early with reason done", () => {
    const tracker = new JobBudgetTracker("job-done", "small");
    tracker.recordTurn();
    const stop = tracker.earlyStop("done");
    expect(stop.finished).toBe(true);
    expect(stop.reason).toBe("done");
    expect(stop.summary).toContain("finalizada com sucesso");
  });
});

describe("budget ceiling reached: warning and release of unused credits (Critério 4)", () => {
  test("terminates with explicit warning and releases unused reservation", () => {
    const tracker = new JobBudgetTracker("job-ceiling", "medium"); // cap: 200n
    // O agente estourou o teto de turnos antes de gastar toda a reserva de créditos
    for (let i = 0; i < 35; i++) tracker.recordTurn();
    expect(tracker.isBudgetReached).toBe(true);

    const finish = tracker.finishWithBudgetCeiling("turns");
    expect(finish.finished).toBe(true);
    expect(finish.reason).toBe("budget");
    expect(finish.warning).toContain(
      "Teto de gasto atingido para a faixa 'medium'",
    );
    expect(finish.warning).toContain(
      "Execução encerrada com resultado parcial",
    );
    expect(finish.warning).toContain("Créditos não utilizados foram liberados");

    // Supondo consumo medido de 80n (dentro da reserva de 200n)
    const settlement = tracker.calculateSettlement(80n, 1.0);
    expect(settlement.debited).toBe(80n);
    expect(settlement.released).toBe(120n); // 120n liberados de volta
  });

  test("calculateBudgetSettlement pure function adheres to RN-11", () => {
    // 1. Consumo menor que a reserva: debita medido, devolve a sobra
    expect(calculateBudgetSettlement(100n, 40n, 1.0)).toEqual({
      debited: 40n,
      released: 60n,
    });

    // 2. Consumo com margem de 30% (1.3): 50 * 1.3 = 65
    expect(calculateBudgetSettlement(100n, 50n, 1.3)).toEqual({
      debited: 65n,
      released: 35n,
    });

    // 3. Consumo que atinge ou supera o teto: debita até o teto, nada liberado além dele
    expect(calculateBudgetSettlement(100n, 150n, 1.0)).toEqual({
      debited: 100n,
      released: 0n,
    });
  });

  test("settleJobBudgetCredits connects to ledger", async () => {
    const tracker = new JobBudgetTracker("job-db", "small");
    tracker.recordTokens(30, 20); // 50 tokens
    tracker.finishWithBudgetCeiling("tokens");

    // Mock Kysely tx para simular o ledger com estado append-only
    const entries: Array<{
      job_id: string | null;
      entry_type: string;
      amount: string;
    }> = [{ job_id: "job-db", entry_type: "reserve", amount: "-60" }];
    const mockTx = {
      selectFrom: () => ({
        select: () => ({
          where: () => ({
            where: () => ({
              execute: async () => [...entries],
            }),
          }),
        }),
      }),
      insertInto: () => ({
        values: (val: {
          job_id: string | null;
          entry_type: string;
          amount: string;
        }) => ({
          execute: async () => {
            entries.push({
              job_id: val.job_id,
              entry_type: val.entry_type,
              amount: val.amount,
            });
          },
        }),
      }),
    } as unknown as Transaction<Database>;

    const result = await settleJobBudgetCredits(
      mockTx,
      { tenantId: "tenant-1" },
      { jobId: "job-db", tracker, margin: 1.0 },
    );

    // 50 tokens medidos -> debita 50n, sobram 10n de reserva aberta que são liberados
    expect(result.debited).toBe(50n);
    expect(result.released).toBe(10n);
    expect(result.warning).toContain("Teto de gasto atingido");
  });
});
