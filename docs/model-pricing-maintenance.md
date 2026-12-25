# Model Pricing Maintenance

`docs/model-pricing.json` is the source manifest served from GitHub Pages:

`https://shamcleren.github.io/CodePal/model-pricing.json`

The app checks this manifest on startup and every 8 hours, then upserts rows into the
local `model_pricing` table. The default source falls back to the built-in manifest
when the published file is unavailable or older than the bundled copy. An already
installed newer manifest is not overwritten. A configured custom feed is used as-is. Prices are stored as USD per 1M tokens. The current price table
shows recommended models. Rows marked `isCurrent: false` still supply rates for cost estimates.
Installed clients maintain their own append-only
`model_pricing_history` snapshots when a model first appears or its price changes.

## Update Flow

When asked to update model pricing:

1. Check the default supported model set.
   - Agent-specific models: `REQUIRED_MODEL_IDS` in `src/main/pricing/modelPricingCatalog.test.ts`
   - Newly observed agent models from local history when relevant, especially CodeBuddy `extra.modelId`
2. Keep the current price table focused on recommended models.
   - Set `isCurrent: false` for superseded models with rates that are still needed for estimates.
   - Remove retired or dated snapshot rows when their rates are already covered by existing pricing history.
   - Do not add a remote `pricingHistory` section for routine updates; clients derive history locally.
3. Prefer official provider pricing pages. If a provider publishes tiered prices, use the default short-context interactive tier unless the model ID itself encodes a long-context variant.
4. Keep every `modelId` unique and exactly equal to the model string written into `token_usage.model`.
5. Run:

```bash
npm run pricing:check
npm test -- src/main/pricing/modelPricingSync.test.ts
```

6. After merge, publish the updated `docs/model-pricing.json` through GitHub Pages.

## Notes

- Cache creation is `0` when the provider says cache writes are free or does not publish a separate cache-write price.
- Custom user providers cannot be pre-enumerated; add those rows only when a stable default needs current cost estimates.

## Official sources checked on 2026-12-02

- [OpenAI](https://developers.openai.com/api/docs/pricing?context-length=short): standard short-context text rates. Where offered, the cache-write price uses 30-minute retention.
- [Claude](https://platform.claude.com/docs/en/about-claude/pricing): first-party standard text rates and 5-minute cache writes; use the short-context tier when applicable.
- [Gemini Developer API](https://aistudio.google.com/docs/pricing): standard paid synchronous text rates, not Batch, Vertex AI, or Google AI subscriber quotas; the Argon promotional rate has expired. Gemini 3.8 Flash and 3.6 Flash use the December offer ($0.75/$3.75/$0.075 per million input/output/cached input); Google announces $1.50/$7.50/$0.15 from January 1, 2027. Cache storage by the hour is outside CodePal’s estimate. Gemini 3.1 Pro Preview uses the ≤200k prompt tier.
- [Gemini lifecycle](https://aistudio.google.com/docs/deprecations): Gemini 2.5 Pro and Flash remain outside the catalog; old IDs route to 3.8 Flash and 3.5 Flash-Lite, respectively.
- [OpenAI lifecycle](https://developers.openai.com/api/docs/deprecations): GPT-5.3 Codex and GPT-5.4 Nano are deprecated and removed from the current list (announced shutdown April 1, 2027). Existing local history is retained.
- [DeepSeek](https://api-docs.deepseek.com/quick_start/pricing/): first-party default peak-hour rates, not off-peak or aggregator rates.
- [Kimi](https://platform.kimi.ai/docs/pricing/chat): direct K3 and K3.1 rates and 5-minute cache writes. K2 remains available to existing API accounts until its announced retirement.
- [Xiaomi MiMo](https://platform.xiaomimimo.com/token-plan/): older V2.5 IDs were retired and removed from the current manifest.

On 2026-12-11, the [OpenAI standard rates](https://developers.openai.com/api/docs/pricing?context-length=short)
confirmed the listed Astra prices. The current table features GPT-6.2 Astra and the latest
models in the Sol, Terra, Luna, Fable, Opus, Sonnet and Haiku families. Earlier versions
retain their listed rates for cost estimates.

On 2026-12-25, added verified short-context standard API rates for GPT-6.3 Astra ($8/$40/$0.40/$10),
Claude Opus 5.6 ($4/$20/$0.20/$5), Gemini 4 Helium ($1.50/$7.50/$0.075/$0), and xAI Grok 4.7 / 4.6
($2/$6/$0.50/$0, <200k tier).

Displayed costs estimate API-equivalent usage; they are not subscription invoices.
