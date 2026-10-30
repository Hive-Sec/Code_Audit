import { beforeEach, describe, expect, test } from "bun:test";
import {
  DEFAULT_LLMOPS_THRESHOLDS,
  type LLMOpsAlert,
  type LLMOpsThresholds,
  ModelConfigManager,
  evaluateAllAlerts,
  evaluateAvgCostAlert,
  evaluateCacheHitAlert,
  evaluateFalsePositiveAlert,
  evaluateJobCeilingAlerts,
  evaluateProviderHealthAlerts,
} from "../../src/app/observability/llmops-alerts";
import type { Alert } from "../../src/app/observability/metrics";

describe("LLMOps Alerts: Token & Turn Ceilings (Critério 1)", () => {
  test("fires critical alert when job exceeds token ceiling", () => {
    const alerts = evaluateJobCeilingAlerts({
      jobId: "job-101",
      totalTokens: 60_000,
      totalTurns: 10,
    });

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      code: "token_ceiling_exceeded",
      severity: "critical",
      observed: 60_000,
      threshold: 50_000,
      jobId: "job-101",
    });
    expect(alerts[0].message).toContain("ultrapassou o teto de tokens");
  });

  test("fires warn alert when job exceeds turn ceiling", () => {
    const alerts = evaluateJobCeilingAlerts({
      jobId: "job-102",
      totalTokens: 20_000,
      totalTurns: 18,
    });

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      code: "turn_ceiling_exceeded",
      severity: "warn",
      observed: 18,
      threshold: 15,
      jobId: "job-102",
    });
    expect(alerts[0].message).toContain("ultrapassou o teto de turnos");
  });

  test("fires both alerts when both ceilings are exceeded", () => {
    const alerts = evaluateJobCeilingAlerts({
      jobId: "job-103",
      totalTokens: 80_000,
      totalTurns: 25,
    });

    expect(alerts).toHaveLength(2);
    expect(alerts.map((a) => a.code)).toEqual([
      "token_ceiling_exceeded",
      "turn_ceiling_exceeded",
    ]);
  });

  test("returns empty list when job stays within limits", () => {
    const alerts = evaluateJobCeilingAlerts({
      jobId: "job-healthy",
      totalTokens: 40_000,
      totalTurns: 12,
    });
    expect(alerts).toEqual([]);
  });

  test("custom thresholds are respected", () => {
    const custom: LLMOpsThresholds = {
      ...DEFAULT_LLMOPS_THRESHOLDS,
      maxTokensPerJob: 100_000,
      maxTurnsPerJob: 30,
    };
    const alerts = evaluateJobCeilingAlerts(
      { jobId: "job-custom", totalTokens: 80_000, totalTurns: 25 },
      custom,
    );
    expect(alerts).toEqual([]);
  });
});

describe("LLMOps Alerts: Average Cost per Job (Critério 1)", () => {
  test("fires alert when average cost exceeds limit", () => {
    // 3 jobs custando 1800 centavos = 600 centavos/job > limite de 500
    const alert = evaluateAvgCostAlert(1800, 3);
    expect(alert).not.toBeNull();
    expect(alert).toMatchObject({
      code: "avg_cost_exceeded",
      severity: "warn",
      observed: 600,
      threshold: 500,
    });
    expect(alert?.message).toContain(
      "Custo médio por job subiu acima do limite",
    );
  });

  test("does not fire when average cost is below limit", () => {
    // 5 jobs custando 1500 centavos = 300 centavos/job <= 500
    const alert = evaluateAvgCostAlert(1500, 5);
    expect(alert).toBeNull();
  });

  test("handles zero jobs without division by zero", () => {
    expect(evaluateAvgCostAlert(0, 0)).toBeNull();
  });
});

describe("LLMOps Alerts: Cache Hit Drop & False Positive Rate (Critério 2)", () => {
  test("fires alert when cache hit rate drops below threshold", () => {
    // 800 input tokens, 100 cache tokens -> 100 / 900 = 11.1% < 30%
    const alert = evaluateCacheHitAlert(800, 100);
    expect(alert).not.toBeNull();
    expect(alert).toMatchObject({
      code: "cache_hit_dropped",
      severity: "warn",
      threshold: 0.3,
    });
    expect(alert?.message).toContain("Taxa de acerto de cache");
  });

  test("does not fire when cache hit rate is healthy", () => {
    // 500 input tokens, 500 cache tokens -> 50% >= 30%
    expect(evaluateCacheHitAlert(500, 500)).toBeNull();
  });

  test("handles zero tokens gracefully", () => {
    expect(evaluateCacheHitAlert(0, 0)).toBeNull();
  });

  test("fires alert when false positive rate exceeds maximum", () => {
    // 4 falso positivos em 10 achados decididos = 40% > 25%
    const alert = evaluateFalsePositiveAlert(4, 10);
    expect(alert).not.toBeNull();
    expect(alert).toMatchObject({
      code: "false_positive_rate_high",
      severity: "warn",
      observed: 0.4,
      threshold: 0.25,
    });
    expect(alert?.message).toContain("Taxa de falso positivo");
  });

  test("does not fire when false positive rate is within acceptable range", () => {
    // 1 falso positivo em 10 = 10% <= 25%
    expect(evaluateFalsePositiveAlert(1, 10)).toBeNull();
  });

  test("handles zero decided findings gracefully", () => {
    expect(evaluateFalsePositiveAlert(0, 0)).toBeNull();
  });
});

