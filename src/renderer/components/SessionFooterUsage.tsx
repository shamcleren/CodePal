import type { ModelPricing, SessionTokenUsageResult, UsageContext } from "../../shared/usageTypes";
import type { ResolvedLocale } from "../../shared/i18nTypes";
import { sessionContextPercent } from "../../shared/sessionDiagnostics";
import { useI18n } from "../i18n";
import { estimateTokenCost, formatUsageCost, formatUsageTokens, selectUsageCost } from "../usageFormat";
import type { UsageCostKind } from "../usageFormat";

export type SessionFooterUsageSummary = {
  requestCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheTokens: number;
  context?: UsageContext;
  cost: number | null;
  costKind?: UsageCostKind;
  costCurrency?: string;
};

function estimatePersistedUsageCost(
  persisted: SessionTokenUsageResult["persisted"],
  pricing: ModelPricing[],
): number | null {
  let total = 0;
  let matched = false;

  for (const row of persisted) {
    const cost = row.estimatedCost ?? estimateTokenCost(
      {
        agent: row.agent,
        model: row.model,
        inputTokens: row.inputTokens,
        outputTokens: row.outputTokens,
        cacheReadTokens: row.cacheReadTokens,
        cacheCreationTokens: row.cacheCreationTokens,
      },
      pricing,
      { allowModelFallback: false },
    );
    if (cost === undefined) continue;
    matched = true;
    total += cost;
  }

  return matched ? total : null;
}

function normalizeFooterContext(
  context: UsageContext | undefined,
): SessionFooterUsageSummary["context"] | undefined {
  if (!context) return undefined;
  const derivedPercent = sessionContextPercent(context);
  const hasUsed = typeof context.used === "number" && Number.isFinite(context.used);
  const hasMax = typeof context.max === "number" && Number.isFinite(context.max);
  if (typeof derivedPercent !== "number" || !Number.isFinite(derivedPercent)) {
    if (!hasUsed && !hasMax) {
      return undefined;
    }
    return context;
  }

  return {
    ...context,
    percent: Math.max(0, Math.round(derivedPercent)),
  };
}

function contextValue(context: UsageContext | undefined, locale: ResolvedLocale): string {
  if (!context) {
    return "";
  }
  if (typeof context.percent === "number" && Number.isFinite(context.percent)) {
    return `${context.percent}%`;
  }
  if (typeof context.used === "number" && Number.isFinite(context.used)) {
    return formatUsageTokens(context.used, locale);
  }
  if (typeof context.max === "number" && Number.isFinite(context.max)) {
    return formatUsageTokens(context.max, locale);
  }
  return "";
}

function contextToneFromUsage(context: UsageContext | undefined): "normal" | "notice" | "warning" | "danger" | undefined {
  if (typeof context?.percent !== "number" || !Number.isFinite(context.percent)) {
    return undefined;
  }
  return contextTone(context.percent);
}

function contextTone(percent: number): "normal" | "notice" | "warning" | "danger" {
  if (percent >= 95) return "danger";
  if (percent >= 85) return "warning";
  if (percent >= 70) return "notice";
  return "normal";
}

