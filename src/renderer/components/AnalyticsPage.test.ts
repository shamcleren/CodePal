import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AnalyticsPage,
  ANALYTICS_AUTO_REFRESH_INTERVAL_MS,
  BREAKDOWN_MODES,
  TREND_GROUP_MODES,
  TREND_METRICS,
  buildAnalyticsBreakdownRows,
  buildAnalyticsCoverageSummary,
  buildAnalyticsOverview,
  buildAvailableAgents,
  buildAvailableModels,
  buildAvailableProjects,
  formatAnalyticsHeroCost,
  formatAnalyticsHeroTokens,
  loadAnalyticsPageData,
  resolveAnalyticsCurrentRange,
} from "./AnalyticsPage";
import type { TokenStatsResult } from "../../shared/usageTypes";
import { createI18nValue } from "../i18n";

const baseStats: TokenStatsResult = {
  daily: [],
  byProject: [
    {
      projectPath: "/Users/demo/code/CodePal",
      projectName: "CodePal",
      requestCount: 3,
      inputTokens: 1_500_000,
      outputTokens: 750_000,
      cacheReadTokens: 250_000,
      cacheCreationTokens: 100_000,
      totalTokens: 2_600_000,
      firstSeenAt: 1,
      lastSeenAt: 4,
    },
  ],
  byModel: [
    {
      agent: "codex",
      model: "gpt-5.5",
      requestCount: 2,
      inputTokens: 1_000_000,
      outputTokens: 500_000,
      cacheReadTokens: 250_000,
      cacheCreationTokens: 100_000,
      totalTokens: 1_850_000,
      estimatedCost: 10.95,
      firstSeenAt: 1,
      lastSeenAt: 2,
    },
    {
      agent: "codex",
      model: "gpt-5.4",
      requestCount: 1,
      inputTokens: 500_000,
      outputTokens: 250_000,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      totalTokens: 750_000,
      estimatedCost: 3.5,
      firstSeenAt: 3,
      lastSeenAt: 4,
    },
  ],
  byAgent: [
    {
      agent: "codex",
      requestCount: 3,
      inputTokens: 1_500_000,
      outputTokens: 750_000,
      cacheReadTokens: 250_000,
      cacheCreationTokens: 100_000,
      totalTokens: 2_600_000,
      estimatedCost: 14.45,
      firstSeenAt: 1,
      lastSeenAt: 4,
    },
  ],
  topSessions: [],
  importStatus: {
    completedAt: null,
    claudeRowsImported: 0,
    codexRowsImported: 0,
    lastError: null,
  },
  pricing: [
    {
      modelId: "gpt-5.5",
      displayName: "GPT 5.5",
      inputPerMillion: "3",
      outputPerMillion: "15",
      cacheReadPerMillion: "0.3",
      cacheCreationPerMillion: "3.75",
    },
    {
      modelId: "gpt-5.4",
      displayName: "GPT 5.4",
      inputPerMillion: "2",
      outputPerMillion: "10",
      cacheReadPerMillion: "0.2",
      cacheCreationPerMillion: "2.5",
    },
  ],
};

