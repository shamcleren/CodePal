import { describe, expect, it } from "vitest";
import bundledManifest from "../../docs/model-pricing.json" with { type: "json" };
import {
  canonicalModelKey,
  createPricingModelKeyResolver,
  estimateTokenCost,
  resolveModelPricing,
} from "./modelPricing";
import type { ModelPricing } from "./usageTypes";

const PRICING: ModelPricing[] = bundledManifest.pricing;

describe("modelPricing normalization and safe matching", () => {
  it("normalizes Gemini elemental models with effort/tier suffixes and missing version numbers", () => {
    expect(canonicalModelKey("gemini-4-neon")).toBe("gemini-4-neon");
    expect(canonicalModelKey("gemini-4-neon-high")).toBe("gemini-4-neon");
    expect(canonicalModelKey("gemini-4-neon-xhigh")).toBe("gemini-4-neon");
    expect(canonicalModelKey("gemini-4-neon-t")).toBe("gemini-4-neon");
    expect(canonicalModelKey("gemini-helium-tiered-xhigh")).toBe("gemini-4-helium");
    expect(canonicalModelKey("gemini-helium-high")).toBe("gemini-4-helium");
    expect(canonicalModelKey("gemini-4-hydrogen-tiered-high")).toBe("gemini-4-hydrogen");
    expect(canonicalModelKey("Orchestrator (Neon)")).toBe("gemini-4-neon");
  });

  it("matches newly observed models (GPT-6.3 Astra, Claude Opus 5.6, Gemini 4 Helium, Grok 4.7/4.6)", () => {
    const resolver = createPricingModelKeyResolver(PRICING);
    expect(resolver("gpt-6.3-astra")).toBe("gpt-6.3-astra");
    expect(resolver("codex/gpt-6.3-astra")).toBe("gpt-6.3-astra");
    expect(resolver("claude-opus-5-6")).toBe("claude-opus-5-6");
    expect(resolver("gemini-4-helium")).toBe("gemini-4-helium");
    expect(resolver("gemini-helium-tiered-xhigh")).toBe("gemini-4-helium");
    expect(resolver("cursor/grok-4.7@500k")).toBe("grok-4.7");
    expect(resolver("cursor-grok-4.6-xhigh-fast")).toBe("grok-4.6");
    expect(resolver("claude-opus-5-5-high")).toBe("claude-opus-5-5");
    expect(resolver("cursor/claude-opus-5-5@1m")).toBe("claude-opus-5-5");
  });

  it("prevents false-positive substring mispricing across minor versions and distinct variants", () => {
    const olderOnly: ModelPricing[] = [
      {
        modelId: "claude-opus-5",
        displayName: "Claude Opus 5",
        inputPerMillion: "5",
        outputPerMillion: "25",
        cacheReadPerMillion: "0.50",
        cacheCreationPerMillion: "6.25",
      },
      {
        modelId: "gpt-5.3-codex",
        displayName: "GPT-5.3 Codex",
        inputPerMillion: "2",
        outputPerMillion: "10",
        cacheReadPerMillion: "0.20",
        cacheCreationPerMillion: "0",
      },
      {
        modelId: "gpt-5",
        displayName: "GPT-5",
        inputPerMillion: "1.25",
        outputPerMillion: "10",
        cacheReadPerMillion: "0.125",
        cacheCreationPerMillion: "0",
      },
    ];

    expect(resolveModelPricing({ model: "claude-opus-5-6" }, olderOnly, { allowModelFallback: false })).toBeUndefined();
    expect(resolveModelPricing({ model: "gpt-5.3-codex-spark" }, olderOnly, { allowModelFallback: false })).toBeUndefined();
    expect(resolveModelPricing({ model: "gpt-5.4" }, olderOnly, { allowModelFallback: false })).toBeUndefined();
    expect(
      estimateTokenCost(
        {
          model: "codex-auto-review",
          inputTokens: 1_000_000,
          outputTokens: 100_000,
          cacheReadTokens: 0,
          cacheCreationTokens: 0,
        },
        PRICING,
        { allowModelFallback: false },
      ),
    ).toBeUndefined();
  });
});
