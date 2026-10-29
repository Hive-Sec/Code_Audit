import type { Alert } from "./metrics";

/**
 * Códigos de alerta de LLMOps (KAN-92, E10):
 * - token_ceiling_exceeded: job ultrapassou o teto de tokens da faixa
 * - turn_ceiling_exceeded: job ultrapassou o teto de turnos da faixa
 * - avg_cost_exceeded: custo médio por job subiu acima do limite
 * - cache_hit_dropped: taxa de acerto de cache caiu abaixo do limite
 * - false_positive_rate_high: taxa de falso positivo subiu acima do limite
 * - provider_error_rate_high: taxa de erro do provedor de inferência acima do limite
 * - provider_latency_high: latência média do provedor acima do limite
 */
export type LLMOpsAlertCode =
  | "token_ceiling_exceeded"
  | "turn_ceiling_exceeded"
  | "avg_cost_exceeded"
  | "cache_hit_dropped"
  | "false_positive_rate_high"
  | "provider_error_rate_high"
  | "provider_latency_high";

export interface LLMOpsAlert {
  code: LLMOpsAlertCode;
  severity: "warn" | "critical";
  message: string;
  observed: number;
  threshold: number;
  jobId?: string;
  modelId?: string;
  skillId?: string;
  metadata?: Record<string, unknown>;
}

export interface LLMOpsThresholds {
  /** Teto de tokens por job (padrão 50k - faixa pequena ou customizada). */
  maxTokensPerJob: number;
  /** Teto de turnos por job (padrão 15 - faixa pequena ou customizada). */
  maxTurnsPerJob: number;
  /** Custo médio máximo por job em centavos (ou créditos). */
  maxAvgCostCentsPerJob: number;
  /** Taxa mínima aceitável de acerto de cache (ex: 0.3 = 30%). Abaixo disso alerta. */
  minCacheHitRate: number;
  /** Taxa máxima tolerada de falso positivo (ex: 0.25 = 25%). Acima disso alerta. */
  maxFalsePositiveRate: number;
  /** Taxa máxima tolerada de erro de chamadas ao provedor (ex: 0.05 = 5%). */
  maxProviderErrorRate: number;
  /** Latência média máxima aceitável do provedor em milissegundos (ex: 5000ms = 5s). */
  maxProviderLatencyMs: number;
}

export const DEFAULT_LLMOPS_THRESHOLDS: LLMOpsThresholds = {
  maxTokensPerJob: 50_000,
  maxTurnsPerJob: 15,
  maxAvgCostCentsPerJob: 500, // 500 centavos = R$ 5,00 ou cota média
  minCacheHitRate: 0.3, // 30%
  maxFalsePositiveRate: 0.25, // 25%
  maxProviderErrorRate: 0.05, // 5%
  maxProviderLatencyMs: 5000, // 5s
};

/** Métricas agregadas de um job para verificação de teto. */
export interface JobTelemetry {
  jobId: string;
  totalTokens: number;
  totalTurns: number;
  costCents?: number;
  band?: string;
}

/** Métricas agregadas de desempenho e eficiência de inferência. */
export interface InferenceAggregateMetrics {
  totalRequests: number;
  failedRequests: number;
  avgLatencyMs: number;
  totalInputTokens: number;
  totalCacheTokens: number;
  totalCostCents: number;
  totalJobs: number;
}

/** Métricas agregadas de qualidade (achados). */
export interface QualityAggregateMetrics {
  totalDecided: number;
  falsePositives: number;
  rate: number;
}

/**
 * Avalia se um job específico ultrapassou o teto de tokens ou de turnos.
 */
export function evaluateJobCeilingAlerts(
  job: JobTelemetry,
  thresholds: LLMOpsThresholds = DEFAULT_LLMOPS_THRESHOLDS,
): LLMOpsAlert[] {
  const alerts: LLMOpsAlert[] = [];

  if (job.totalTokens > thresholds.maxTokensPerJob) {
    alerts.push({
      code: "token_ceiling_exceeded",
      severity: "critical",
      message: `Job ${job.jobId} ultrapassou o teto de tokens (${job.totalTokens} > ${thresholds.maxTokensPerJob})`,
      observed: job.totalTokens,
      threshold: thresholds.maxTokensPerJob,
      jobId: job.jobId,
    });
  }

  if (job.totalTurns > thresholds.maxTurnsPerJob) {
    alerts.push({
      code: "turn_ceiling_exceeded",
      severity: "warn",
      message: `Job ${job.jobId} ultrapassou o teto de turnos (${job.totalTurns} > ${thresholds.maxTurnsPerJob})`,
      observed: job.totalTurns,
      threshold: thresholds.maxTurnsPerJob,
      jobId: job.jobId,
    });
  }

  return alerts;
}

/**
 * Avalia o custo médio por job em uma amostragem / período.
 */
export function evaluateAvgCostAlert(
  totalCostCents: number,
  totalJobs: number,
  thresholds: LLMOpsThresholds = DEFAULT_LLMOPS_THRESHOLDS,
): LLMOpsAlert | null {
  if (totalJobs <= 0) return null;
  const avgCost = totalCostCents / totalJobs;
  if (avgCost > thresholds.maxAvgCostCentsPerJob) {
    return {
      code: "avg_cost_exceeded",
      severity: "warn",
      message: `Custo médio por job subiu acima do limite (${avgCost.toFixed(1)}c > ${thresholds.maxAvgCostCentsPerJob}c)`,
      observed: avgCost,
      threshold: thresholds.maxAvgCostCentsPerJob,
    };
  }
  return null;
}

/**
 * Avalia queda na taxa de acerto de cache.
 */
