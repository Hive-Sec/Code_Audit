import type { Transaction } from "kysely";
import {
  type CreditsContext,
  debitFor,
  settleCredits,
} from "../app/credits/ledger";
import type { Database } from "../app/database/database";

/**
 * Faixas de repositório (RN-08, P-07, D-16).
 * Enquadramento pelo tamanho e volume de arquivos.
 */
export type RepositoryBand = "small" | "medium" | "large";

export interface BandLimits {
  /** Identificador canônico da faixa. */
  band: RepositoryBand;
  /** Teto de tokens por job (entrada + saída) (RF-IA-06, P-07, P-10). */
  maxTokens: number;
  /** Teto de turnos / passos de ferramenta por job (P-07). */
  maxTurns: number;
  /** Teto de créditos reservados ao enfileirar (RN-10). */
  reservedCreditsCap: bigint;
  /** Limite máximo de arquivos examinados do repositório (P-07). */
  maxFiles: number;
  /**
   * Tamanho máximo do projeto (bytes) para cair nesta faixa (RN-08, KAN-95).
   * Acima do teto da maior faixa o job é recusado. Teto de engenharia de
   * partida; o da faixa grande é o mesmo da cópia (DEFAULT_SNAPSHOT_LIMITS).
   */
  maxBytes: number;
  /**
   * Prazo por etapa do worker (KAN-95), em ms. Passou do prazo, a etapa é
   * interrompida e o job falha com `timeout`. Teto de engenharia de partida.
   */
  stageTimeoutMs: { fetch: number; scan: number; analyze: number };
}

const MINUTE = 60_000;
const MB = 1024 * 1024;

/**
 * Tetos por faixa de repositório (P-07, P-10, RF-IA-06, RN-08..09).
 */
export const BAND_LIMITS: Readonly<Record<RepositoryBand, BandLimits>> = {
  small: {
    band: "small",
    maxTokens: 50_000,
    maxTurns: 15,
    reservedCreditsCap: 60n,
    maxFiles: 200,
    maxBytes: 10 * MB,
    stageTimeoutMs: {
      fetch: 2 * MINUTE,
      scan: 10 * MINUTE,
      analyze: 15 * MINUTE,
    },
  },
  medium: {
    band: "medium",
    maxTokens: 150_000,
    maxTurns: 35,
    reservedCreditsCap: 200n,
    maxFiles: 1_000,
    maxBytes: 100 * MB,
    stageTimeoutMs: {
      fetch: 5 * MINUTE,
      scan: 20 * MINUTE,
      analyze: 30 * MINUTE,
    },
  },
  large: {
    band: "large",
    maxTokens: 400_000,
    maxTurns: 60,
    reservedCreditsCap: 600n,
    maxFiles: 5_000,
    maxBytes: 500 * MB,
    stageTimeoutMs: {
      fetch: 10 * MINUTE,
      scan: 40 * MINUTE,
      analyze: 60 * MINUTE,
    },
  },
};

/**
 * Faixa pelo tamanho do projeto (RN-08): a menor faixa que comporta
 * `sizeBytes`, ou `null` acima do teto da maior (o job é recusado).
 */
export function bandForSize(sizeBytes: number): RepositoryBand | null {
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0) return null;
  for (const band of ["small", "medium", "large"] as const) {
    if (sizeBytes <= BAND_LIMITS[band].maxBytes) return band;
  }
  return null;
}

/** Normaliza alias de faixa (S/M/L, pequeno/médio/grande, small/medium/large). */
export function normalizeBand(raw: string): RepositoryBand {
  const norm = raw.trim().toLowerCase();
  switch (norm) {
    case "small":
    case "s":
    case "pequeno":
    case "p":
      return "small";
    case "medium":
    case "m":
    case "medio":
    case "médio":
      return "medium";
    case "large":
    case "l":
    case "grande":
    case "g":
      return "large";
    default:
      throw new Error(`unknown repository band: "${raw}"`);
  }
}

/** Obtém os limites configurados para a faixa informada. */
export function getBandLimits(band: string | RepositoryBand): BandLimits {
  const normalized = normalizeBand(band);
  return BAND_LIMITS[normalized];
}

