import type { JobBudgetTracker } from "./budget";

/**
 * Proxy de inferência do estágio ANALYZE (RF-RUN-05, KAN-37, KAN-93).
 *
 * Único destino de rede que o sandbox do Pi alcança durante ANALYZE — a
 * restrição de rede em si é responsabilidade do host/firewall (D-20,
 * examples/vps-hetzner/host/nftables-vps-b.conf); este módulo é o lado aplicativo: dono
 * exclusivo da chave do provedor, com teto de gasto por máquina,
 * teto de tokens por faixa de repositório (KAN-93, RF-IA-06, P-07) e
 * contagem de tokens por job para o usage_meter.
 *
 * A chave nunca vem da requisição do sandbox (que só manda model + body do
 * chat completion) e é lida a cada chamada via `providerApiKey()`, nunca
 * guardada em variável de módulo — assim, revogar a chave na fonte (env,
 * secret manager) tem efeito imediato na próxima chamada, sem reiniciar o
 * proxy.
 */

export class InferenceProxyError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "InferenceProxyError";
  }
}

export interface InferenceProxyConfig {
  /** Único destino para onde este proxy encaminha — fixo, nunca vem da requisição. */
  providerBaseUrl: string;
  /** Lida a cada chamada: permite revogar a chave sem reiniciar o processo. */
  providerApiKey: () => string | undefined;
  /** Teto de gasto por máquina, em centavos, acumulado desde o boot do proxy. */
  spendLimitCents: number;
  pricePerInputTokenCents: number;
  pricePerOutputTokenCents: number;
}

export interface InferenceRequest {
  tenantId: string;
  jobId: string;
  model: string;
  /** Corpo opaco do chat completion; o proxy não interpreta, só repassa. */
  body: unknown;
}

export interface InferenceUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface InferenceForwardResult {
  status: number;
  body: unknown;
  usage: InferenceUsage;
}

export interface InferenceProxyDeps {
  /** Chamada HTTP real ao provedor; isolada para o teste poder trocar por um stub. */
  forward: (
    url: string,
    apiKey: string,
    body: unknown,
  ) => Promise<{ status: number; json: Record<string, unknown> }>;
  /** Gasto já acumulado nesta máquina desde o boot do proxy, em centavos. */
  spentCentsSoFar: () => number;
  /** Grava o consumo da chamada (soma ao gasto acumulado e alimenta o usage_meter). */
  record: (
    tenantId: string,
    jobId: string,
    model: string,
    usage: InferenceUsage,
  ) => Promise<void>;
  /** Opcional: rastreador de teto de gastos do job (KAN-93, RF-IA-06, P-07). */
  jobBudget?: JobBudgetTracker;
}

function extractUsage(json: Record<string, unknown>): InferenceUsage {
  const usage = json.usage as Record<string, unknown> | undefined;
  const inputTokens = Number(usage?.prompt_tokens ?? 0);
  const outputTokens = Number(usage?.completion_tokens ?? 0);
  return {
    inputTokens:
      Number.isFinite(inputTokens) && inputTokens > 0 ? inputTokens : 0,
    outputTokens:
      Number.isFinite(outputTokens) && outputTokens > 0 ? outputTokens : 0,
  };
}

function usageCostCents(
  usage: InferenceUsage,
  cfg: InferenceProxyConfig,
): number {
  return (
    usage.inputTokens * cfg.pricePerInputTokenCents +
    usage.outputTokens * cfg.pricePerOutputTokenCents
  );
}

/**
 * Encaminha um pedido de chat completion do ANALYZE ao provedor real.
 *
 * Nunca aceita URL do chamador: `cfg.providerBaseUrl` é o único destino
 * possível, o que é o que garante o critério de aceite "sandbox não
 * alcança nenhum outro destino" do lado aplicativo (T-08).
 *
 * Aplica teto de gasto por máquina e teto de tokens por job (KAN-93).
 */
export async function handleInferenceRequest(
  req: InferenceRequest,
  cfg: InferenceProxyConfig,
  deps: InferenceProxyDeps,
): Promise<InferenceForwardResult> {
  const apiKey = cfg.providerApiKey();
  if (!apiKey) {
    throw new InferenceProxyError(
      "provider key is not configured or was revoked",
      "proxy_key_revoked",
      403,
    );
  }

  const spent = deps.spentCentsSoFar();
  if (spent >= cfg.spendLimitCents) {
    throw new InferenceProxyError(
      "machine spend limit reached",
      "proxy_spend_limit",
      402,
    );
  }

  if (deps.jobBudget?.isBudgetReached) {
    throw new InferenceProxyError(
      deps.jobBudget.warning ?? "job token budget ceiling reached",
      "job_budget_ceiling",
      402,
    );
  }

  const { status, json } = await deps.forward(
    cfg.providerBaseUrl,
    apiKey,
    req.body,
  );
  const usage = extractUsage(json);

  await deps.record(req.tenantId, req.jobId, req.model, usage);

  if (deps.jobBudget) {
    deps.jobBudget.recordTokens(usage.inputTokens, usage.outputTokens);
  }

  return { status, body: json, usage };
}

/** Custo em centavos de uma chamada, dado o preço por token configurado. */
export function inferenceCostCents(
  usage: InferenceUsage,
  cfg: Pick<
    InferenceProxyConfig,
    "pricePerInputTokenCents" | "pricePerOutputTokenCents"
  >,
): number {
  return usageCostCents(usage, cfg as InferenceProxyConfig);
}
