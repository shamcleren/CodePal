import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AnalyticsMetric, TokenTrendGranularity, TokenTrendPoint, TokenTrendResult } from "../../shared/analyticsTypes";
import type { ModelPricing, TokenStatsFilters, TokenStatsResult } from "../../shared/usageTypes";
import { UNKNOWN_PROJECT_NAME, UNKNOWN_PROJECT_PATH, isUnknownProjectPath, sortProjectRows } from "../../shared/projectAttribution";
import { useI18n } from "../i18n";
import { readAnalyticsPagePreferences, writeAnalyticsPagePreferences } from "../projectViewPreferences";
import { estimateTokenCost, formatMetricValue, formatUsageCost, formatUsageTokens } from "../usageFormat";
import type { ReactNode } from "react";
import { SessionUsageRanking } from "./SessionUsageRanking";
import type { SessionRankOrder } from "../../shared/sessionAnalysisTypes";
import { AnalyticsLineChart } from "./AnalyticsLineChart";
import type { TrendGroupMode } from "./AnalyticsLineChart";
import { resolveModelPricing } from "../../shared/modelPricing";
import { formatPricingChangeNotice } from "../pricingNotice";
import type { ResolvedLocale } from "../../shared/i18nTypes";
import { formatCompactCount } from "../../shared/compactNumber";
import { formatMoney, toDisplayCurrency } from "../../shared/currency";
import { computeCacheSavingsUsd } from "../../shared/sessionDiagnostics";

type RangePreset = "today" | "7d" | "30d" | "custom";
type BreakdownMode = "project" | "model" | "agent";

export const TREND_METRICS = ["tokens", "cost"] as const satisfies readonly AnalyticsMetric[];
export const TREND_GROUP_MODES = ["project", "agent", "model", "tokenType"] as const satisfies readonly TrendGroupMode[];
export const BREAKDOWN_MODES = ["project", "model", "agent"] as const satisfies readonly BreakdownMode[];
export const ANALYTICS_AUTO_REFRESH_INTERVAL_MS = 30_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const OVERVIEW_SHARE_LIMIT = 4;

export type AnalyticsBreakdownRow = {
  key: string;
  name: string;
  fullName?: string;
  agent: string;
  requestCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  totalTokens: number;
  cost: number;
  unpriced?: boolean;
  unpricedTokens?: number;
};

type UsageRank = {
  key: string;
  requestCount: number;
  totalTokens: number;
};

type ProjectFilterOption = {
  projectPath: string;
  projectName: string;
};

type AnalyticsDataFilters = {
  projectPath?: string;
  agent?: string;
  model?: string;
};

export async function loadAnalyticsPageData(input: {
  start: number;
  end: number;
  granularity: TokenTrendGranularity;
  filters: AnalyticsDataFilters;
  getTokenStats: (start: number, end: number, filters?: string | TokenStatsFilters) => Promise<TokenStatsResult>;
  getTokenTrend: (
    start: number,
    end: number,
    granularity: TokenTrendGranularity,
    filters?: AnalyticsDataFilters,
  ) => Promise<TokenTrendResult>;
}): Promise<{ stats: TokenStatsResult; trend: TokenTrendResult }> {
  const hasFilters = Boolean(input.filters.agent || input.filters.model || input.filters.projectPath);
  const [stats, trend] = await Promise.all([
    hasFilters
      ? input.getTokenStats(input.start, input.end, input.filters)
      : input.getTokenStats(input.start, input.end),
    input.getTokenTrend(input.start, input.end, input.granularity, input.filters),
  ]);
  return { stats, trend };
}

const AGENT_LABELS: Record<string, string> = {
  claude: "Claude",
  codex: "Codex",
  codebuddy: "CodeBuddy",
  cursor: "Cursor",
  goland: "GoLand",
  pycharm: "PyCharm",
  antigravity: "Antigravity",
  opencode: "OpenCode",
  gemini: "Gemini CLI",
};

function resolveRange(
  preset: RangePreset,
  customStart?: string,
  customEnd?: string,
  nowMs = Date.now(),
): { start: number; end: number } {
  const startOfDay = new Date(nowMs);
  startOfDay.setHours(0, 0, 0, 0);
  switch (preset) {
    case "today":
      return { start: startOfDay.getTime(), end: nowMs };
    case "7d":
    case "30d":
      startOfDay.setDate(startOfDay.getDate() - (preset === "7d" ? 6 : 29));
      return { start: startOfDay.getTime(), end: nowMs };
    case "custom": {
      const start = customStart ? new Date(customStart + "T00:00:00").getTime() : startOfDay.getTime();
      if (!customEnd) return { start, end: nowMs };
      const lastDay = new Date(customEnd + "T00:00:00");
      return { start, end: lastDay.setDate(lastDay.getDate() + 1) };
    }
  }
}

function defaultGranularity(preset: RangePreset, start: number, end: number): TokenTrendGranularity {
  if (preset === "today") return "minute";
  if (preset === "custom") {
    const lastDay = new Date(Math.max(start, end - 1));
    return new Date(start).toDateString() === lastDay.toDateString() ? "minute" : "hour";
  }
  return "hour";
}

export function resolveAnalyticsCurrentRange(
  preset: RangePreset,
  customStart?: string,
  customEnd?: string,
  nowMs = Date.now(),
): { startMs: number; endMs: number } {
  const { start, end } = resolveRange(preset, customStart, customEnd, nowMs);
  return { startMs: start, endMs: end };
}

function agentLabel(agent: string): string {
  return AGENT_LABELS[agent] ?? agent;
}

function formatModelPricingTooltip(
  model: string,
  agent: string,
  pricing: ModelPricing[],
  locale: ResolvedLocale,
): string | undefined {
  const zh = locale.startsWith("zh");
  const match = resolveModelPricing({ agent, model }, pricing, { allowModelFallback: false });
  if (!match) {
    return zh ? "暂无官方单价，未计入估算费用" : "No pricing entry; excluded from estimated cost";
  }
  const p = match.pricing;
  const fmt = (raw: string) => {
    const val = Number.parseFloat(raw);
    if (!Number.isFinite(val)) return raw;
    return formatUsageCost(val, { currency: "USD", locale });
  };
  const parts = [
    `${zh ? "输入" : "In"} ${fmt(p.inputPerMillion)}`,
    `${zh ? "输出" : "Out"} ${fmt(p.outputPerMillion)}`,
  ];
  if (Number.parseFloat(p.cacheReadPerMillion) > 0) {
    parts.push(`${zh ? "缓存读" : "Cache read"} ${fmt(p.cacheReadPerMillion)}`);
  }
  if (Number.parseFloat(p.cacheCreationPerMillion) > 0) {
    parts.push(`${zh ? "缓存写" : "Cache write"} ${fmt(p.cacheCreationPerMillion)}`);
  }
  return `${p.displayName} (${zh ? "每百万 Token" : "per 1M tokens"}): ${parts.join(" · ")}`;
}