export function summarizeSessionFooterUsage(
  usage: SessionTokenUsageResult | null | undefined,
): SessionFooterUsageSummary | null {
  if (!usage) return null;

  let requestCount = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheTokens = 0;

  for (const row of usage.persisted) {
    requestCount += row.requestCount;
    inputTokens += row.inputTokens;
    outputTokens += row.outputTokens;
    cacheTokens += row.cacheReadTokens + row.cacheCreationTokens;
  }

  if (usage.live?.tokens) {
    const live = usage.live.tokens;
    if (typeof live.input === "number") {
      inputTokens = Math.max(inputTokens, live.input);
    }
    if (typeof live.output === "number") {
      outputTokens = Math.max(outputTokens, live.output);
    }
    if (typeof live.cachedInput === "number") {
      cacheTokens = Math.max(cacheTokens, live.cachedInput);
    }

    const liveTotal =
      live.total ??
      (live.input ?? 0) +
        (live.output ?? 0) +
        (live.cachedInput ?? 0) +
        (live.reasoningOutput ?? 0);
    if (requestCount === 0 && liveTotal > 0) {
      requestCount = 1;
    }
  }

  const liveCost = selectUsageCost(usage.live?.cost);
  const persistedCost = estimatePersistedUsageCost(usage.persisted, usage.pricing);
  const cost = liveCost?.amount ?? persistedCost;
  const context = normalizeFooterContext(usage.live?.context);

  if (
    requestCount === 0 &&
    inputTokens === 0 &&
    outputTokens === 0 &&
    cacheTokens === 0 &&
    !context &&
    cost === null
  ) {
    return null;
  }

  return {
    requestCount,
    inputTokens,
    outputTokens,
    cacheTokens,
    ...(context ? { context } : {}),
    cost,
    ...(liveCost
      ? {
          costKind: liveCost.kind,
          ...(liveCost.currency ? { costCurrency: liveCost.currency } : {}),
        }
      : persistedCost !== null
        ? { costKind: "estimated" as const, costCurrency: "USD" }
        : {}),
  };
}

export function SessionFooterUsageStats({
  summary,
}: {
  summary: SessionFooterUsageSummary;
}) {
  const i18n = useI18n();
  const contextTitle =
    typeof summary.context?.used === "number" && typeof summary.context.max === "number"
      ? `${formatUsageTokens(summary.context.used, i18n.locale)} / ${formatUsageTokens(summary.context.max, i18n.locale)}`
      : undefined;
  const stats = [
    {
      key: "requests",
      label: i18n.t("session.footer.usage.requests"),
      value: summary.requestCount.toLocaleString(),
      show: summary.requestCount > 0,
    },
    {
      key: "input",
      label: i18n.t("session.footer.usage.input"),
      value: formatUsageTokens(summary.inputTokens, i18n.locale),
      show: summary.inputTokens > 0,
    },
    {
      key: "output",
      label: i18n.t("session.footer.usage.output"),
      value: formatUsageTokens(summary.outputTokens, i18n.locale),
      show: summary.outputTokens > 0,
    },
    {
      key: "cache",
      label: i18n.t("session.footer.usage.cache"),
      value: formatUsageTokens(summary.cacheTokens, i18n.locale),
      show: summary.cacheTokens > 0,
    },
    {
      key: "context",
      label: i18n.t("session.footer.usage.context"),
      value: contextValue(summary.context, i18n.locale),
      show: Boolean(summary.context),
      tone: contextToneFromUsage(summary.context),
      title: contextTitle,
    },
    {
      key: "cost",
      label:
        summary.costKind === "estimated"
          ? i18n.t("tokenStats.estimatedCost")
          : i18n.t("session.footer.usage.cost"),
      value:
        summary.cost === null
          ? ""
          : formatUsageCost(summary.cost, {
              currency: summary.costCurrency ?? (summary.costKind === "estimated" ? "USD" : undefined),
              locale: i18n.locale,
            }),
      show: summary.cost !== null,
    },
  ].filter((item) => item.show);

  if (stats.length === 0) return null;

  return (
    <div className="session-row__footer-usage" aria-label={i18n.t("session.footer.usage.label")}>
      {stats.map((item) => (
        <span
          key={item.key}
          title={item.title}
          className={[
            "session-row__footer-stat",
            `session-row__footer-stat--${item.key}`,
            item.tone ? `session-row__footer-stat--context-${item.tone}` : "",
          ].filter(Boolean).join(" ")}
        >
          <span className="session-row__footer-stat-label">{item.label}</span>
          <span className="session-row__footer-stat-value">{item.value}</span>
        </span>
      ))}
    </div>
  );
}
