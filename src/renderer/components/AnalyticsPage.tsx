import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AnalyticsMetric, TokenTrendGranularity, TokenTrendPoint, TokenTrendResult } from "../../shared/analyticsTypes";
import type { ModelPricing, TokenStatsResult } from "../../shared/usageTypes";
import { UNKNOWN_PROJECT_NAME, UNKNOWN_PROJECT_PATH, isUnknownProjectPath, sortProjectRows } from "../../shared/projectAttribution";
import { useI18n } from "../i18n";
import { readAnalyticsPagePreferences, writeAnalyticsPagePreferences } from "../projectViewPreferences";
import { estimateTokenCost, formatMetricValue, formatUsageCost, formatUsageTokens } from "../usageFormat";
import type { ReactNode } from "react";
import { SessionUsageRanking } from "./SessionUsageRanking";
import type { SessionRankOrder } from "../../shared/sessionAnalysisTypes";
import { AnalyticsLineChart } from "./AnalyticsLineChart";
import type { TrendGroupMode } from "./AnalyticsLineChart";
import { ModelPricingTrendChart } from "./ModelPricingTrendChart";
import { formatPricingChangeNotice } from "../pricingNotice";
import type { ResolvedLocale } from "../../shared/i18nTypes";

type RangePreset = "today" | "7d" | "30d" | "custom";
type BreakdownMode = "project" | "model" | "agent";