function estimateCost(
  stats: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number },
  pricing: ModelPricing[],
  model?: string,
): number {
  return estimateTokenCost({ ...stats, model }, pricing, { allowModelFallback: false }) ?? 0;
}

export function formatAnalyticsHeroCost(value: number, locale: ResolvedLocale): string {
  return formatMoney(value, locale, { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

export function formatAnalyticsHeroTokens(value: number, locale: ResolvedLocale): string {
  return formatCompactCount(value, locale);
}

export type AnalyticsOverviewSegmentKey = "input" | "output" | "cacheRead" | "cacheWrite";

export type AnalyticsOverviewShare = {
  key: string;
  label: string;
  detail?: string;
  tokens: number;
  share: number;
};

export type AnalyticsOverview = {
  totalTokens: number;
  requests: number;
  cost: number;
  cacheHitRate: number;
  cacheSavedUsd: number;
  rangeDays: number;
  segments: Array<{ key: AnalyticsOverviewSegmentKey; tokens: number; share: number }>;
  agents: AnalyticsOverviewShare[];
  models: AnalyticsOverviewShare[];
  modelCount: number;
  agentCount: number;
  unpricedModels: string[];
  unpricedTokens: number;
  pricedTokenRatio: number;
  unpricedDetails: Array<{ model: string; agent: string; tokens: number; requests: number }>;
};

function topShares(rows: Array<Omit<AnalyticsOverviewShare, "share">>): AnalyticsOverviewShare[] {
  const total = rows.reduce((sum, row) => sum + row.tokens, 0);
  return [...rows]
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, OVERVIEW_SHARE_LIMIT)
    .map((row) => ({ ...row, share: total > 0 ? row.tokens / total : 0 }));
}

export function buildAnalyticsOverview(input: {
  data: TokenStatsResult | null;
  totals: { input: number; output: number; cacheRead: number; cacheWrite: number; requests: number; cost: number };
  rangeDays: number;
}): AnalyticsOverview {
  const { totals } = input;
  const pricing = input.data?.pricing ?? [];
  const byModel = (input.data?.byModel ?? []).filter((row) => row.totalTokens > 0);
  const byAgent = (input.data?.byAgent ?? []).filter((row) => row.totalTokens > 0);
  const totalTokens = totals.input + totals.output + totals.cacheRead + totals.cacheWrite;
  const segmentTokens: Array<[AnalyticsOverviewSegmentKey, number]> = [
    ["input", totals.input],
    ["output", totals.output],
    ["cacheRead", totals.cacheRead],
    ["cacheWrite", totals.cacheWrite],
  ];
  const cacheDenominator = totals.cacheRead + totals.input + totals.cacheWrite;

  const coverage = input.data?.pricingCoverage;
  const derivedUnpricedEntries = byModel
    .filter((row) => {
      if (row.model === "<synthetic>") return false;
      if ((row.unpricedTokens ?? 0) > 0 || (row.unpricedRequests ?? 0) > 0) return true;
      return (
        row.estimatedCost === undefined &&
        estimateTokenCost({ ...row, model: row.model }, pricing, { allowModelFallback: false }) === undefined
      );
    })
    .map((row) => ({
      model: row.model,
      agent: row.agent,
      tokens: row.unpricedTokens !== undefined && row.unpricedTokens > 0 ? row.unpricedTokens : row.totalTokens,
      requests: row.unpricedRequests !== undefined && row.unpricedRequests > 0 ? row.unpricedRequests : row.requestCount,
    }))
    .sort((a, b) => b.tokens - a.tokens);

  const unpricedDetails = coverage ? coverage.unpricedModels : derivedUnpricedEntries;
  const unpricedTokens = coverage
    ? coverage.unpricedTokens
    : derivedUnpricedEntries.reduce((sum, item) => sum + item.tokens, 0);
  const coverageTotal = coverage?.totalTokens ?? totalTokens;
  const pricedTokenRatio =
    coverageTotal > 0 ? Math.max(0, Math.min(1, (coverageTotal - unpricedTokens) / coverageTotal)) : 1;
  const unpricedModels = [...new Set(unpricedDetails.map((item) => item.model))];

  const cacheSavings = computeCacheSavingsUsd(byModel, pricing);

  return {
    totalTokens,
    requests: totals.requests,
    cost: totals.cost,
    cacheHitRate: cacheDenominator > 0 ? totals.cacheRead / cacheDenominator : 0,
    cacheSavedUsd: cacheSavings.savedUsd,
    rangeDays: input.rangeDays,
    segments: segmentTokens.map(([key, tokens]) => ({ key, tokens, share: totalTokens > 0 ? tokens / totalTokens : 0 })),
    agents: topShares(byAgent.map((row) => ({ key: row.agent, label: agentLabel(row.agent), tokens: row.totalTokens }))),
    models: topShares(
      byModel.map((row) => ({
        key: `${row.agent}:${row.model}`,
        label: row.model,
        detail: agentLabel(row.agent),
        tokens: row.totalTokens,
      })),
    ),
    modelCount: new Set(byModel.map((row) => row.model)).size,
    agentCount: new Set(byAgent.map((row) => row.agent)).size,
    unpricedModels,
    unpricedTokens,
    pricedTokenRatio,
    unpricedDetails,
  };
}

function formatSharePercent(ratio: number, locale: ResolvedLocale): string {
  if (ratio > 0 && ratio < 0.01) return "<1%";
  return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(ratio);
}

function formatOverviewUsd(value: number, locale: ResolvedLocale): string {
  const digits = toDisplayCurrency(value, locale).amount >= 100 ? 0 : 2;
  return formatMoney(value, locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

const OVERVIEW_SEGMENT_LABEL_KEYS: Record<AnalyticsOverviewSegmentKey, string> = {
  input: "tokenStats.input",
  output: "tokenStats.output",
  cacheRead: "tokenStats.cacheRead",
  cacheWrite: "tokenStats.cacheWrite",
};

function OverviewShareList({ rows, locale }: { rows: AnalyticsOverviewShare[]; locale: ResolvedLocale }) {
  if (rows.length === 0) return null;
  return (
    <ul className="analytics-overview__share-list">
      {rows.map((row, index) => (
        <li key={row.key} className="analytics-overview__share-row">
          <span className="analytics-overview__share-label" title={row.detail ? `${row.label} · ${row.detail}` : row.label}>
            {row.label}
            {row.detail ? <span className="analytics-overview__share-detail">{row.detail}</span> : null}
          </span>
          <span className="analytics-overview__share-value">
            {formatCompactCount(row.tokens, locale)} · {formatSharePercent(row.share, locale)}
          </span>
          <span className="analytics-overview__share-track" aria-hidden="true">
            <span
              className={`analytics-overview__share-fill analytics-overview__share-fill--${Math.min(index, 3)}`}
              style={{ width: `${Math.max(row.share * 100, row.share > 0 ? 2 : 0)}%` }}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}

function AnalyticsOverviewHero({ overview }: { overview: AnalyticsOverview }) {
  const i18n = useI18n();
  const { locale, t } = i18n;
  const tokens = (value: number) => formatCompactCount(value, locale);
  const multiDay = overview.rangeDays > 1;
  const perRequestTokens = overview.requests > 0 ? overview.totalTokens / overview.requests : 0;
  const perRequestCost = overview.requests > 0 ? overview.cost / overview.requests : 0;
  const perMillionCost = overview.totalTokens > 0 ? (overview.cost / overview.totalTokens) * 1_000_000 : 0;
  const visibleSegments = overview.segments.filter((segment) => segment.tokens > 0);
  const segmentLabel = (key: AnalyticsOverviewSegmentKey) => t(OVERVIEW_SEGMENT_LABEL_KEYS[key]);

  return (
    <section className="analytics-overview" aria-label={t("insight.overview")}>
      <div className="analytics-overview__primary">
        <article className="analytics-page__hero-card analytics-page__hero-card--primary analytics-page__hero-card--tokens">
          <div className="analytics-page__hero-label">{t("tokenStats.totalTokens")}</div>
          <div className="analytics-page__hero-value">{tokens(overview.totalTokens)}</div>
          <div className="analytics-page__hero-detail">
            {multiDay
              ? t("tokenStats.overview.dailyAverage", { value: tokens(overview.totalTokens / overview.rangeDays) })
              : t("tokenStats.overview.perRequest", { value: tokens(perRequestTokens) })}
          </div>
          <div
            className="analytics-overview__composition"
            role="img"
            aria-label={overview.segments
              .map((segment) => `${segmentLabel(segment.key)} ${formatSharePercent(segment.share, locale)}`)
              .join(", ")}
          >
            {visibleSegments.map((segment) => (
              <span
                key={segment.key}
                className={`analytics-overview__segment analytics-overview__segment--${segment.key}`}
                style={{ flexGrow: segment.tokens }}
                title={`${segmentLabel(segment.key)} ${tokens(segment.tokens)}`}
              />
            ))}
          </div>
          <ul className="analytics-overview__legend">
            {overview.segments.map((segment) => (
              <li key={segment.key} className="analytics-overview__legend-item">
                <span className={`analytics-overview__swatch analytics-overview__segment--${segment.key}`} aria-hidden="true" />
                <span className="analytics-overview__legend-label">{segmentLabel(segment.key)}</span>
                <span className="analytics-overview__legend-value">{tokens(segment.tokens)}</span>
                <span className="analytics-overview__legend-share">{formatSharePercent(segment.share, locale)}</span>
              </li>
            ))}
          </ul>
        </article>

        <article className="analytics-page__hero-card analytics-page__hero-card--primary analytics-page__hero-card--cost">
          <div className="analytics-page__hero-label">{t("tokenStats.estimatedCost")}</div>
          <div className="analytics-page__hero-value">{formatAnalyticsHeroCost(overview.cost, locale)}</div>
          <div className="analytics-page__hero-detail">
            {multiDay
              ? t("tokenStats.overview.dailyAverage", { value: formatOverviewUsd(overview.cost / overview.rangeDays, locale) })
              : t("tokenStats.overview.perRequest", { value: formatOverviewUsd(perRequestCost, locale) })}
          </div>
          <dl className="analytics-overview__facts">
            <div>
              <dt>{t("tokenStats.overview.costPerRequest")}</dt>
              <dd>{formatOverviewUsd(perRequestCost, locale)}</dd>
            </div>
            <div>
              <dt>{t("tokenStats.overview.costPerMillion")}</dt>
              <dd>{formatOverviewUsd(perMillionCost, locale)}</dd>
            </div>
          </dl>
          {overview.unpricedModels.length > 0 ? (
            <p
              className="analytics-overview__notice analytics-overview__notice--warn"
              title={overview.unpricedDetails
                .map((item) => `${item.model} (${agentLabel(item.agent)}): ${tokens(item.tokens)}`)
                .join("\n")}
            >
              {overview.unpricedTokens > 0 && overview.totalTokens > 0
                ? t("tokenStats.overview.pricedCoverage", {
                    pricedPercent: formatSharePercent(overview.pricedTokenRatio, locale),
                    count: overview.unpricedModels.length,
                    unpricedPercent: formatSharePercent(1 - overview.pricedTokenRatio, locale),
                  })
                : t("tokenStats.overview.unpriced", { count: overview.unpricedModels.length })}
            </p>
          ) : null}
        </article>
      </div>

      <div className="analytics-overview__stats">
        <div className="analytics-page__hero-card">
          <div className="analytics-page__hero-label">{t("tokenStats.requests")}</div>
          <div className="analytics-page__hero-value">{new Intl.NumberFormat(locale).format(overview.requests)}</div>
          <div className="analytics-page__hero-detail">
            {t("tokenStats.overview.perRequest", { value: tokens(perRequestTokens) })}
          </div>
        </div>
        <div className="analytics-page__hero-card">
          <div className="analytics-page__hero-label">{t("tokenStats.cacheHit")}</div>
          <div className="analytics-page__hero-value">{formatSharePercent(overview.cacheHitRate, locale)}</div>
          <div className="analytics-overview__meter" aria-hidden="true">
            <span style={{ width: `${Math.round(overview.cacheHitRate * 100)}%` }} />
          </div>
          {overview.cacheSavedUsd >= 0.01 ? (
            <div className="analytics-page__hero-detail">
              {t("tokenStats.overview.cacheSaved", { value: formatOverviewUsd(overview.cacheSavedUsd, locale) })}
            </div>
          ) : null}
        </div>
        <div className="analytics-page__hero-card">
          <div className="analytics-page__hero-label">{t("tokenStats.overview.activeModels")}</div>
          <div className="analytics-page__hero-value">{new Intl.NumberFormat(locale).format(overview.modelCount)}</div>
          <div className="analytics-page__hero-detail">
            {t("tokenStats.overview.activeAgents", { count: overview.agentCount })}
          </div>
        </div>
      </div>
    </section>
  );
}

function AnalyticsLeaders({ overview }: { overview: AnalyticsOverview }) {
  const { locale, t } = useI18n();
  const topAgent = overview.agents[0];
  const topModel = overview.models[0];
  return (
    <div className="analytics-overview__leaders">
      <article className="analytics-page__hero-card analytics-page__hero-card--leader">
        <div className="analytics-page__hero-label">{t("tokenStats.topAgent")}</div>
        <div className="analytics-page__hero-value">{topAgent ? topAgent.label : "—"}</div>
        <div className="analytics-page__hero-detail">
          {topAgent
            ? `${t("tokenStats.tokensValue", { value: formatCompactCount(topAgent.tokens, locale) })} · ${t("tokenStats.overview.share", { value: formatSharePercent(topAgent.share, locale) })}`
            : null}
        </div>
        <OverviewShareList rows={overview.agents} locale={locale} />
      </article>
      <article className="analytics-page__hero-card analytics-page__hero-card--leader">
        <div className="analytics-page__hero-label">{t("tokenStats.topModel")}</div>
        <div className="analytics-page__hero-value">{topModel ? topModel.label : "—"}</div>
        <div className="analytics-page__hero-detail">
          {topModel
            ? `${topModel.detail} · ${t("tokenStats.overview.share", { value: formatSharePercent(topModel.share, locale) })}`
            : null}
        </div>
        <OverviewShareList rows={overview.models} locale={locale} />
      </article>
    </div>
  );
}

export function buildAnalyticsCoverageSummary(
  data: TokenStatsResult | null,
  trendData: TokenTrendResult | null,
  t: (key: string, params?: Record<string, string | number | boolean | undefined>) => string,
): string | null {
  if (!data) return null;

  const requestCount =
    data.daily.reduce((sum, row) => sum + row.requestCount, 0) ||
    data.byModel.reduce((sum, row) => sum + row.requestCount, 0);
  const trendPointCount = trendData?.sourcePointCount ?? trendData?.points.length ?? 0;
  const backfillCount =
    (data.importStatus?.claudeRowsImported ?? 0) +
    (data.importStatus?.codexRowsImported ?? 0) +
    (data.importStatus?.antigravityRowsImported ?? 0);
  const backfillLabel = data.importStatus?.completedAt
    ? t("tokenStats.coverage.backfilled", { count: backfillCount })
    : t("tokenStats.coverage.backfillPending");
  const costLabel = (data.pricing?.length ?? 0) > 0
    ? t("tokenStats.coverage.costEstimated")
    : t("tokenStats.coverage.costUnavailable");

  return t("tokenStats.coverage.summary", {
    requests: requestCount,
    points: trendPointCount,
    backfill: backfillLabel,
    cost: costLabel,
  });
}

export function buildAnalyticsBreakdownRows(
  breakdownMode: BreakdownMode,
  data: TokenStatsResult | null,
): AnalyticsBreakdownRow[] {
  const pricing = data?.pricing ?? [];

  if (breakdownMode === "project") {
    return sortProjectRows(data?.byProject ?? []).map((project) => ({
      key: project.projectPath,
      name: project.projectName,
      fullName: isUnknownProjectPath(project.projectPath) ? undefined : project.projectPath,
      agent: "",
      requestCount: project.requestCount,
      inputTokens: project.inputTokens,
      outputTokens: project.outputTokens,
      cacheReadTokens: project.cacheReadTokens,
      cacheCreationTokens: project.cacheCreationTokens,
      totalTokens: project.totalTokens,
      cost: project.estimatedCost ?? 0,
      unpricedTokens: project.unpricedTokens,
    }));
  }

  if (breakdownMode === "model") {
    return (data?.byModel ?? []).slice(0, 12).map((m) => {
      const fallbackCost = estimateTokenCost({ ...m, model: m.model }, pricing, { allowModelFallback: false });
      const resolvedCost = m.estimatedCost ?? fallbackCost;
      return {
        key: `${m.agent}-${m.model}`,
        name: m.model,
        agent: m.agent,
        requestCount: m.requestCount,
        inputTokens: m.inputTokens,
        outputTokens: m.outputTokens,
        cacheReadTokens: m.cacheReadTokens,
        cacheCreationTokens: m.cacheCreationTokens,
        totalTokens: m.totalTokens,
        cost: resolvedCost ?? 0,
        unpriced: resolvedCost === undefined,
        unpricedTokens: m.unpricedTokens,
      };
    });
  }

  return (data?.byAgent ?? []).map((agent) => ({
    key: agent.agent,
    name: agent.agent,
    agent: "",
    requestCount: agent.requestCount,
    inputTokens: agent.inputTokens,
    outputTokens: agent.outputTokens,
    cacheReadTokens: agent.cacheReadTokens,
    cacheCreationTokens: agent.cacheCreationTokens,
    totalTokens: agent.totalTokens,
    cost: agent.estimatedCost ?? 0,
    unpricedTokens: agent.unpricedTokens,
  }));
}

function addUsageRank(
  ranks: Map<string, UsageRank>,
  key: string,
  requestCount: number,
  totalTokens: number,
): void {
  if (!key) return;
  const current = ranks.get(key);
  if (current) {
    current.requestCount += requestCount;
    current.totalTokens += totalTokens;
    return;
  }
  ranks.set(key, { key, requestCount, totalTokens });
}

function sortedUsageKeys(ranks: Map<string, UsageRank>): string[] {
  return Array.from(ranks.values())
    .sort((a, b) =>
      b.requestCount - a.requestCount ||
      b.totalTokens - a.totalTokens ||
      a.key.localeCompare(b.key),
    )
    .map((rank) => rank.key);
}

export function buildAvailableAgents(
  data: TokenStatsResult | null,
  trendPoints: TokenTrendPoint[],
): string[] {
  const ranks = new Map<string, UsageRank>();
  for (const entry of data?.byAgent ?? []) {
    addUsageRank(ranks, entry.agent, entry.requestCount, entry.totalTokens);
  }

  const fallbackRanks = new Map<string, UsageRank>();
  for (const point of trendPoints) {
    addUsageRank(fallbackRanks, point.agent, point.requestCount, point.totalTokens);
  }
  for (const [agent, rank] of fallbackRanks) {
    if (!ranks.has(agent)) ranks.set(agent, rank);
  }

  return sortedUsageKeys(ranks);
}

export function buildAvailableModels(
  data: TokenStatsResult | null,
  trendPoints: TokenTrendPoint[],
  agent?: string,
): string[] {
  const ranks = new Map<string, UsageRank>();
  for (const entry of data?.byModel ?? []) {
    if ((agent && entry.agent !== agent) || entry.model.trim().toLowerCase() === "unknown") {
      continue;
    }
    addUsageRank(ranks, entry.model, entry.requestCount, entry.totalTokens);
  }

  const fallbackRanks = new Map<string, UsageRank>();
  for (const point of trendPoints) {
    if ((agent && point.agent !== agent) || point.model.trim().toLowerCase() === "unknown") {
      continue;
    }
    addUsageRank(fallbackRanks, point.model, point.requestCount, point.totalTokens);
  }
  for (const [model, rank] of fallbackRanks) {
    if (!ranks.has(model)) ranks.set(model, rank);
  }

  return sortedUsageKeys(ranks);
}

export function buildAvailableProjects(
  data: TokenStatsResult | null,
  trendPoints: TokenTrendPoint[],
): ProjectFilterOption[] {
  if ((data?.byProject?.length ?? 0) > 0) {
    return sortProjectRows(data?.byProject ?? []).map((project) => ({
      projectPath: project.projectPath,
      projectName: project.projectName,
    }));
  }

  const ranks = new Map<string, ProjectFilterOption & UsageRank>();
  for (const point of trendPoints) {
    const projectPath = point.projectPath?.trim() || UNKNOWN_PROJECT_PATH;
    const projectName = isUnknownProjectPath(projectPath)
      ? UNKNOWN_PROJECT_NAME
      : point.projectName?.trim() || projectPath;
    const current = ranks.get(projectPath);
    if (current) {
      current.requestCount += point.requestCount;
      current.totalTokens += point.totalTokens;
      continue;
    }
    ranks.set(projectPath, {
      key: projectPath,
      projectPath,
      projectName,
      requestCount: point.requestCount,
      totalTokens: point.totalTokens,
    });
  }

  return sortProjectRows(Array.from(ranks.values())).map((project) => ({
    projectPath: project.projectPath,
    projectName: project.projectName,
  }));
}

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function weekAgoStr(): string {
  const d = new Date();
  d.setDate(d.getDate() - 7);
  return d.toISOString().slice(0, 10);
}

export type AnalyticsDrilldownRequest = {
  range?: RangePreset;
  customStart?: string;
  customEnd?: string;
  agent?: string;
  projectPath?: string;
  model?: string;
  view?: "overview" | "sessions";
  sequence: number;
};

type AnalyticsPageProps = {
  quotaStrip?: ReactNode;
  onOpenQuotas?: () => void;
  onOpenIntegrations?: () => void;
  drilldownRequest?: AnalyticsDrilldownRequest;
};

export function AnalyticsPage({
  quotaStrip,
  onOpenQuotas,
  onOpenIntegrations,
  drilldownRequest,
}: AnalyticsPageProps = {}) {
  const i18n = useI18n();
  const initialPreferencesRef = useRef<ReturnType<typeof readAnalyticsPagePreferences> | null>(null);
  if (initialPreferencesRef.current === null) {
    initialPreferencesRef.current = readAnalyticsPagePreferences();
  }
  const initialPreferences = initialPreferencesRef.current;
  const fetchRequestIdRef = useRef(0);
  const lastDrilldownSequence = useRef(0);
  const [view, setView] = useState<"overview" | "sessions">("overview");
  const [rankingAsOf, setRankingAsOf] = useState(Date.now);
  const [rankOrder, setRankOrder] = useState<SessionRankOrder>("tokens");
  const [rankLoading, setRankLoading] = useState(false);
  const [range, setRange] = useState<RangePreset>(initialPreferences.range);
  const [customStart, setCustomStart] = useState(initialPreferences.customStart || weekAgoStr());
  const [customEnd, setCustomEnd] = useState(initialPreferences.customEnd || todayStr());
  const [breakdownMode, setBreakdownMode] = useState<BreakdownMode>(initialPreferences.breakdownMode);
  const [data, setData] = useState<TokenStatsResult | null>(null);
  const [catalogData, setCatalogData] = useState<TokenStatsResult | null>(null);
  const catalogRangeKeyRef = useRef<string>("");
  const [trendData, setTrendData] = useState<TokenTrendResult | null>(null);
  const [granularity, setGranularity] = useState<TokenTrendGranularity>(initialPreferences.granularity);
  const [metric, setMetric] = useState(initialPreferences.metric);
  const [trendGroupMode, setTrendGroupMode] = useState<TrendGroupMode>(initialPreferences.trendGroupMode);
  const [projectFilter, setProjectFilter] = useState<string | undefined>(initialPreferences.projectFilter);
  const [agentFilter, setAgentFilter] = useState<string | undefined>(initialPreferences.agentFilter);
  const [modelFilter, setModelFilter] = useState<string | undefined>(initialPreferences.modelFilter);

  useEffect(() => {
    if (!drilldownRequest || drilldownRequest.sequence === lastDrilldownSequence.current) return;
    lastDrilldownSequence.current = drilldownRequest.sequence;
    if (drilldownRequest.view) setView(drilldownRequest.view);
    if (drilldownRequest.range) {
      setRange(drilldownRequest.range);
      if (drilldownRequest.customStart) setCustomStart(drilldownRequest.customStart);
      if (drilldownRequest.customEnd) setCustomEnd(drilldownRequest.customEnd);
      const resolved = resolveRange(
        drilldownRequest.range,
        drilldownRequest.customStart ?? customStart,
        drilldownRequest.customEnd ?? customEnd,
      );
      setGranularity(defaultGranularity(drilldownRequest.range, resolved.start, resolved.end));
    }
    setAgentFilter(drilldownRequest.agent);
    setProjectFilter(drilldownRequest.projectPath);
    setModelFilter(drilldownRequest.model);
  }, [drilldownRequest, customStart, customEnd]);
  const [loading, setLoading] = useState(false);
  const [readError, setReadError] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<number | null>(null);

  useEffect(() => {
    writeAnalyticsPagePreferences({
      range,
      customStart,
      customEnd,
      breakdownMode,
      granularity,
      metric,
      trendGroupMode,
      projectFilter,
      agentFilter,
      modelFilter,
      pricingVendorFilters: initialPreferences.pricingVendorFilters,
      pricingSortField: initialPreferences.pricingSortField,
      pricingSortDirection: initialPreferences.pricingSortDirection,
    });
  }, [
    range,
    customStart,
    customEnd,
    breakdownMode,
    granularity,
    metric,
    trendGroupMode,
    projectFilter,
    agentFilter,
    modelFilter,
    initialPreferences.pricingVendorFilters,
    initialPreferences.pricingSortField,
    initialPreferences.pricingSortDirection,
  ]);

  const fetchData = useCallback(async (preset: RangePreset) => {
    const requestId = fetchRequestIdRef.current + 1;
    fetchRequestIdRef.current = requestId;
    setLoading(true);
    setReadError(false);
    try {
      const resolved = resolveRange(preset, customStart, customEnd);
      const hasFilters = Boolean(projectFilter || agentFilter || modelFilter);
      const rangeKey = `${preset}:${customStart}:${customEnd}`;
      const needsCatalog = hasFilters && catalogRangeKeyRef.current !== rangeKey;
      const [result, unfilteredCatalog] = await Promise.all([
        loadAnalyticsPageData({
          start: resolved.start,
          end: resolved.end,
          granularity,
          filters: {
            projectPath: projectFilter,
            agent: agentFilter,
            model: modelFilter,
          },
          getTokenStats: window.codepal.getTokenStats,
          getTokenTrend: window.codepal.getTokenTrend,
        }),
        needsCatalog ? window.codepal.getTokenStats(resolved.start, resolved.end) : Promise.resolve(null),
      ]);
      if (fetchRequestIdRef.current === requestId) {
        setData(result.stats);
        if (!hasFilters) {
          catalogRangeKeyRef.current = rangeKey;
          setCatalogData(result.stats);
        } else if (unfilteredCatalog) {
          catalogRangeKeyRef.current = rangeKey;
          setCatalogData(unfilteredCatalog);
        }
        setTrendData(result.trend);
        setLastRefreshedAt(Date.now());
      }
    } catch {
      if (fetchRequestIdRef.current === requestId) {
        setData(null);
        setTrendData(null);
        setReadError(true);
      }
    } finally {
      if (fetchRequestIdRef.current === requestId) {
        setLoading(false);
      }
    }
  }, [customStart, customEnd, granularity, projectFilter, agentFilter, modelFilter]);

  useEffect(() => {
    if (view === "overview") void fetchData(range);
  }, [range, fetchData, view]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      if (view === "sessions") setRankingAsOf(Date.now());
      else void fetchData(range);
    }, ANALYTICS_AUTO_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [range, fetchData, view]);

  const handleOpenReport = useCallback(async () => {
    const { start, end } = resolveRange(range, customStart, customEnd);
    const opts = {
      trendGranularity: granularity,
      metric,
      projectPath: projectFilter,
      agent: agentFilter,
      model: modelFilter,
      locale: i18n.locale,
    };
    const filePath = await window.codepal.generateHtmlReport(start, end, opts);
    await window.codepal.openExternalTarget(filePath);
  }, [range, customStart, customEnd, granularity, metric, projectFilter, agentFilter, modelFilter, i18n.locale]);

  const rankRange = resolveRange(range, customStart, customEnd, rankingAsOf);
  const refreshing = view === "overview" ? loading : rankLoading;
  function refreshView() {
    if (view === "sessions") setRankingAsOf(Date.now());
    else void fetchData(range);
  }
  const pricing = data?.pricing ?? [];

  const totalInput = (data?.daily ?? []).reduce((s, d) => s + d.inputTokens, 0);
  const totalOutput = (data?.daily ?? []).reduce((s, d) => s + d.outputTokens, 0);
  const totalCacheRead = (data?.daily ?? []).reduce((s, d) => s + d.cacheReadTokens, 0);
  const totalCacheCreation = (data?.daily ?? []).reduce((s, d) => s + d.cacheCreationTokens, 0);
  const totalTokens = totalInput + totalOutput + totalCacheRead + totalCacheCreation;
  const totalRequests = (data?.daily ?? []).reduce((s, d) => s + d.requestCount, 0);
  const totalCost = (data?.byModel ?? []).reduce(
    (sum, modelStats) => sum + (modelStats.estimatedCost ?? estimateCost(modelStats, pricing, modelStats.model)),
    0,
  );

  const filterSourceData = catalogData ?? data;
  const availableAgents = useMemo(
    () => buildAvailableAgents(filterSourceData, trendData?.points ?? []),
    [filterSourceData, trendData?.points],
  );

  const availableProjects = useMemo(
    () => buildAvailableProjects(filterSourceData, trendData?.points ?? []),
    [filterSourceData, trendData?.points],
  );

  const availableModels = useMemo(
    () => buildAvailableModels(filterSourceData, trendData?.points ?? [], agentFilter),
    [filterSourceData, trendData?.points, agentFilter],
  );

  const currentRange = useMemo(() => {
    return resolveAnalyticsCurrentRange(range, customStart, customEnd, lastRefreshedAt ?? undefined);
  }, [range, customStart, customEnd, lastRefreshedAt]);

  const rangeButtons: Array<{ key: RangePreset; label: string }> = [
    { key: "today", label: i18n.t("tokenStats.range.today") },
    { key: "7d", label: i18n.t("tokenStats.range.7d") },
    { key: "30d", label: i18n.t("tokenStats.range.30d") },
    { key: "custom", label: i18n.t("tokenStats.range.custom") },
  ];

  const overview = buildAnalyticsOverview({
    data,
    totals: {
      input: totalInput,
      output: totalOutput,
      cacheRead: totalCacheRead,
      cacheWrite: totalCacheCreation,
      requests: totalRequests,
      cost: totalCost,
    },
    rangeDays: Math.max(1, Math.ceil((currentRange.endMs - currentRange.startMs) / DAY_MS)),
  });

  const breakdownRows = buildAnalyticsBreakdownRows(breakdownMode, data);
  const coverageSummary = buildAnalyticsCoverageSummary(data, trendData, i18n.t);
  const pricingNotice = formatPricingChangeNotice(
    trendData?.pricingChangeEvents ?? data?.pricingChangeEvents ?? [],
    i18n.t,
  );
  const refreshStatus = lastRefreshedAt
    ? i18n.t("tokenStats.lastRefreshed", {
        time: new Intl.DateTimeFormat(i18n.locale, {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }).format(lastRefreshedAt),
      })
    : i18n.t("tokenStats.autoRefresh");

  return (
    <div className="analytics-page">
      <div className="analytics-page__header">
        <div className="analytics-page__view-heading">
          <h2 className="analytics-page__title">{i18n.t("nav.analytics")}</h2>
          <div className="insight-switch" role="group" aria-label={i18n.t("insight.view")}>
            {(["overview", "sessions"] as const).map((key) => <button type="button" key={key} aria-pressed={view === key}
              onClick={() => { setView(key); if (key === "sessions") setRankingAsOf(Date.now()); }}>
              {i18n.t(key === "overview" ? "insight.overview" : "insight.ranking")}
            </button>)}
          </div>
        </div>
        {onOpenQuotas ? <button type="button" className="analytics-page__range-btn" onClick={onOpenQuotas}>
          {i18n.locale.startsWith("zh") ? "查看订阅额度" : "View quotas"}
        </button> : null}
      </div>

      {quotaStrip}

      <div className="analytics-page__toolbar">
        <div className="analytics-page__range-group">
          {rangeButtons.map((btn) => (
            <button
              key={btn.key}
              aria-pressed={range === btn.key}
              onClick={() => {
                setRange(btn.key);
                const resolved = resolveRange(btn.key, customStart, customEnd);
                setGranularity(defaultGranularity(btn.key, resolved.start, resolved.end));
              }}
              className={`analytics-page__range-btn ${range === btn.key ? "analytics-page__range-btn--active" : ""}`}
            >
              {btn.label}
            </button>
          ))}
          {range === "custom" ? (
            <div className="analytics-page__date-range">
              <input
                type="date"
                aria-label={i18n.t("tokenStats.dateStart")} max={customEnd || undefined}
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="analytics-page__date-input"
              />
              <span className="analytics-page__date-sep">~</span>
              <input
                type="date"
                aria-label={i18n.t("tokenStats.dateEnd")} min={customStart || undefined}
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="analytics-page__date-input"
              />
              <button
                aria-label={i18n.t("integration.refresh")} title={i18n.t("integration.refresh")}
                onClick={refreshView}
                disabled={refreshing}
                className="analytics-page__refresh-btn"
              >
                {refreshing ? "…" : "↻"}
              </button>
            </div>
          ) : (
            <button
              aria-label={i18n.t("integration.refresh")} title={i18n.t("integration.refresh")}
              onClick={refreshView}
              disabled={refreshing}
              className="analytics-page__refresh-btn"
            >
              {refreshing ? "…" : "↻"}
            </button>
          )}
        </div>
        {view === "overview" && <button
          onClick={() => void handleOpenReport()}
          className="analytics-page__report-btn"
        >
          {i18n.t("tokenStats.openReport")}
        </button>}
      </div>
      {view === "sessions" ? (
        <>
          <div className="analytics-page__filters">
            {(availableProjects.length > 1 || projectFilter) && <select aria-label={i18n.t("tokenStats.project")} value={projectFilter ?? ""}
              onChange={(event) => setProjectFilter(event.target.value || undefined)}>
              <option value="">{i18n.t("tokenStats.filterAllProjects")}</option>
              {projectFilter && !availableProjects.some((project) => project.projectPath === projectFilter) && <option value={projectFilter}>{isUnknownProjectPath(projectFilter) ? i18n.t("tokenStats.unknownProject") : projectFilter}</option>}
              {availableProjects.map((project) => <option key={project.projectPath} value={project.projectPath}>
                {isUnknownProjectPath(project.projectPath) ? i18n.t("tokenStats.unknownProject") : project.projectName}
              </option>)}
            </select>}
            {(availableAgents.length > 1 || agentFilter) && <select aria-label={i18n.t("tokenStats.agent")} value={agentFilter ?? ""}
              onChange={(event) => { setAgentFilter(event.target.value || undefined); setModelFilter(undefined); }}>
              <option value="">{i18n.t("tokenStats.filterAllAgents")}</option>
              {agentFilter && !availableAgents.includes(agentFilter) && <option value={agentFilter}>{agentLabel(agentFilter)}</option>}
              {availableAgents.map((agent) => <option key={agent} value={agent}>{agentLabel(agent)}</option>)}
            </select>}
            {(availableModels.length > 1 || modelFilter) && <select aria-label={i18n.t("tokenStats.model")} value={modelFilter ?? ""}
              onChange={(event) => setModelFilter(event.target.value || undefined)}>
              <option value="">{i18n.t("tokenStats.filterAllModels")}</option>
              {modelFilter && !availableModels.includes(modelFilter) && <option value={modelFilter}>{modelFilter}</option>}
              {availableModels.map((model) => <option key={model} value={model}>{model}</option>)}
            </select>}
            {(projectFilter || agentFilter || modelFilter) && (
              <button type="button" className="analytics-page__clear" onClick={() => {
                setProjectFilter(undefined);
                setAgentFilter(undefined);
                setModelFilter(undefined);
              }}>{i18n.t("dashboard.clearFilters")}</button>
            )}
          </div>
          <SessionUsageRanking
            key={range === "custom" ? `custom:${customStart}:${customEnd}` : range}
            start={rankRange.start}
            end={rankRange.end}
            refreshKey={rankingAsOf}
            order={rankOrder}
            filters={{ projectPath: projectFilter, agent: agentFilter, model: modelFilter }}
            onOrderChange={setRankOrder}
            onBusyChange={setRankLoading}
          />
        </>
      ) : <>
      <div className="analytics-page__filters">
        {(availableProjects.length > 1 || projectFilter) && <select aria-label={i18n.t("tokenStats.project")} value={projectFilter ?? ""}
          onChange={(event) => setProjectFilter(event.target.value || undefined)}>
          <option value="">{i18n.t("tokenStats.filterAllProjects")}</option>
          {projectFilter && !availableProjects.some((project) => project.projectPath === projectFilter) && <option value={projectFilter}>{isUnknownProjectPath(projectFilter) ? i18n.t("tokenStats.unknownProject") : projectFilter}</option>}
          {availableProjects.map((project) => <option key={project.projectPath} value={project.projectPath}>
            {isUnknownProjectPath(project.projectPath) ? i18n.t("tokenStats.unknownProject") : project.projectName}
          </option>)}
        </select>}
        {(availableAgents.length > 1 || agentFilter) && <select aria-label={i18n.t("tokenStats.agent")} value={agentFilter ?? ""}
          onChange={(event) => { setAgentFilter(event.target.value || undefined); setModelFilter(undefined); }}>
          <option value="">{i18n.t("tokenStats.filterAllAgents")}</option>
          {agentFilter && !availableAgents.includes(agentFilter) && <option value={agentFilter}>{agentLabel(agentFilter)}</option>}
          {availableAgents.map((agent) => <option key={agent} value={agent}>{agentLabel(agent)}</option>)}
        </select>}
        {(availableModels.length > 1 || modelFilter) && <select aria-label={i18n.t("tokenStats.model")} value={modelFilter ?? ""}
          onChange={(event) => setModelFilter(event.target.value || undefined)}>
          <option value="">{i18n.t("tokenStats.filterAllModels")}</option>
          {modelFilter && !availableModels.includes(modelFilter) && <option value={modelFilter}>{modelFilter}</option>}
          {availableModels.map((model) => <option key={model} value={model}>{model}</option>)}
        </select>}
        {(projectFilter || agentFilter || modelFilter) && (
          <button type="button" className="analytics-page__clear" onClick={() => {
            setProjectFilter(undefined);
            setAgentFilter(undefined);
            setModelFilter(undefined);
          }}>{i18n.t("dashboard.clearFilters")}</button>
        )}
      </div>
      {readError && <p role="status">{i18n.t("tokenStats.readError")}</p>}
      <AnalyticsOverviewHero overview={overview} />

      <div className="analytics-page__section analytics-page__trend-section">
        <div className="analytics-page__section-header">
          <div className="analytics-page__section-title">{i18n.t("tokenStats.trendTitle")}</div>
          <div className="analytics-page__trend-controls">
            <div className="analytics-page__segmented" aria-label="Trend metric">
              {TREND_METRICS.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={metric === value}
                  className={`analytics-page__segment ${metric === value ? "analytics-page__segment--active" : ""}`}
                  onClick={() => setMetric(value)}
                >
                  {i18n.t(`tokenStats.metric.${value}`)}
                </button>
              ))}
            </div>
            <div className="analytics-page__segmented" aria-label={i18n.t("tokenStats.trendGroup.label")}>
              {TREND_GROUP_MODES.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={trendGroupMode === value}
                  className={`analytics-page__segment ${trendGroupMode === value ? "analytics-page__segment--active" : ""}`}
                  onClick={() => setTrendGroupMode(value)}
                >
                  {i18n.t(`tokenStats.trendGroup.${value}`)}
                </button>
              ))}
            </div>
          </div>
          <div className="analytics-page__segmented" aria-label="Trend granularity">
            {(["minute", "hour", "day"] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={granularity === value}
                className={`analytics-page__segment ${granularity === value ? "analytics-page__segment--active" : ""}`}
                onClick={() => setGranularity(value)}
              >
                {i18n.t(`tokenStats.granularity.${value}`)}
              </button>
            ))}
          </div>
        </div>
        <AnalyticsLineChart
          points={trendData?.points ?? []}
          metric={metric}
          groupMode={trendGroupMode}
          granularity={granularity}
          domainStart={currentRange.startMs}
          domainEnd={currentRange.endMs}
          pricing={data?.pricing ?? []}
          yFormat={(value, trendMetric) => formatMetricValue(value, trendMetric, i18n.locale)}
        />
        {metric === "cost" && pricingNotice ? (
          <div className="analytics-page__pricing-notice" title={pricingNotice}>
            {pricingNotice}
          </div>
        ) : null}
        {coverageSummary ? (
          <div className="analytics-page__source-coverage" aria-label={i18n.t("tokenStats.coverage.label")}>
            <span>{coverageSummary} · {refreshStatus}</span>
            {onOpenIntegrations ? (
              <button
                type="button"
                className="analytics-page__coverage-link"
                onClick={onOpenIntegrations}
              >
                {i18n.t("tokenStats.coverage.auditLink")} →
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {breakdownRows.length > 0 ? (
        <div className="analytics-page__section">
          <div className="analytics-page__section-header">
            <div className="analytics-page__section-title">{i18n.t("tokenStats.breakdown")}</div>
            <div className="analytics-page__segmented" aria-label={i18n.t("tokenStats.breakdown")}>
              {BREAKDOWN_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={breakdownMode === mode}
                  className={`analytics-page__segment ${breakdownMode === mode ? "analytics-page__segment--active" : ""}`}
                  onClick={() => setBreakdownMode(mode)}
                >
                  {i18n.t(`tokenStats.by.${mode}`)}
                </button>
              ))}
            </div>
          </div>
          <table className="analytics-page__table">
            <thead>
              <tr>
                <th className="analytics-page__table-model">
                  {breakdownMode === "project"
                    ? i18n.t("tokenStats.project")
                    : breakdownMode === "model"
                      ? i18n.t("tokenStats.model")
                      : i18n.t("tokenStats.agent")}
                </th>
                <th className="analytics-page__table-num">{i18n.t("tokenStats.requests")}</th>
                <th className="analytics-page__table-num">{i18n.t("tokenStats.totalTokens")}</th>
                <th className="analytics-page__table-num">{i18n.t("tokenStats.input")}</th>
                <th className="analytics-page__table-num">{i18n.t("tokenStats.output")}</th>
                <th className="analytics-page__table-num">{i18n.t("tokenStats.cacheHit")}</th>
                <th className="analytics-page__table-num">{i18n.t("tokenStats.estimatedCost")}</th>
              </tr>
            </thead>
            <tbody>
              {breakdownRows.map((row) => {
                const inputLikeTotal = row.inputTokens + row.cacheReadTokens + row.cacheCreationTokens;
                const cacheRate = inputLikeTotal > 0 ? row.cacheReadTokens / inputLikeTotal : 0;
                const rateTooltip =
                  breakdownMode === "model"
                    ? formatModelPricingTooltip(row.name, row.agent, pricing, i18n.locale)
                    : undefined;
                return (
                <tr key={row.key}>
                  <td className="analytics-page__table-model" title={rateTooltip ?? row.fullName}>
                    {row.agent ? <span className="analytics-page__table-agent">{row.agent}</span> : null}
                    {row.key === UNKNOWN_PROJECT_PATH ? i18n.t("tokenStats.unknownProject") : row.name}
                  </td>
                  <td className="analytics-page__table-num">{row.requestCount}</td>
                  <td className="analytics-page__table-num">{formatUsageTokens(row.totalTokens, i18n.locale)}</td>
                  <td className="analytics-page__table-num">{formatUsageTokens(row.inputTokens, i18n.locale)}</td>
                  <td className="analytics-page__table-num">{formatUsageTokens(row.outputTokens, i18n.locale)}</td>
                  <td className="analytics-page__table-num">{cacheRate > 0 ? `${Math.round(cacheRate * 100)}%` : "—"}</td>
                  <td className="analytics-page__table-num" title={rateTooltip}>
                    {row.unpriced ? (
                      <span className="analytics-page__unpriced">{i18n.t("tokenStats.unpriced")}</span>
                    ) : (
                      formatUsageCost(row.cost, { currency: "USD", locale: i18n.locale })
                    )}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      <AnalyticsLeaders overview={overview} />

      {totalTokens === 0 && !loading && !readError ? (
        <div className="analytics-page__empty">{i18n.t("tokenStats.empty")}</div>
      ) : null}
      </>}
    </div>
  );
}
