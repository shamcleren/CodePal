import type {
  AccountQuotaProvider,
  AccountQuotaSample,
  AccountQuotaWindow,
} from "./accountQuotaTypes";
import { selectCurrentCycleSamples } from "./quotaPacing";

export type QuotaCyclePeriod = "5h" | "daily" | "weekly" | "monthly";
export type QuotaModelPool = "gemini" | "claude-gpt";

export type QuotaCycleRange = {
  provider: AccountQuotaProvider;
  windowId: string;
  label: string;
  agent: string;
  modelPool?: QuotaModelPool;
  period: QuotaCyclePeriod | null;
  startMs: number;
  endMs: number;
  source: "reset-window" | "sample-jump" | "fallback";
};

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

const PERIOD_DURATION_MS: Record<QuotaCyclePeriod, number> = {
  "5h": 5 * HOUR_MS,
  daily: DAY_MS,
  weekly: 7 * DAY_MS,
  monthly: 30 * DAY_MS,
};

export function detectQuotaCyclePeriod(text: string): QuotaCyclePeriod | null {
  if (/\b(?:5h|300m|five[ -]?hours?)\b/i.test(text)) return "5h";
  if (/\b(?:7d|weekly|week|seven[ -]?days?)\b/i.test(text)) return "weekly";
  if (/\b(?:24h|1d|daily|day)\b/i.test(text)) return "daily";
  if (/\b(?:30d|monthly|month)\b/i.test(text)) return "monthly";
  return null;
}

export function inferQuotaModelPool(
  provider: AccountQuotaProvider,
  windowId: string,
  label: string,
): QuotaModelPool | undefined {
  if (provider !== "antigravity") return undefined;
  const combined = `${windowId} ${label}`.toLowerCase();
  if (combined.includes("gemini")) return "gemini";
  if (combined.includes("claude") || combined.includes("gpt")) return "claude-gpt";
  return undefined;
}

/**
 * Resolves the active allowance cycle `[startMs, endMs]` for a quota window so
 * CodePal can attribute token spend (projects, models, sessions) to that exact cycle.
 */
export function resolveQuotaCycleRange(input: {
  provider: AccountQuotaProvider;
  window: AccountQuotaWindow;
  samples: AccountQuotaSample[];
  now?: number;
}): QuotaCycleRange {
  const now = input.now ?? Date.now();
  const { provider, window, samples } = input;
  const period = detectQuotaCyclePeriod(window.label) ?? detectQuotaCyclePeriod(window.id);
  const durationMs = period ? PERIOD_DURATION_MS[period] : null;
  const modelPool = inferQuotaModelPool(provider, window.id, window.label);
  const cycleSamples = selectCurrentCycleSamples(samples, provider, window.id, now);

  let startMs: number;
  let source: QuotaCycleRange["source"];

  if (durationMs !== null && window.resetAt !== undefined && window.resetAt > now) {
    const computedStart = Math.max(0, window.resetAt - durationMs);
    if (computedStart < now) {
      startMs = computedStart;
      source = "reset-window";
    } else {
      startMs = Math.max(0, now - durationMs);
      source = "fallback";
    }
  } else if (cycleSamples.length > 0 && cycleSamples[0].sampledAt < now) {
    startMs = cycleSamples[0].sampledAt;
    source = "sample-jump";
  } else {
    startMs = Math.max(0, now - (durationMs ?? DAY_MS));
    source = "fallback";
  }

  return {
    provider,
    windowId: window.id,
    label: window.label,
    agent: provider,
    ...(modelPool ? { modelPool } : {}),
    period,
    startMs,
    endMs: now,
    source,
  };
}
