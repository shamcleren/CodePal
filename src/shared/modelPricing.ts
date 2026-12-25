import type { ModelPricing } from "./usageTypes";

export type TokenCostInput = {
  agent?: string;
  model?: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
};

export type PricingMatchSource = "exact" | "normalized" | "contained" | "fallback";

export type PricingMatch = {
  pricing: ModelPricing;
  source: PricingMatchSource;
};

export function estimateTokenCost(
  tokens: TokenCostInput,
  pricing: ModelPricing[],
  options: { allowModelFallback?: boolean } = {},
): number | undefined {
  const match = resolveModelPricing(tokens, pricing, options);
  if (!match) return undefined;
  const inputPerMillion = parsePricePerMillion(match.pricing.inputPerMillion);
  const outputPerMillion = parsePricePerMillion(match.pricing.outputPerMillion);
  const cacheReadPerMillion = parsePricePerMillion(match.pricing.cacheReadPerMillion);
  const cacheCreationPerMillion = parsePricePerMillion(match.pricing.cacheCreationPerMillion);
  if (
    inputPerMillion === null ||
    outputPerMillion === null ||
    cacheReadPerMillion === null ||
    cacheCreationPerMillion === null
  ) {
    return undefined;
  }

  const cost =
    (tokens.inputTokens / 1_000_000) * inputPerMillion +
    (tokens.outputTokens / 1_000_000) * outputPerMillion +
    (tokens.cacheReadTokens / 1_000_000) * cacheReadPerMillion +
    (tokens.cacheCreationTokens / 1_000_000) * cacheCreationPerMillion;
  return cost > 0 ? cost : undefined;
}

export function resolveModelPricing(
  tokens: Pick<TokenCostInput, "agent" | "model">,
  pricing: ModelPricing[],
  options: { allowModelFallback?: boolean } = {},
): PricingMatch | undefined {
  const candidates = pricingCandidates(tokens, options);
  for (const candidate of candidates) {
    const exactMatch = pricing.find(
      (price) =>
        normalizedModelText(price.modelId) === candidate.normalized ||
        normalizedModelText(price.displayName) === candidate.normalized,
    );
    if (exactMatch) {
      return { pricing: exactMatch, source: candidate.fallback ? "fallback" : "exact" };
    }

    const canonical = canonicalModelKey(candidate.value);
    if (canonical) {
      const normalizedMatch = pricing
        .filter((price) =>
          canonicalModelKey(price.modelId) === canonical ||
          canonicalModelKey(price.displayName) === canonical,
        )
        .sort((a, b) => b.modelId.length - a.modelId.length)[0];
      if (normalizedMatch) {
        return { pricing: normalizedMatch, source: candidate.fallback ? "fallback" : "normalized" };
      }
    }

    const containedMatch = pricing
      .filter((price) => {
        const modelId = normalizedModelText(price.modelId);
        const displayName = normalizedModelText(price.displayName);
        return (
          isSafeContainedModelMatch(candidate.normalized, modelId) ||
          isSafeContainedModelMatch(candidate.normalized, displayName)
        );
      })
      .sort((a, b) => b.modelId.length - a.modelId.length)[0];
    if (containedMatch) {
      return { pricing: containedMatch, source: candidate.fallback ? "fallback" : "contained" };
    }
  }
  return undefined;
}

export function fallbackModelForAgent(agent: string | undefined): string | undefined {
  if (agent === "codex") return "codex-default";
  if (agent === "claude") return "claude-sonnet-4-5-20250929";
  return undefined;
}

/**
 * Maps a raw usage model string (e.g. `cursor/claude-opus-5-5@1m`) to the priced
 * `modelId` it should be billed as, using the same matching rules as
 * `resolveModelPricing`. Results are memoized per resolver instance.
 */
export function createPricingModelKeyResolver(
  pricing: Array<Pick<ModelPricing, "modelId" | "displayName">>,
): (model: string | null | undefined) => string {
  const rows = pricing.map((row) => ({
    modelId: row.modelId,
    displayName: row.displayName,
    inputPerMillion: "0",
    outputPerMillion: "0",
    cacheReadPerMillion: "0",
    cacheCreationPerMillion: "0",
  }));
  const exactIds = new Set(rows.map((row) => row.modelId));
  const cache = new Map<string, string>();
  return (model) => {
    const raw = model?.trim() || "unknown";
    if (exactIds.has(raw)) return raw;
    const cached = cache.get(raw);
    if (cached !== undefined) return cached;
    const resolved = resolveModelPricing({ model: raw }, rows, { allowModelFallback: false })?.pricing.modelId ?? raw;
    cache.set(raw, resolved);
    return resolved;
  };
}

function pricingCandidates(
  tokens: Pick<TokenCostInput, "agent" | "model">,
  options: { allowModelFallback?: boolean },
): Array<{ value: string; normalized: string; fallback: boolean }> {
  const normalizedModel = tokens.model?.trim();
  const values = [
    {
      value: normalizedModel && normalizedModel.toLowerCase() !== "unknown" ? normalizedModel : "",
      fallback: false,
    },
    {
      value: options.allowModelFallback === false ? "" : fallbackModelForAgent(tokens.agent) ?? "",
      fallback: true,
    },
  ].filter((candidate) => candidate.value.length > 0);

  return values.map((candidate) => ({
    ...candidate,
    normalized: normalizedModelText(candidate.value),
  }));
}