export const TREND_METRICS = ["tokens", "cost"] as const satisfies readonly AnalyticsMetric[];
export const TREND_GROUP_MODES = ["project", "agent", "model", "tokenType"] as const satisfies readonly TrendGroupMode[];
export const BREAKDOWN_MODES = ["project", "model", "agent"] as const satisfies readonly BreakdownMode[];
export const ANALYTICS_AUTO_REFRESH_INTERVAL_MS = 30_000;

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
  getTokenStats: (start: number, end: number) => Promise<TokenStatsResult>;
  getTokenTrend: (
    start: number,
    end: number,
    granularity: TokenTrendGranularity,
    filters?: AnalyticsDataFilters,
  ) => Promise<TokenTrendResult>;
}): Promise<{ stats: TokenStatsResult; trend: TokenTrendResult }> {
  const [stats, trend] = await Promise.all([
    input.getTokenStats(input.start, input.end),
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

function estimateCost(
  stats: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number },
  pricing: ModelPricing[],
  model?: string,
): number {
  return estimateTokenCost({ ...stats, model }, pricing, { allowModelFallback: false }) ?? 0;
}

export function formatAnalyticsHeroCost(value: number, locale: ResolvedLocale): string {
  if (value > 0 && value < 1) {
    return "<$1";
  }
  const rounded = Math.round(value);
  const amount = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(rounded);
  return `$${amount}`;
}

export function formatAnalyticsHeroTokens(value: number, locale: ResolvedLocale): string {
  const absValue = Math.abs(value);
  const formatter = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  if (absValue >= 1_000_000) {
    return `${formatter.format(Math.round(value / 1_000_000))}M`;
  }
  if (absValue >= 1_000) {
    return `${formatter.format(Math.round(value / 1_000))}K`;
  }
  return formatter.format(Math.round(value));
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
    (data.importStatus?.claudeRowsImported ?? 0) + (data.importStatus?.codexRowsImported ?? 0);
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
    }));
  }

  if (breakdownMode === "model") {
    return (data?.byModel ?? []).slice(0, 8).map((m) => ({
      key: `${m.agent}-${m.model}`,
      name: m.model,
      agent: m.agent,
      requestCount: m.requestCount,
      inputTokens: m.inputTokens,
      outputTokens: m.outputTokens,
      cacheReadTokens: m.cacheReadTokens,
      cacheCreationTokens: m.cacheCreationTokens,
      totalTokens: m.totalTokens,
      cost: m.estimatedCost ?? estimateCost(m, pricing, m.model),
    }));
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

type AnalyticsPageProps = {
  quotaStrip?: ReactNode;
  onOpenQuotas?: () => void;
};

export function AnalyticsPage({
  quotaStrip,
  onOpenQuotas,
}: AnalyticsPageProps = {}) {
  const i18n = useI18n();
  const initialPreferencesRef = useRef<ReturnType<typeof readAnalyticsPagePreferences> | null>(null);
  if (initialPreferencesRef.current === null) {
    initialPreferencesRef.current = readAnalyticsPagePreferences();
  }
  const initialPreferences = initialPreferencesRef.current;
  const fetchRequestIdRef = useRef(0);
  const [view, setView] = useState<"overview" | "sessions">("overview");
  const [rankingAsOf, setRankingAsOf] = useState(Date.now);
  const [rankOrder, setRankOrder] = useState<SessionRankOrder>("tokens");
  const [rankLoading, setRankLoading] = useState(false);
  const [range, setRange] = useState<RangePreset>(initialPreferences.range);
  const [customStart, setCustomStart] = useState(initialPreferences.customStart || weekAgoStr());
  const [customEnd, setCustomEnd] = useState(initialPreferences.customEnd || todayStr());
  const [breakdownMode, setBreakdownMode] = useState<BreakdownMode>(initialPreferences.breakdownMode);
  const [data, setData] = useState<TokenStatsResult | null>(null);
  const [trendData, setTrendData] = useState<TokenTrendResult | null>(null);
  const [granularity, setGranularity] = useState<TokenTrendGranularity>(initialPreferences.granularity);
  const [metric, setMetric] = useState(initialPreferences.metric);
  const [trendGroupMode, setTrendGroupMode] = useState<TrendGroupMode>(initialPreferences.trendGroupMode);
  const [projectFilter, setProjectFilter] = useState<string | undefined>(initialPreferences.projectFilter);
  const [agentFilter, setAgentFilter] = useState<string | undefined>(initialPreferences.agentFilter);
  const [modelFilter, setModelFilter] = useState<string | undefined>(initialPreferences.modelFilter);
  const [pricingVendorFilters, setPricingVendorFilters] = useState<string[]>(initialPreferences.pricingVendorFilters);
  const [pricingSortField, setPricingSortField] = useState<"model" | "input" | "output" | "cacheRead" | "cacheWrite">(
    initialPreferences.pricingSortField,
  );
  const [pricingSortDirection, setPricingSortDirection] = useState<"asc" | "desc">(
    initialPreferences.pricingSortDirection,
  );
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
      pricingVendorFilters,
      pricingSortField,
      pricingSortDirection,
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
    pricingVendorFilters,
    pricingSortField,
    pricingSortDirection,
  ]);

  const fetchData = useCallback(async (preset: RangePreset) => {
    const requestId = fetchRequestIdRef.current + 1;
    fetchRequestIdRef.current = requestId;
    setLoading(true);
    setReadError(false);
    try {
      const resolved = resolveRange(preset, customStart, customEnd);
      const result = await loadAnalyticsPageData({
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
      });
      if (fetchRequestIdRef.current === requestId) {
        setData(result.stats);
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
  const cacheHitRate = totalCacheRead + totalInput > 0
    ? totalCacheRead / (totalCacheRead + totalInput + totalCacheCreation)
    : 0;
  const totalCost = (data?.byModel ?? []).reduce(
    (sum, modelStats) => sum + (modelStats.estimatedCost ?? estimateCost(modelStats, pricing, modelStats.model)),
    0,
  );
  const topAgent = data?.byAgent?.[0];
  const topModel = data?.byModel?.[0];

  const availableAgents = useMemo(
    () => buildAvailableAgents(data, trendData?.points ?? []),
    [data, trendData?.points],
  );

  const availableProjects = useMemo(
    () => buildAvailableProjects(data, trendData?.points ?? []),
    [data, trendData?.points],
  );

  const availableModels = useMemo(
    () => buildAvailableModels(data, trendData?.points ?? [], agentFilter),
    [data, trendData?.points, agentFilter],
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

  const heroStats = [
    { label: i18n.t("tokenStats.totalTokens"), value: formatAnalyticsHeroTokens(totalTokens, i18n.locale) },
    { label: i18n.t("tokenStats.requests"), value: new Intl.NumberFormat(i18n.locale).format(totalRequests) },
    { label: i18n.t("tokenStats.cacheHit"), value: `${Math.round(cacheHitRate * 100)}%` },
    {
      label: i18n.t("tokenStats.estimatedCost"),
      value: formatAnalyticsHeroCost(totalCost, i18n.locale),
    },
    { label: i18n.t("tokenStats.input"), value: formatAnalyticsHeroTokens(totalInput, i18n.locale) },
    { label: i18n.t("tokenStats.output"), value: formatAnalyticsHeroTokens(totalOutput, i18n.locale) },
    {
      label: i18n.t("tokenStats.topAgent"),
      value: topAgent ? agentLabel(topAgent.agent) : "—",
      detail: topAgent
        ? i18n.t("tokenStats.tokensValue", { value: formatAnalyticsHeroTokens(topAgent.totalTokens, i18n.locale) })
        : undefined,
    },
    {
      label: i18n.t("tokenStats.topModel"),
      value: topModel ? `${topModel.model}` : "—",
      detail: topModel ? agentLabel(topModel.agent) : undefined,
    },
  ];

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
      {view === "sessions" ? <SessionUsageRanking key={range === "custom" ? `custom:${customStart}:${customEnd}` : range}
        start={rankRange.start} end={rankRange.end} refreshKey={rankingAsOf}
        order={rankOrder} onOrderChange={setRankOrder} onBusyChange={setRankLoading} /> : <>
      {readError && <p role="status">{i18n.t("tokenStats.readError")}</p>}
      <div className="analytics-page__hero-grid">
        {heroStats.map((stat) => (
          <div key={stat.label} className="analytics-page__hero-card">
            <div className="analytics-page__hero-label">{stat.label}</div>
            <div className="analytics-page__hero-value">{stat.value}</div>
            {stat.detail ? <div className="analytics-page__hero-detail">{stat.detail}</div> : null}
          </div>
        ))}
      </div>

      <div className="analytics-page__section analytics-page__trend-section">
        <div className="analytics-page__section-header">
          <div className="analytics-page__section-title">{i18n.t("tokenStats.dailyTrend")}</div>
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
            {coverageSummary} · {refreshStatus}
          </div>
        ) : null}
      </div>

      <div className="analytics-page__section">
        <ModelPricingTrendChart
          pricing={data?.pricing ?? []}
          pricingUpdatedAt={data?.pricingUpdatedAt}
          pricingHistory={data?.pricingHistory ?? []}
          pricingChangeEvents={data?.pricingChangeEvents ?? trendData?.pricingChangeEvents ?? []}
          rangeStartMs={currentRange.startMs}
          rangeEndMs={currentRange.endMs}
          selectedVendorIds={pricingVendorFilters}
          onSelectedVendorIdsChange={setPricingVendorFilters}
          sortField={pricingSortField}
          sortDirection={pricingSortDirection}
          onSortChange={(field, direction) => {
            setPricingSortField(field);
            setPricingSortDirection(direction);
          }}
        />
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
                return (
                <tr key={row.key}>
                  <td className="analytics-page__table-model" title={row.fullName}>
                    {row.agent ? <span className="analytics-page__table-agent">{row.agent}</span> : null}
                    {row.key === UNKNOWN_PROJECT_PATH ? i18n.t("tokenStats.unknownProject") : row.name}
                  </td>
                  <td className="analytics-page__table-num">{row.requestCount}</td>
                  <td className="analytics-page__table-num">{formatUsageTokens(row.totalTokens, i18n.locale)}</td>
                  <td className="analytics-page__table-num">{formatUsageTokens(row.inputTokens, i18n.locale)}</td>
                  <td className="analytics-page__table-num">{formatUsageTokens(row.outputTokens, i18n.locale)}</td>
                  <td className="analytics-page__table-num">{cacheRate > 0 ? `${Math.round(cacheRate * 100)}%` : "—"}</td>
                  <td className="analytics-page__table-num">{formatUsageCost(row.cost, { currency: "USD", locale: i18n.locale })}</td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {totalTokens === 0 && !loading && !readError ? (
        <div className="analytics-page__empty">{i18n.t("tokenStats.empty")}</div>
      ) : null}
      </>}
    </div>
  );
}