describe("LLMOps Alerts: Provider Error & Latency (Critério 3)", () => {
  test("fires critical alert when provider error rate exceeds threshold", () => {
    // 10 erros em 100 requisições = 10% > 5%
    const alerts = evaluateProviderHealthAlerts({
      totalRequests: 100,
      failedRequests: 10,
      avgLatencyMs: 2000,
      modelId: "gpt-4o",
    });

    expect(alerts.some((a) => a.code === "provider_error_rate_high")).toBe(
      true,
    );
    const errAlert = alerts.find((a) => a.code === "provider_error_rate_high");
    expect(errAlert?.severity).toBe("critical");
    expect(errAlert?.modelId).toBe("gpt-4o");
  });

  test("fires warn alert when provider latency exceeds ceiling", () => {
    // Latência média de 7200ms > 5000ms
    const alerts = evaluateProviderHealthAlerts({
      totalRequests: 50,
      failedRequests: 1, // 2% <= 5%
      avgLatencyMs: 7200,
      modelId: "claude-sonnet-4-6",
    });

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      code: "provider_latency_high",
      severity: "warn",
      observed: 7200,
      threshold: 5000,
      modelId: "claude-sonnet-4-6",
    });
  });

  test("does not fire when provider is healthy and fast", () => {
    const alerts = evaluateProviderHealthAlerts({
      totalRequests: 200,
      failedRequests: 2, // 1%
      avgLatencyMs: 1500,
    });
    expect(alerts).toEqual([]);
  });
});

describe("Model Configuration & Switching (Critério 3)", () => {
  test("allows switching model by configuration", () => {
    const mgr = new ModelConfigManager({
      defaultModel: "deepseek-v4-flash",
      fallbackModel: "claude-3-5-haiku",
    });

    expect(mgr.getModel()).toBe("deepseek-v4-flash");
    mgr.setModel("gpt-4o-mini");
    expect(mgr.getModel()).toBe("gpt-4o-mini");
  });

  test("switches to fallback model when configured and error occurs", () => {
    const mgr = new ModelConfigManager({
      defaultModel: "primary-fast",
      fallbackModel: "secondary-backup",
      switchOnProviderError: true,
    });

    const alerts: LLMOpsAlert[] = [
      {
        code: "provider_error_rate_high",
        severity: "critical",
        message: "provider failing",
        observed: 0.2,
        threshold: 0.05,
      },
    ];

    const result = mgr.handleProviderAlerts(alerts);
    expect(result.switched).toBe(true);
    expect(result.activeModel).toBe("secondary-backup");
    expect(mgr.getModel()).toBe("secondary-backup");
    expect(result.warning).toContain(
      "Modelo alterado de primary-fast para secondary-backup",
    );
  });

  test("does not switch if switchOnProviderError is false", () => {
    const mgr = new ModelConfigManager({
      defaultModel: "primary-fast",
      fallbackModel: "secondary-backup",
      switchOnProviderError: false,
    });

    const alerts: LLMOpsAlert[] = [
      {
        code: "provider_error_rate_high",
        severity: "critical",
        message: "provider failing",
        observed: 0.2,
        threshold: 0.05,
      },
    ];

    const result = mgr.handleProviderAlerts(alerts);
    expect(result.switched).toBe(false);
    expect(result.activeModel).toBe("primary-fast");
  });
});

describe("Integration with General Observability Alerts E10 (Critério 4)", () => {
  test("unifies general alerts and LLMOps alerts", () => {
    const generalAlerts: Alert[] = [
      {
        code: "queue_stalled",
        severity: "critical",
        observed: 2000,
        threshold: 1800,
      },
    ];

    const llmopsAlerts: LLMOpsAlert[] = [
      {
        code: "token_ceiling_exceeded",
        severity: "critical",
        message: "tokens exceeded",
        observed: 55000,
        threshold: 50000,
        jobId: "j-1",
      },
      {
        code: "cache_hit_dropped",
        severity: "warn",
        message: "cache dropped",
        observed: 0.15,
        threshold: 0.3,
      },
    ];

    const all = evaluateAllAlerts({ generalAlerts, llmopsAlerts });
    expect(all).toHaveLength(3);
    expect(all.map((a) => a.code)).toEqual([
      "queue_stalled",
      "token_ceiling_exceeded",
      "cache_hit_dropped",
    ]);
  });
});