/**
 * Erro lançado quando o orçamento de tokens ou turnos é ultrapassado.
 */
export class JobBudgetExceededError extends Error {
  constructor(
    readonly limitType: "tokens" | "turns",
    readonly current: number,
    readonly max: number,
    readonly warning: string,
  ) {
    super(warning);
    this.name = "JobBudgetExceededError";
  }
}

/**
 * RN-11: cálculo puro de fechamento na entrega ou encerramento por teto.
 * Debita o consumo medido (com margem) limitado ao teto reservado e libera o saldo excedente.
 */
export function calculateBudgetSettlement(
  reservedCap: bigint,
  measuredCost: bigint,
  margin = 1.0,
): { debited: bigint; released: bigint } {
  const debited = debitFor(measuredCost, margin, reservedCap);
  const released = reservedCap > debited ? reservedCap - debited : 0n;
  return { debited, released };
}

/**
 * Controlador de orçamento por job (KAN-93, RF-IA-06, P-07).
 *
 * Responsável por:
 * 1. Monitorar e aplicar os tetos de tokens e de turnos por faixa de repositório.
 * 2. Permitir parada antecipada quando o agente esgota as hipóteses (`exhausted`).
 * 3. Encerramento explícito com aviso quando o teto de gastos for atingido (`budget`).
 * 4. Liberar os créditos reservados não utilizados na liquidação final.
 */
export class JobBudgetTracker {
  readonly jobId: string;
  readonly limits: BandLimits;
  private _consumedTokens = 0;
  private _consumedTurns = 0;
  private _filesExamined = 0;
  private _isFinished = false;
  private _finishReason?: string;
  private _budgetReached = false;
  private _warning?: string;

  constructor(
    jobId: string,
    bandOrLimits: string | RepositoryBand | BandLimits,
  ) {
    this.jobId = jobId;
    if (typeof bandOrLimits === "string") {
      this.limits = getBandLimits(bandOrLimits);
    } else if ("maxTokens" in bandOrLimits) {
      this.limits = bandOrLimits;
    } else {
      this.limits = getBandLimits(bandOrLimits);
    }
  }

  get consumedTokens(): number {
    return this._consumedTokens;
  }

  get consumedTurns(): number {
    return this._consumedTurns;
  }

  get filesExamined(): number {
    return this._filesExamined;
  }

  get isFinished(): boolean {
    return this._isFinished;
  }

  get finishReason(): string | undefined {
    return this._finishReason;
  }

  get isBudgetReached(): boolean {
    return this._budgetReached;
  }

  get warning(): string | undefined {
    return this._warning;
  }

  /**
   * Registra um turno / chamada de ferramenta executada pelo agente.
   * Se atingir o teto de turnos, bloqueia novas chamadas e emite aviso explícito.
   */
  recordTurn(): {
    allowed: boolean;
    turns: number;
    maxTurns: number;
    warning?: string;
  } {
    if (this._isFinished) {
      return {
        allowed: false,
        turns: this._consumedTurns,
        maxTurns: this.limits.maxTurns,
        warning: "job already finished",
      };
    }
    if (this._consumedTurns >= this.limits.maxTurns) {
      this._budgetReached = true;
      this._warning = this.generateBudgetWarning("turns");
      return {
        allowed: false,
        turns: this._consumedTurns,
        maxTurns: this.limits.maxTurns,
        warning: this._warning,
      };
    }

    this._consumedTurns += 1;

    if (this._consumedTurns >= this.limits.maxTurns) {
      this._budgetReached = true;
      this._warning = this.generateBudgetWarning("turns");
    }

    return {
      allowed: true,
      turns: this._consumedTurns,
      maxTurns: this.limits.maxTurns,
      warning: this._warning,
    };
  }

  /**
   * Registra consumo de tokens de inferência (input + output).
   * Se ultrapassar o teto da faixa, marca encerramento por teto com aviso explícito.
   */
  recordTokens(
    inputTokens: number,
    outputTokens: number,
  ): {
    allowed: boolean;
    tokens: number;
    maxTokens: number;
    warning?: string;
  } {
    const additional = Math.max(0, inputTokens) + Math.max(0, outputTokens);
    this._consumedTokens += additional;

    if (this._consumedTokens >= this.limits.maxTokens) {
      this._budgetReached = true;
      this._warning = this.generateBudgetWarning("tokens");
      return {
        allowed: false,
        tokens: this._consumedTokens,
        maxTokens: this.limits.maxTokens,
        warning: this._warning,
      };
    }

    return {
      allowed: true,
      tokens: this._consumedTokens,
      maxTokens: this.limits.maxTokens,
    };
  }