function parsePricePerMillion(value: string): number | null {
  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed)) return null;
  return parsed;
}

function normalizedModelText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[/_.\s]+/g, "-")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

const DISTINCT_VARIANT_TOKENS = new Set([
  "mini",
  "nano",
  "spark",
  "lite",
  "pro",
  "flash",
  "ultra",
  "max",
  "highspeed",
  "codex",
  "astra",
  "sol",
  "terra",
  "luna",
]);

/**
 * Prevents substring false positives such as matching `claude-opus-5-6` to `claude-opus-5`,
 * `gpt-5-4` to `gpt-5`, or `gpt-5-3-codex-spark` to `gpt-5-3-codex`.
 */
function isSafeContainedModelMatch(candidate: string, needle: string): boolean {
  if (!needle || needle.length < 3) return false;
  let from = 0;
  while (from <= candidate.length - needle.length) {
    const idx = candidate.indexOf(needle, from);
    if (idx === -1) return false;
    const beforeOk = idx === 0 || candidate[idx - 1] === "-";
    const end = idx + needle.length;
    const afterChar = candidate[end];
    if (beforeOk && (afterChar === undefined || afterChar === "-")) {
      if (afterChar === undefined) return true;
      const tail = candidate.slice(end + 1);
      const nextToken = tail.split("-", 1)[0] ?? "";
      // Reject version continuations (e.g. `-6` after `claude-opus-5`) and distinct tier variants.
      const isMinorVersion = /^\d{1,2}$/.test(nextToken);
      if (!isMinorVersion && !DISTINCT_VARIANT_TOKENS.has(nextToken)) {
        return true;
      }
    }
    from = idx + 1;
  }
  return false;
}

export function canonicalModelKey(value: string): string | undefined {
  const normalized = normalizedModelText(value);
  const fastSuffix = /(?:^|-)fast(?:-|$)/.test(normalized) ? "-fast" : "";

  const claudeFamily = normalized.match(/(?:^|-)(?:claude-)?(opus|sonnet|haiku|fable)-(\d+)(?:-(\d+))?/);
  if (claudeFamily) {
    const [, family, major, rawMinor] = claudeFamily;
    const minor = rawMinor && rawMinor.length <= 2 ? `-${rawMinor}` : "";
    return `claude-${family}-${major}${minor}${fastSuffix}`;
  }

  const claudeLegacy = normalized.match(/(?:^|-)claude-(\d+)-(\d+)-(opus|sonnet|haiku)(?:-|$)/);
  if (claudeLegacy) {
    const [, major, minor, family] = claudeLegacy;
    return `claude-${family}-${major}-${minor}${fastSuffix}`;
  }

  // Gemini 4 elemental models (e.g. `gemini-4-neon`, `gemini-helium-tiered-xhigh`, `gemini-4-neon-t`, `orchestrator-neon`)
  const geminiElement = normalized.match(
    /(?:^|-)(?:gemini-(?:4-)?|orchestrator-)(carbon|argon|neon|hydrogen|helium)(?:-|$)/,
  );
  if (geminiElement) {
    return `gemini-4-${geminiElement[1]}`;
  }

  // Gemini numbered models (e.g. `gemini-3-8-flash`, `gemini-3-5-flash-lite`, `gemini-3-1-pro-preview`)
  const geminiVersioned = normalized.match(
    /(?:^|-)gemini-(\d+)(?:-(\d+))?-(pro|flash)(?:-(lite))?(?:-(preview))?(?:-|$)/,
  );
  if (geminiVersioned) {
    const [, major, minor, tier, lite, preview] = geminiVersioned;
    return `gemini-${major}${minor ? `-${minor}` : ""}-${tier}${lite ? "-lite" : ""}${preview ? "-preview" : ""}`;
  }

  // GPT / Codex families with explicit variant token (e.g. `codex/gpt-6.3-astra`, `gpt-5.4-mini`)
  const gptNamed = normalized.match(
    /(?:^|-)gpt-(\d+)(?:-(\d+))?-(astra|sol|terra|luna|mini|nano|codex)(?:-(spark))?(?:-|$)/,
  );
  if (gptNamed) {
    const [, major, minor, variant, spark] = gptNamed;
    return `gpt-${major}${minor ? `-${minor}` : ""}-${variant}${spark ? "-spark" : ""}`;
  }

  // Grok models (e.g. `cursor/grok-4.7@500k`, `cursor-grok-4.6-xhigh-fast`)
  const grok = normalized.match(/(?:^|-)grok-(\d+)(?:-(\d+))?(?:-|$)/);
  if (grok) {
    const [, major, minor] = grok;
    return `grok-${major}${minor ? `-${minor}` : ""}`;
  }

  return undefined;
}
