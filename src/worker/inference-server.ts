// Proxy de inferência em processo (KAN-95, D-26). Ouve só em 127.0.0.1, porta
// aleatória, durante o ANALYZE de um job. O Pi fala com ele com uma chave
// fictícia (models.json); a chave real fica aqui e é lida a cada chamada por
// `handleInferenceRequest` (src/runner/inference-proxy.ts).
//
// O pedido do Pi sai sem streaming para o provedor (o consumo vem no `usage`
// da resposta) e, se o Pi pediu stream, volta convertido em SSE.
import type { JobBudgetTracker } from "../runner/budget";
import {
  type InferenceProxyConfig,
  type InferenceProxyDeps,
  InferenceProxyError,
  type InferenceUsage,
  handleInferenceRequest,
} from "../runner/inference-proxy";

export type ForwardFn = InferenceProxyDeps["forward"];

/** Chamada HTTP real ao provedor compatível com OpenAI chat completions. */
export const httpForward: ForwardFn = async (url, apiKey, body) => {
  const res = await fetch(`${url.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
    redirect: "error",
  });
  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    // resposta sem JSON: o status já diz que falhou
  }
  return { status: res.status, json };
};

export interface InferenceServerOptions {
  tenantId: string;
  jobId: string;
  /** Modelo fixado pelo worker; o do pedido é ignorado. */
  model: string;
  cfg: InferenceProxyConfig;
  forward: ForwardFn;
  jobBudget?: JobBudgetTracker;
  /** Recebe o consumo de cada chamada (medição do job). */
  onUsage: (usage: InferenceUsage) => void;
}

export interface InferenceServer {
  /** Base URL para o models.json do Pi (`.../v1`). */
  url: string;
  close(): void;
}

const MAX_BODY_BYTES = 8 * 1024 * 1024;

const errorResponse = (status: number, code: string) =>
  Response.json({ error: { message: code, code } }, { status });

/** Resposta JSON de chat completion → SSE de um único chunk + fim. */
export function completionToSse(json: Record<string, unknown>): string {
  const choices = Array.isArray(json.choices) ? json.choices : [];
  const choice = (choices[0] ?? {}) as Record<string, unknown>;
  const message = (choice.message ?? {}) as Record<string, unknown>;
  const toolCalls = Array.isArray(message.tool_calls)
    ? (message.tool_calls as Record<string, unknown>[]).map((tc, index) => ({
        index,
        id: tc.id,
        type: "function",
        function: tc.function,
      }))
    : undefined;
  const base = {
    id: json.id ?? "chatcmpl-hive",
    object: "chat.completion.chunk",
    created: json.created ?? 0,
    model: json.model ?? "",
  };
  const chunks = [
    {
      ...base,
      choices: [
        {
          index: 0,
          delta: {
            role: "assistant",
            content: typeof message.content === "string" ? message.content : "",
            ...(toolCalls ? { tool_calls: toolCalls } : {}),
          },
          finish_reason: null,
        },
      ],
    },
    {
      ...base,
      choices: [
        { index: 0, delta: {}, finish_reason: choice.finish_reason ?? "stop" },
      ],
      usage: json.usage,
    },
  ];
  return `${chunks.map((c) => `data: ${JSON.stringify(c)}`).join("\n\n")}\n\ndata: [DONE]\n\n`;
}

export function startInferenceServer(
  opts: InferenceServerOptions,
): InferenceServer {
  let spent = 0;
  const deps: InferenceProxyDeps = {
    forward: opts.forward,
    // Teto por máquina já é aplicado em `handleInferenceRequest`; aqui o
    // acumulado é do processo (ver InferenceProxyConfig.spendLimitCents).
    spentCentsSoFar: () => spent,
    record: async (_t, _j, _m, usage) => {
      spent +=
        usage.inputTokens * opts.cfg.pricePerInputTokenCents +
        usage.outputTokens * opts.cfg.pricePerOutputTokenCents;
      opts.onUsage(usage);
    },
    jobBudget: opts.jobBudget,
  };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (req.method !== "POST" || !path.endsWith("/chat/completions")) {
        return errorResponse(404, "not_found");
      }
      const len = Number(req.headers.get("content-length") ?? 0);
      if (len > MAX_BODY_BYTES) return errorResponse(413, "body_too_large");
      let body: Record<string, unknown>;
      try {
        const text = await req.text();
        if (text.length > MAX_BODY_BYTES) {
          return errorResponse(413, "body_too_large");
        }
        body = JSON.parse(text) as Record<string, unknown>;
      } catch {
        return errorResponse(400, "invalid_json");
      }
      const wantsStream = body.stream === true;
      const { stream: _s, stream_options: _o, ...rest } = body;
      const upstream = { ...rest, model: opts.model, stream: false };
      try {
        const out = await handleInferenceRequest(
          {
            tenantId: opts.tenantId,
            jobId: opts.jobId,
            model: opts.model,
            body: upstream,
          },
          opts.cfg,
          deps,
        );
        if (out.status < 200 || out.status >= 300) {
          // Não repassa o corpo de erro do provedor: pode ecoar cabeçalhos.
          return errorResponse(502, `provider_status_${out.status}`);
        }
        const json = out.body as Record<string, unknown>;
        if (!wantsStream) return Response.json(json);
        return new Response(completionToSse(json), {
          headers: { "content-type": "text/event-stream" },
        });
      } catch (e) {
        if (e instanceof InferenceProxyError) {
          return errorResponse(e.status, e.code);
        }
        return errorResponse(502, "provider_unreachable");
      }
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}/v1`,
    close: () => server.stop(true),
  };
}