export function evaluateCacheHitAlert(
  inputTokens: number,
  cacheTokens: number,
  thresholds: LLMOpsThresholds = DEFAULT_LLMOPS_THRESHOLDS,
): LLMOpsAlert | null {
  const total = inputTokens + cacheTokens;
  if (total === 0) return null;
  const rate = cacheTokens / total;
  if (rate < thresholds.minCacheHitRate) {
    return {
      code: "cache_hit_dropped",
      severity: "warn",
      message: `Taxa de acerto de cache (${(rate * 100).toFixed(1)}%) caiu abaixo do limite mínimo (${(thresholds.minCacheHitRate * 100).toFixed(1)}%)`,
      observed: rate,
      threshold: thresholds.minCacheHitRate,
    };
  }
  return null;
}

/**
 * Avalia aumento da taxa de falso positivo.
 */
export function evaluateFalsePositiveAlert(
  falsePositives: number,
  totalDecided: number,
  thresholds: LLMOpsThresholds = DEFAULT_LLMOPS_THRESHOLDS,
): LLMOpsAlert | null {
  if (totalDecided <= 0) return null;
  const rate = falsePositives / totalDecided;
  if (rate > thresholds.maxFalsePositiveRate) {
    return {
      code: "false_positive_rate_high",
      severity: "warn",
      message: `Taxa de falso positivo (${(rate * 100).toFixed(1)}%) acima do limite máximo (${(thresholds.maxFalsePositiveRate * 100).toFixed(1)}%)`,
      observed: rate,
      threshold: thresholds.maxFalsePositiveRate,
    };
  }
  return null;
}

/**
 * Avalia taxa de erro e lentidão do provedor de inferência.
 */
export function evaluateProviderHealthAlerts(
  metrics: {
    totalRequests: number;
    failedRequests: number;
    avgLatencyMs: number;
    modelId?: string;
  },
  thresholds: LLMOpsThresholds = DEFAULT_LLMOPS_THRESHOLDS,
): LLMOpsAlert[] {
  const alerts: LLMOpsAlert[] = [];
  if (metrics.totalRequests <= 0) return alerts;

  const errorRate = metrics.failedRequests / metrics.totalRequests;
  if (errorRate > thresholds.maxProviderErrorRate) {
    alerts.push({
      code: "provider_error_rate_high",
      severity: "critical",
      message: `Taxa de erro do provedor de inferência (${(errorRate * 100).toFixed(1)}%) acima do limite (${(thresholds.maxProviderErrorRate * 100).toFixed(1)}%)`,
      observed: errorRate,
      threshold: thresholds.maxProviderErrorRate,
      modelId: metrics.modelId,
    });
  }

  if (metrics.avgLatencyMs > thresholds.maxProviderLatencyMs) {
    alerts.push({
      code: "provider_latency_high",
      severity: "warn",
      message: `Latência média do provedor (${metrics.avgLatencyMs.toFixed(0)}ms) acima do teto de tolerância (${thresholds.maxProviderLatencyMs}ms)`,
      observed: metrics.avgLatencyMs,
      threshold: thresholds.maxProviderLatencyMs,
      modelId: metrics.modelId,
    });
  }

  return alerts;
}

/**
 * Configuração de chave e modelo dinâmico / fallback de provedor.
 * Permite trocar de modelo ou ajustar rota em tempo de execução sem redeploy.
 */
export interface ProviderModelConfig {
  defaultModel: string;
  fallbackModel?: string;
  /** Se habilitado, comuta automaticamente ou sinaliza troca para fallback ao detectar falhas. */
  switchOnProviderError?: boolean;
}

export class ModelConfigManager {
  private currentModel: string;
  private readonly fallbackModel?: string;
  private switchOnProviderError: boolean;

  constructor(cfg: ProviderModelConfig) {
    this.currentModel = cfg.defaultModel;
    this.fallbackModel = cfg.fallbackModel;
    this.switchOnProviderError = cfg.switchOnProviderError ?? false;
  }

  getModel(): string {
    return this.currentModel;
  }

  setModel(newModel: string): void {
    if (!newModel.trim()) throw new Error("model name cannot be empty");
    this.currentModel = newModel.trim();
  }

  switchToFallback(): {
    switched: boolean;
    model: string;
    previousModel: string;
  } {
    if (!this.fallbackModel || this.currentModel === this.fallbackModel) {
      return {
        switched: false,
        model: this.currentModel,
        previousModel: this.currentModel,
      };
    }
    const previous = this.currentModel;
    this.currentModel = this.fallbackModel;
    return {
      switched: true,
      model: this.currentModel,
      previousModel: previous,
    };
  }

  handleProviderAlerts(alerts: readonly LLMOpsAlert[]): {
    switched: boolean;
    activeModel: string;
    warning?: string;
  } {
    const hasProviderError = alerts.some(
      (a) =>
        a.code === "provider_error_rate_high" ||
        a.code === "provider_latency_high",
    );
    if (this.switchOnProviderError && hasProviderError && this.fallbackModel) {
      const res = this.switchToFallback();
      if (res.switched) {
        return {
          switched: true,
          activeModel: res.model,
          warning: `Modelo alterado de ${res.previousModel} para ${res.model} devido a alerta no provedor.`,
        };
      }
    }
    return { switched: false, activeModel: this.currentModel };
  }
}

/**
 * Unifica a avaliação de alertas de observabilidade gerais (E10) e LLMOps em uma única visão.
 */
export function evaluateAllAlerts(params: {
  generalAlerts: Alert[];
  llmopsAlerts: LLMOpsAlert[];
}): Array<Alert | LLMOpsAlert> {
  return [...params.generalAlerts, ...params.llmopsAlerts];
}