  /**
   * Registra leitura / exame de um arquivo do repositório.
   */
  recordFile(): {
    allowed: boolean;
    files: number;
    maxFiles: number;
    warning?: string;
  } {
    if (this._filesExamined >= this.limits.maxFiles) {
      return {
        allowed: false,
        files: this._filesExamined,
        maxFiles: this.limits.maxFiles,
        warning: `file examination limit of ${this.limits.maxFiles} reached for band ${this.limits.band}`,
      };
    }
    this._filesExamined += 1;
    return {
      allowed: true,
      files: this._filesExamined,
      maxFiles: this.limits.maxFiles,
    };
  }

  /**
   * Parada antecipada quando o agente esgota as hipóteses de vulnerabilidade (Critério 2).
   */
  earlyStop(reason: "exhausted" | "done" = "exhausted"): {
    finished: boolean;
    reason: string;
    summary: string;
  } {
    this._isFinished = true;
    this._finishReason = reason;
    const summary =
      reason === "exhausted"
        ? `Análise encerrada antecipadamente: o agente esgotou as hipóteses com ${this._consumedTurns}/${this.limits.maxTurns} turnos e ${this._consumedTokens}/${this.limits.maxTokens} tokens consumidos.`
        : `Análise finalizada com sucesso: ${this._consumedTurns}/${this.limits.maxTurns} turnos e ${this._consumedTokens}/${this.limits.maxTokens} tokens consumidos.`;
    return { finished: true, reason, summary };
  }

  /**
   * Encerramento pelo teto de orçamento com aviso explícito (Critério 4).
   */
  finishWithBudgetCeiling(limitType: "tokens" | "turns" = "tokens"): {
    finished: boolean;
    reason: "budget";
    warning: string;
  } {
    this._isFinished = true;
    this._finishReason = "budget";
    this._budgetReached = true;
    if (!this._warning) {
      this._warning = this.generateBudgetWarning(limitType);
    }
    return { finished: true, reason: "budget", warning: this._warning };
  }

  /**
   * Gera aviso explícito de teto de gasto atingido (RF-IA-06, RN-09, RN-13).
   */
  generateBudgetWarning(limitType: "tokens" | "turns"): string {
    return `Teto de gasto atingido para a faixa '${this.limits.band}' (${this._consumedTokens}/${this.limits.maxTokens} tokens, ${this._consumedTurns}/${this.limits.maxTurns} turnos). Limite de ${limitType} excedido. Execução encerrada com resultado parcial. Créditos não utilizados foram liberados.`;
  }

  /**
   * Calcula liquidação financeira e liberação do crédito não utilizado (RN-11).
   */
  calculateSettlement(
    measuredCost?: bigint,
    margin = 1.0,
  ): { debited: bigint; released: bigint } {
    const cost = measuredCost ?? BigInt(this._consumedTokens);
    return calculateBudgetSettlement(
      this.limits.reservedCreditsCap,
      cost,
      margin,
    );
  }
}

/**
 * Liquidação de créditos do job com devolução do saldo não utilizado (RN-11, KAN-93).
 */
export async function settleJobBudgetCredits(
  tx: Transaction<Database>,
  ctx: CreditsContext,
  opts: {
    jobId: string;
    tracker: JobBudgetTracker;
    margin?: number;
    reason?: string;
  },
): Promise<{ debited: bigint; released: bigint; warning?: string }> {
  const measured = BigInt(opts.tracker.consumedTokens);
  const reason = opts.reason ?? opts.tracker.warning ?? "job budget settled";
  const { debited, released } = await settleCredits(tx, ctx, {
    jobId: opts.jobId,
    measured,
    margin: opts.margin ?? 1.0,
    reason,
  });
  return { debited, released, warning: opts.tracker.warning };
}
