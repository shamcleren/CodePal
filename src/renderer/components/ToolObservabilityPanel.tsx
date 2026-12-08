import { useEffect, useMemo, useState } from "react";
import type { ResolvedLocale } from "../../shared/i18nTypes";
import type { GlobalToolObservability, GlobalToolStat } from "../../shared/sessionAnalysisTypes";
import { formatSessionDuration } from "../../shared/sessionTiming";
import { useI18n } from "../i18n";

type ToolScope = "all" | "mcp";
type ToolSort = "totalMs" | "errorRate" | "p95Ms" | "calls";

function formatDuration(ms: number | null, locale: ResolvedLocale): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 10_000) {
    return new Intl.NumberFormat(locale, {
      maximumFractionDigits: 1,
      style: "unit",
      unit: "second",
      unitDisplay: "narrow",
    }).format(ms / 1000);
  }
  return formatSessionDuration(ms, locale, { includeSeconds: true }) ?? "—";
}

function errorRatio(row: Pick<GlobalToolStat, "calls" | "errors">): number {
  return row.calls > 0 ? row.errors / row.calls : 0;
}

export function ToolObservabilityPanel({
  startMs,
  endMs,
  agent,
  projectPath,
  refreshKey,
}: {
  startMs: number;
  endMs: number;
  agent?: string;
  projectPath?: string;
  refreshKey: number;
}) {
  const { locale } = useI18n();
  const zh = locale.startsWith("zh");
  const [data, setData] = useState<GlobalToolObservability | null>(null);
  const [scope, setScope] = useState<ToolScope>("all");
  const [sortBy, setSortBy] = useState<ToolSort>("totalMs");

  useEffect(() => {
    const api = typeof window !== "undefined" ? window.codepal?.getToolObservability : undefined;
    if (!api) return;
    let active = true;
    void api(startMs, endMs, {
      ...(agent ? { agent } : {}),
      ...(projectPath ? { projectPath } : {}),
    })
      .then((result) => {
        if (active) setData(result);
      })
      .catch(() => {
        if (active) setData(null);
      });
    return () => {
      active = false;
    };
  }, [startMs, endMs, agent, projectPath, refreshKey]);

  const rows = useMemo(() => {
    if (!data) return [];
    const filtered = scope === "mcp" ? data.tools.filter((row) => row.isMcp) : data.tools;
    return [...filtered]
      .sort((a, b) => {
        switch (sortBy) {
          case "errorRate":
            return errorRatio(b) - errorRatio(a) || b.errors - a.errors || b.calls - a.calls;
          case "p95Ms":
            return (b.p95Ms ?? -1) - (a.p95Ms ?? -1) || b.totalMs - a.totalMs;
          case "calls":
            return b.calls - a.calls || b.totalMs - a.totalMs;
          case "totalMs":
          default:
            return b.totalMs - a.totalMs || b.calls - a.calls;
        }
      })
      .slice(0, 15);
  }, [data, scope, sortBy]);

  if (!data || data.totalCalls === 0) return null;

  const overallErrorRate = data.totalCalls > 0 ? data.totalErrors / data.totalCalls : 0;
  const mcpErrorRate = data.mcpCalls > 0 ? data.mcpErrors / data.mcpCalls : 0;
  const pct = (ratio: number) =>
    new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(ratio);

  return (
    <div className="analytics-page__section">
      <div className="analytics-page__section-header">
        <div>
          <div className="analytics-page__section-title">
            {zh ? "全局工具与 MCP 可观测" : "Global Tool & MCP Observability"}
          </div>
          <div className="analytics-page__source-coverage">
            {zh
              ? `共 ${data.totalCalls.toLocaleString(locale)} 次调用 · 错误率 ${pct(overallErrorRate)}${data.mcpCalls > 0 ? ` · MCP ${data.mcpCalls.toLocaleString(locale)} 次（错误率 ${pct(mcpErrorRate)}）` : ""}`
              : `${data.totalCalls.toLocaleString(locale)} calls · ${pct(overallErrorRate)} error rate${data.mcpCalls > 0 ? ` · ${data.mcpCalls.toLocaleString(locale)} MCP calls (${pct(mcpErrorRate)} errors)` : ""}`}
          </div>
        </div>
        <div className="tool-obs__controls">
          {data.mcpCalls > 0 ? (
            <div className="analytics-page__segmented" role="group" aria-label={zh ? "工具范围" : "Tool scope"}>
              <button
                type="button"
                aria-pressed={scope === "all"}
                className={`analytics-page__segment ${scope === "all" ? "analytics-page__segment--active" : ""}`}
                onClick={() => setScope("all")}
              >
                {zh ? "全部工具" : "All tools"}
              </button>
              <button
                type="button"
                aria-pressed={scope === "mcp"}
                className={`analytics-page__segment ${scope === "mcp" ? "analytics-page__segment--active" : ""}`}
                onClick={() => setScope("mcp")}
              >
                {zh ? "仅 MCP" : "MCP only"}
              </button>
            </div>
          ) : null}
          <div className="analytics-page__segmented" role="group" aria-label={zh ? "排序方式" : "Sort tools"}>
            {(
              [
                ["totalMs", zh ? "总耗时" : "Total time"],
                ["errorRate", zh ? "报错率" : "Error rate"],
                ["p95Ms", "P95"],
                ["calls", zh ? "调用数" : "Calls"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={sortBy === key}
                className={`analytics-page__segment ${sortBy === key ? "analytics-page__segment--active" : ""}`}
                onClick={() => setSortBy(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="analytics-page__empty">
          {zh ? "当前筛选下暂无 MCP 工具调用记录。" : "No MCP tool calls in this range."}
        </div>
      ) : (
        <table className="analytics-page__table">
          <thead>
            <tr>
              <th className="analytics-page__table-model">{zh ? "工具 / MCP" : "Tool / MCP"}</th>
              <th className="analytics-page__table-num">{zh ? "调用" : "Calls"}</th>
              <th className="analytics-page__table-num">{zh ? "会话" : "Sessions"}</th>
              <th className="analytics-page__table-num">{zh ? "报错率" : "Error rate"}</th>
              <th className="analytics-page__table-num">P50</th>
              <th className="analytics-page__table-num">P95</th>
              <th className="analytics-page__table-num">{zh ? "总耗时" : "Total"}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const rate = errorRatio(row);
              return (
                <tr key={row.name}>
                  <td className="analytics-page__table-model" title={row.name}>
                    {row.isMcp ? (
                      <span className="analytics-page__table-agent">
                        MCP{row.mcpServer ? `:${row.mcpServer}` : ""}
                      </span>
                    ) : null}
                    {row.name}
                  </td>
                  <td className="analytics-page__table-num">{row.calls.toLocaleString(locale)}</td>
                  <td className="analytics-page__table-num">{row.sessionCount}</td>
                  <td
                    className={`analytics-page__table-num ${rate >= 0.15 ? "tool-obs__error-high" : ""}`}
                  >
                    {row.errors > 0 ? `${pct(rate)} (${row.errors})` : "0%"}
                  </td>
                  <td className="analytics-page__table-num">{formatDuration(row.p50Ms, locale)}</td>
                  <td className="analytics-page__table-num">{formatDuration(row.p95Ms, locale)}</td>
                  <td className="analytics-page__table-num">
                    {row.timed > 0 ? formatDuration(row.totalMs, locale) : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
