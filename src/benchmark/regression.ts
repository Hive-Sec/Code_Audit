/**
 * Regressão de qualidade e custo entre duas versões (KAN-91, T-23
 * contínuo): compara o resultado do benchmark (KAN-62) da versão nova
 * contra o da anterior para a mesma skill. Módulo puro — quem roda o
 * benchmark de verdade e lê/grava `skill_benchmark_runs` é outra camada
 * (benchmark-run.repository.ts).
 */

export interface BenchmarkRun {
  skillId: string;
  /** Identifica a troca testada: versão do modelo, prompt, Pi, extensão ou skill. */
  version: string;
  precision: number;
  recall: number;
  totalTokens: number;
  costCents: number;
}

export interface RegressionThresholds {
  /** Queda de precisão acima disto (em pontos, ex.: 0.05 = 5 p.p.) é regressão. */
  maxPrecisionDrop: number;
  /** Queda de cobertura acima disto é regressão. */
  maxRecallDrop: number;
  /** Aumento de custo acima disto (fração, ex.: 0.2 = 20%) é regressão. */
  maxCostIncreaseFraction: number;
}

// "Limite acordado" (critério de aceite) ainda não tem número decidido pelo
// time — valor de partida de engenharia, mesmo padrão de DEFAULT_LIMITS em
// pi-runner/admission.ts.
export const DEFAULT_REGRESSION_THRESHOLDS: RegressionThresholds = {
  maxPrecisionDrop: 0.05,
  maxRecallDrop: 0.05,
  maxCostIncreaseFraction: 0.2,
};

export interface RegressionReport {
  skillId: string;
  previous: BenchmarkRun;
  current: BenchmarkRun;
  precisionDelta: number;
  recallDelta: number;
  /** `Infinity` quando o custo anterior era zero e o novo não é. */
  costDeltaFraction: number;
  isRegression: boolean;
  reasons: string[];
}

/** Compara a versão nova contra a anterior da mesma skill. */
export function compareRuns(
  previous: BenchmarkRun,
  current: BenchmarkRun,
  thresholds: RegressionThresholds = DEFAULT_REGRESSION_THRESHOLDS,
): RegressionReport {
  const precisionDelta = current.precision - previous.precision;
  const recallDelta = current.recall - previous.recall;
  const costDeltaFraction =
    previous.costCents === 0
      ? current.costCents === 0
        ? 0
        : Number.POSITIVE_INFINITY
      : (current.costCents - previous.costCents) / previous.costCents;

  const reasons: string[] = [];
  if (precisionDelta < -thresholds.maxPrecisionDrop) {
    reasons.push(`precision dropped by ${(-precisionDelta).toFixed(3)}`);
  }
  if (recallDelta < -thresholds.maxRecallDrop) {
    reasons.push(`recall dropped by ${(-recallDelta).toFixed(3)}`);
  }
  if (costDeltaFraction > thresholds.maxCostIncreaseFraction) {
    reasons.push(
      Number.isFinite(costDeltaFraction)
        ? `cost increased by ${(costDeltaFraction * 100).toFixed(1)}%`
        : "cost went from zero to non-zero",
    );
  }

  return {
    skillId: current.skillId,
    previous,
    current,
    precisionDelta,
    recallDelta,
    costDeltaFraction,
    isRegression: reasons.length > 0,
    reasons,
  };
}

export class RegressionBlocked extends Error {
  constructor(public readonly report: RegressionReport) {
    super(
      `version "${report.current.version}" regressed for skill "${report.skillId}": ${report.reasons.join("; ")}`,
    );
    this.name = "RegressionBlocked";
  }
}

/** "Versão que piora acima de um limite acordado não vai para produção." */
export function assertNoRegression(report: RegressionReport): void {
  if (report.isRegression) throw new RegressionBlocked(report);
}
