import { describe, expect, test } from "bun:test";
import {
  cacheHitRate,
  estimateCostCents,
} from "../../src/app/credits/cost-panel";

// KAN-89 (painel de custo): aritmética pura primeiro, DB depois.

const pricing = {
  creditValueCents: 2,
  pricePerInputTokenCents: 0.001,
  pricePerOutputTokenCents: 0.003,
};

describe("estimateCostCents", () => {
  test("prices input and output tokens separately", () => {
    expect(
      estimateCostCents({ input_tokens: 1000, output_tokens: 200 }, pricing),
    ).toBeCloseTo(1000 * 0.001 + 200 * 0.003, 6);
  });

  test("zero usage costs zero", () => {
    expect(
      estimateCostCents({ input_tokens: 0, output_tokens: 0 }, pricing),
    ).toBe(0);
  });
});

describe("cacheHitRate", () => {
  test("half the context from cache is a 0.5 hit rate", () => {
    expect(cacheHitRate({ input_tokens: 500, cache_tokens: 500 })).toBe(0.5);
  });

  test("no cache at all is a zero hit rate, not NaN", () => {
    expect(cacheHitRate({ input_tokens: 500, cache_tokens: 0 })).toBe(0);
  });

  test("no tokens at all is a zero hit rate, not a division by zero", () => {
    expect(cacheHitRate({ input_tokens: 0, cache_tokens: 0 })).toBe(0);
  });

  test("entirely served from cache is a 1.0 hit rate", () => {
    expect(cacheHitRate({ input_tokens: 0, cache_tokens: 500 })).toBe(1);
  });
});