describe("AnalyticsPage helpers", () => {
  it("puts project breakdown first for analytics tabs", () => {
    expect(BREAKDOWN_MODES).toEqual(["project", "model", "agent"]);
  });

  it("keeps the daily trend metric choices focused on tokens and cost", () => {
    expect(TREND_METRICS).toEqual(["tokens", "cost"]);
  });

  it("defaults trend grouping to projects while preserving operational split views", () => {
    expect(TREND_GROUP_MODES).toEqual(["project", "agent", "model", "tokenType"]);
  });

  it("keeps the daily trend controls visible when filtered trend data is empty", () => {
    const html = renderToStaticMarkup(createElement(AnalyticsPage));

    expect(html).toContain("Usage trend");
    expect(html).toContain("Trend granularity");
    expect(html).toContain("Trend metric");
    expect(html).toContain("Trend grouping");
    expect(html).toContain("No trend data");
  });

  it("shows the shared quota slot above the analysis controls when supplied", () => {
    const html = renderToStaticMarkup(createElement(AnalyticsPage, {
      quotaStrip: createElement("button", null, "Pinned quotas"),
    }));
    expect(html).toContain("Pinned quotas");
    expect(html.indexOf("Pinned quotas")).toBeLessThan(html.indexOf("analytics-page__toolbar"));
  });

  it("formats the analytics estimated cost card as a whole amount in the locale currency", () => {
    expect(formatAnalyticsHeroCost(56.49, "zh-CN")).toBe("¥407");
    expect(formatAnalyticsHeroCost(56.5, "en")).toBe("$57");
    expect(formatAnalyticsHeroCost(0.1, "zh-CN")).toBe("<¥1");
    expect(formatAnalyticsHeroCost(0.42, "en")).toBe("<$1");
    expect(formatAnalyticsHeroCost(0, "en")).toBe("$0");
  });

  it("formats analytics hero token cards as locale-aware compact values", () => {
    expect(formatAnalyticsHeroTokens(4_356_100_000, "zh-CN")).toBe("43.6亿");
    expect(formatAnalyticsHeroTokens(237_100_000, "en")).toBe("237M");
    expect(formatAnalyticsHeroTokens(13_700_000, "en")).toBe("13.7M");
    expect(formatAnalyticsHeroTokens(12_400, "en")).toBe("12.4K");
  });

  it("does not render temporary report redaction toggles", () => {
    const html = renderToStaticMarkup(createElement(AnalyticsPage));

    expect(html).not.toContain("Redact session titles");
    expect(html).not.toContain("Redact model names");
  });

  it("builds project breakdown rows sorted by tokens with compact names", () => {
    const stats: TokenStatsResult = {
      ...baseStats,
      byProject: [
        {
          ...baseStats.byProject[0],
          projectPath: "/Users/demo/code/small",
          projectName: "small",
          totalTokens: 100,
          requestCount: 1,
        },
        {
          ...baseStats.byProject[0],
          projectPath: "/Users/demo/code/big",
          projectName: "big",
          totalTokens: 500,
          requestCount: 2,
        },
        {
          ...baseStats.byProject[0],
          projectPath: "unknown",
          projectName: "unknown",
          totalTokens: 5_000,
          requestCount: 9,
        },
      ],
    };

    expect(buildAnalyticsBreakdownRows("project", stats)).toEqual([
      expect.objectContaining({
        key: "/Users/demo/code/big",
        name: "big",
        fullName: "/Users/demo/code/big",
        totalTokens: 500,
      }),
      expect.objectContaining({
        key: "/Users/demo/code/small",
        name: "small",
        fullName: "/Users/demo/code/small",
        totalTokens: 100,
      }),
      expect.objectContaining({
        key: "unknown",
        name: "unknown",
        fullName: undefined,
        totalTokens: 5_000,
      }),
    ]);
  });

  it("adds estimated cost to agent breakdown rows from model pricing", () => {
    const rows = buildAnalyticsBreakdownRows("agent", baseStats);

    expect(rows).toEqual([
      expect.objectContaining({
        key: "codex",
        name: "codex",
      }),
    ]);
    expect(rows[0].cost).toBeCloseTo(14.45);
  });

  it("summarizes analytics data coverage without adding a separate diagnostics panel", () => {
    const i18n = createI18nValue("zh-CN");
    const summary = buildAnalyticsCoverageSummary(
      {
        ...baseStats,
        daily: [
          {
            date: "2026-05-25",
            agent: "codex",
            inputTokens: 1_000_000,
            outputTokens: 500_000,
            cacheReadTokens: 100_000,
            cacheCreationTokens: 0,
            reasoningTokens: 0,
            totalTokens: 1_600_000,
            requestCount: 4,
          },
        ],
        importStatus: {
          completedAt: 1,
          claudeRowsImported: 2,
          codexRowsImported: 3,
          antigravityRowsImported: 4,
          lastError: null,
        },
      },
      { granularity: "hour", points: [], sourcePointCount: 6 },
      i18n.t,
    );

    expect(summary).toBe("来源：本地历史 4 请求 · 趋势 6 点 · 历史补齐 9 条 · 费用：按历史价格估算");
  });

  it("builds overview composition, leader shares, and unpriced model hints", () => {
    const overview = buildAnalyticsOverview({
      data: {
        ...baseStats,
        byAgent: [
          { ...baseStats.byAgent[0], agent: "codex", totalTokens: 300 },
          { ...baseStats.byAgent[0], agent: "antigravity", totalTokens: 700 },
        ],
        byModel: [
          { ...baseStats.byModel[0], agent: "antigravity", model: "gemini-4-neon", totalTokens: 700, estimatedCost: 1 },
          { ...baseStats.byModel[0], agent: "codex", model: "mystery-model", totalTokens: 300, estimatedCost: undefined },
        ],
        pricing: [],
      },
      totals: { input: 400, output: 100, cacheRead: 450, cacheWrite: 50, requests: 4, cost: 1 },
      rangeDays: 7,
    });

    expect(overview.totalTokens).toBe(1_000);
    expect(overview.segments.map((segment) => [segment.key, segment.share])).toEqual([
      ["input", 0.4],
      ["output", 0.1],
      ["cacheRead", 0.45],
      ["cacheWrite", 0.05],
    ]);
    expect(overview.cacheHitRate).toBeCloseTo(450 / 900);
    expect(overview.agents.map((row) => [row.label, row.share])).toEqual([
      ["Antigravity", 0.7],
      ["Codex", 0.3],
    ]);
    expect(overview.models[0]).toMatchObject({ label: "gemini-4-neon", detail: "Antigravity" });
    expect(overview.unpricedModels).toEqual(["mystery-model"]);
    expect(overview).toMatchObject({ modelCount: 2, agentCount: 2 });
  });

  it("orders agent and model filters by common usage first", () => {
    const stats: TokenStatsResult = {
      ...baseStats,
      byAgent: [
        { ...baseStats.byAgent[0], agent: "claude", requestCount: 2, totalTokens: 20_000 },
        { ...baseStats.byAgent[0], agent: "codex", requestCount: 8, totalTokens: 10_000 },
        { ...baseStats.byAgent[0], agent: "cursor", requestCount: 8, totalTokens: 50_000 },
      ],
      byModel: [
        { ...baseStats.byModel[0], agent: "claude", model: "sonnet", requestCount: 1, totalTokens: 10_000 },
        { ...baseStats.byModel[0], agent: "codex", model: "gpt-5.5", requestCount: 5, totalTokens: 10_000 },
        { ...baseStats.byModel[0], agent: "codex", model: "mimo", requestCount: 5, totalTokens: 30_000 },
      ],
    };

    expect(buildAvailableAgents(stats, [])).toEqual(["cursor", "codex", "claude"]);
    expect(buildAvailableModels(stats, [])).toEqual(["mimo", "gpt-5.5", "sonnet"]);
    expect(buildAvailableModels(stats, [], "codex")).toEqual(["mimo", "gpt-5.5"]);
  });

  it("orders project filters before agent/model filters and leaves unknown last", () => {
    const stats: TokenStatsResult = {
      ...baseStats,
      byProject: [
        {
          ...baseStats.byProject[0],
          projectPath: "unknown",
          projectName: "unknown",
          requestCount: 99,
          totalTokens: 99_000,
        },
        {
          ...baseStats.byProject[0],
          projectPath: "/repo/low",
          projectName: "low",
          requestCount: 1,
          totalTokens: 1_000,
        },
        {
          ...baseStats.byProject[0],
          projectPath: "/repo/high",
          projectName: "high",
          requestCount: 5,
          totalTokens: 5_000,
        },
      ],
    };

    expect(buildAvailableProjects(stats, [])).toEqual([
      { projectPath: "/repo/high", projectName: "high" },
      { projectPath: "/repo/low", projectName: "low" },
      { projectPath: "unknown", projectName: "unknown" },
    ]);
  });

  it("keeps project filter order from full stats when trend data is already filtered", () => {
    const stats: TokenStatsResult = {
      ...baseStats,
      byProject: [
        {
          ...baseStats.byProject[0],
          projectPath: "/repo/high",
          projectName: "high",
          requestCount: 5,
          totalTokens: 5_000,
        },
        {
          ...baseStats.byProject[0],
          projectPath: "/repo/low",
          projectName: "low",
          requestCount: 1,
          totalTokens: 1_000,
        },
      ],
    };

    expect(buildAvailableProjects(stats, [
      {
        bucketStart: 1,
        agent: "codex",
        model: "gpt-5.5",
        projectPath: "/repo/low",
        projectName: "low",
        inputTokens: 1_000_000,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
        reasoningTokens: 0,
        totalTokens: 1_000_000,
        requestCount: 100,
      },
    ])).toEqual([
      { projectPath: "/repo/high", projectName: "high" },
      { projectPath: "/repo/low", projectName: "low" },
    ]);
  });

  it("does not render redundant small multiple trend cards in the analytics page", () => {
    const source = fs.readFileSync(
      path.join(__dirname, "AnalyticsPage.tsx"),
      "utf8",
    );

    expect(source).not.toContain("AnalyticsSmallMultiples");
  });

  it("does not wire low-signal history or health summary sections into the analytics page", () => {
    const source = fs.readFileSync(
      path.join(__dirname, "AnalyticsPage.tsx"),
      "utf8",
    );

    expect(source).not.toContain("analytics-page__import-strip");
    expect(source).not.toContain("WorkHealthStrip");
  });

  it("does not expose unfinished LLM report controls in the analytics page", () => {
    const source = fs.readFileSync(
      path.join(__dirname, "AnalyticsPage.tsx"),
      "utf8",
    );

    expect(source).not.toContain("generateLlmReport");
    expect(source).not.toContain("LLM Report");
  });

  it("loads token stats and trend data together for a full analytics refresh", async () => {
    const statsCalls: Array<[number, number]> = [];
    const trendCalls: Array<[number, number, string, unknown]> = [];
    const result = await loadAnalyticsPageData({
      start: 10,
      end: 20,
      granularity: "hour",
      filters: { agent: "codex", model: "gpt-5.5", projectPath: "/repo" },
      getTokenStats: async (start, end) => {
        statsCalls.push([start, end]);
        return baseStats;
      },
      getTokenTrend: async (start, end, granularity, filters) => {
        trendCalls.push([start, end, granularity, filters]);
        return { granularity: "hour", points: [] };
      },
    });

    expect(result.stats).toBe(baseStats);
    expect(result.trend).toEqual({ granularity: "hour", points: [] });
    expect(statsCalls).toEqual([[10, 20]]);
    expect(trendCalls).toEqual([[10, 20, "hour", { agent: "codex", model: "gpt-5.5", projectPath: "/repo" }]]);
  });

  it("forwards active filters to getTokenStats and marks unpriced breakdown rows explicitly", async () => {
    const receivedFilters: unknown[] = [];
    await loadAnalyticsPageData({
      start: 10,
      end: 20,
      granularity: "hour",
      filters: { agent: "codex", projectPath: "/repo/app" },
      getTokenStats: async (_start, _end, filters) => {
        receivedFilters.push(filters);
        return baseStats;
      },
      getTokenTrend: async () => ({ granularity: "hour", points: [] }),
    });
    expect(receivedFilters).toEqual([{ agent: "codex", projectPath: "/repo/app" }]);

    const rows = buildAnalyticsBreakdownRows("model", {
      ...baseStats,
      pricing: [],
      byModel: [
        {
          agent: "codex",
          model: "unpriced-model",
          requestCount: 3,
          inputTokens: 100,
          outputTokens: 50,
          cacheReadTokens: 0,
          cacheCreationTokens: 0,
          totalTokens: 150,
          unpricedTokens: 150,
          unpricedRequests: 3,
        },
      ],
    });
    expect(rows[0].unpriced).toBe(true);
  });

  it("uses a monitor-friendly analytics auto refresh interval", () => {
    expect(ANALYTICS_AUTO_REFRESH_INTERVAL_MS).toBe(30_000);
  });

  it("recomputes the live chart range end after an analytics refresh", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-06-04T09:35:00.000Z"));
      const initial = resolveAnalyticsCurrentRange("today", "", "", Date.now());

      vi.setSystemTime(new Date("2026-06-04T09:38:32.000Z"));
      const refreshed = resolveAnalyticsCurrentRange("today", "", "", Date.now());

      expect(refreshed.endMs).toBeGreaterThan(initial.endMs);
      expect(new Date(refreshed.endMs).toISOString()).toBe("2026-06-04T09:38:32.000Z");
    } finally {
      vi.useRealTimers();
    }
  });

  it("includes every millisecond of the chosen last day", () => {
    const range = resolveAnalyticsCurrentRange("custom", "2026-07-30", "2026-07-31");
    expect(range.startMs).toBe(new Date(2026, 6, 30).getTime());
    expect(range.endMs).toBe(new Date(2026, 7, 1).getTime());
  });
});
