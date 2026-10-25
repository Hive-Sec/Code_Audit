import { describe, expect, test } from "bun:test";
import {
  type InferenceProxyConfig,
  type InferenceProxyDeps,
  InferenceProxyError,
  handleInferenceRequest,
  inferenceCostCents,
} from "../../src/runner/inference-proxy";

const baseConfig: InferenceProxyConfig = {
  providerBaseUrl: "https://provider.example.invalid/v1/chat/completions",
  providerApiKey: () => "sk-live-not-a-real-key",
  spendLimitCents: 1000,
  pricePerInputTokenCents: 0.01,
  pricePerOutputTokenCents: 0.02,
};

function stubDeps(
  overrides: Partial<InferenceProxyDeps> = {},
): InferenceProxyDeps & { recorded: unknown[] } {
  const recorded: unknown[] = [];
  return {
    forward: async () => ({
      status: 200,
      json: { usage: { prompt_tokens: 100, completion_tokens: 40 } },
    }),
    spentCentsSoFar: () => 0,
    record: async (tenantId, jobId, model, usage) => {
      recorded.push({ tenantId, jobId, model, usage });
    },
    ...overrides,
    recorded,
  };
}

describe("inference proxy (KAN-37)", () => {
  test("forwards the call and records token usage for the usage_meter", async () => {
    const deps = stubDeps();
    const result = await handleInferenceRequest(
      {
        tenantId: "t1",
        jobId: "j1",
        model: "deepseek-chat",
        body: { messages: [] },
      },
      baseConfig,
      deps,
    );

    expect(result.status).toBe(200);
    expect(result.usage).toEqual({ inputTokens: 100, outputTokens: 40 });
    expect(deps.recorded).toEqual([
      {
        tenantId: "t1",
        jobId: "j1",
        model: "deepseek-chat",
        usage: { inputTokens: 100, outputTokens: 40 },
      },
    ]);
  });

  test("never sends the request to anywhere but the configured provider url", async () => {
    let calledUrl: string | undefined;
    const deps = stubDeps({
      forward: async (url) => {
        calledUrl = url;
        return {
          status: 200,
          json: { usage: { prompt_tokens: 1, completion_tokens: 1 } },
        };
      },
    });

    await handleInferenceRequest(
      {
        tenantId: "t1",
        jobId: "j1",
        model: "deepseek-chat",
        body: { messages: [] },
      },
      baseConfig,
      deps,
    );

    expect(calledUrl).toBe(baseConfig.providerBaseUrl);
  });

  test("refuses to forward when the provider key is missing or revoked", async () => {
    const deps = stubDeps();
    const cfg = { ...baseConfig, providerApiKey: () => undefined };

    await expect(
      handleInferenceRequest(
        { tenantId: "t1", jobId: "j1", model: "deepseek-chat", body: {} },
        cfg,
        deps,
      ),
    ).rejects.toThrow(InferenceProxyError);
    expect(deps.recorded).toEqual([]);
  });

  test("re-reads the key on every call, so revoking it stops the very next request", async () => {
    let revoked = false;
    const cfg = {
      ...baseConfig,
      providerApiKey: () => (revoked ? undefined : "sk-live"),
    };
    const deps = stubDeps();

    await handleInferenceRequest(
      { tenantId: "t1", jobId: "j1", model: "deepseek-chat", body: {} },
      cfg,
      deps,
    );
    revoked = true;

    await expect(
      handleInferenceRequest(
        { tenantId: "t1", jobId: "j1", model: "deepseek-chat", body: {} },
        cfg,
        deps,
      ),
    ).rejects.toThrow(InferenceProxyError);
  });

  test("refuses to forward once the machine spend limit is reached", async () => {
    const deps = stubDeps({ spentCentsSoFar: () => 1000 });

    await expect(
      handleInferenceRequest(
        { tenantId: "t1", jobId: "j1", model: "deepseek-chat", body: {} },
        baseConfig,
        deps,
      ),
    ).rejects.toThrow(InferenceProxyError);
    expect(deps.recorded).toEqual([]);
  });

  test("computes the cost in cents from input and output tokens priced separately", () => {
    const cents = inferenceCostCents(
      { inputTokens: 100, outputTokens: 40 },
      { pricePerInputTokenCents: 0.01, pricePerOutputTokenCents: 0.02 },
    );
    expect(cents).toBeCloseTo(100 * 0.01 + 40 * 0.02, 6);
  });

  test("treats a response with no usage field as zero tokens, not a crash", async () => {
    const deps = stubDeps({ forward: async () => ({ status: 200, json: {} }) });
    const result = await handleInferenceRequest(
      { tenantId: "t1", jobId: "j1", model: "deepseek-chat", body: {} },
      baseConfig,
      deps,
    );
    expect(result.usage).toEqual({ inputTokens: 0, outputTokens: 0 });
  });
});
