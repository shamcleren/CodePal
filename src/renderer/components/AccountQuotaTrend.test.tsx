import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { quotaSamplesFromReading, type AccountQuotaSample } from "../../shared/accountQuotaTypes";
import { AccountQuotaTrend, buildQuotaTrendSeries, quotaValueAt, QUOTA_TREND_GAP_MS } from "./AccountQuotaTrend";

const HOUR = 60 * 60_000;

function sample(
  windowId: string,
  hour: number,
  remainingPercent: number,
  provider: AccountQuotaSample["provider"] = "codex",
  label = windowId === "weekly" ? "Weekly" : "5h",
): AccountQuotaSample {
  return { provider, windowId, label, remainingPercent, sampledAt: hour * HOUR };
}

describe("AccountQuotaTrend", () => {
  it("turns only fresh readings into clamped samples", () => {
    const windows = [{ id: "5h", label: "5h", remainingPercent: -3 }];
    expect(quotaSamplesFromReading("codex", { status: "ready", checkedAt: 10, windows }, 99)).toEqual([
      { provider: "codex", windowId: "5h", label: "5h", remainingPercent: 0, sampledAt: 10 },
    ]);
    expect(quotaSamplesFromReading("codex", { status: "stale", checkedAt: 10, windows }, 99)).toEqual([]);
  });

  it("groups one provider's samples into ordered window lines and breaks at watch gaps", () => {
    const samples = [
      sample("5h", 1, 90),
      sample("5h", 2, 70),
      sample("5h", 9, 100),
      sample("weekly", 1, 60),
      sample("other", 1, 50, "cursor"),
    ];
    const series = buildQuotaTrendSeries(samples, "codex", { startMs: 0, endMs: 10 * HOUR, windowOrder: { codex: ["weekly", "5h"] } });
    expect(series.map((row) => [row.key, row.label, row.colorIndex])).toEqual([
      ["weekly", "Weekly", 0],
      ["5h", "5h", 1],
    ]);
    expect(series[1].segments.map((segment) => segment.map((point) => point.v))).toEqual([[90, 70], [100]]);
    expect(series[1].latest).toEqual({ t: 9 * HOUR, v: 100 });
  });

  it("shows every provider in the all view, one colour per provider", () => {
    const samples = [
      sample("included-total", 1, 85, "cursor", "Total"),
      sample("codex:primary", 1, 32, "codex", "Codex · 7d"),
      sample("gemini-weekly", 1, 88, "antigravity", "Gemini Models · Weekly"),
      sample("gemini-5h", 1, 100, "antigravity", "Gemini Models · 5h"),
    ];
    const series = buildQuotaTrendSeries(samples, "all", {
      startMs: 0,
      endMs: 10 * HOUR,
      windowOrder: { antigravity: ["gemini-5h", "gemini-weekly"] },
    });
    expect(series.map((row) => [row.key, row.provider, row.label, row.colorIndex, row.lineStyle])).toEqual([
      ["codex:codex:primary", "codex", "7d", 0, 0],
      ["cursor:included-total", "cursor", "Total", 1, 0],
      ["antigravity:gemini-5h", "antigravity", "Gemini Models · 5h", 2, 0],
      ["antigravity:gemini-weekly", "antigravity", "Gemini Models · Weekly", 2, 1],
    ]);
  });

  it("reads step values inside covered segments only", () => {
    const [row] = buildQuotaTrendSeries([sample("5h", 1, 90), sample("5h", 2, 70), sample("5h", 9, 40)], "codex", {
      startMs: 0,
      endMs: 10 * HOUR,
    });
    expect(quotaValueAt(row, 1.5 * HOUR, 10 * HOUR)).toBe(90);
    expect(quotaValueAt(row, 2 * HOUR, 10 * HOUR)).toBe(70);
    expect(quotaValueAt(row, 5 * HOUR, 10 * HOUR)).toBeUndefined();
    expect(quotaValueAt(row, 9.5 * HOUR, 10 * HOUR)).toBe(40);
    expect(quotaValueAt(row, 12 * HOUR + QUOTA_TREND_GAP_MS, 20 * HOUR)).toBeUndefined();
  });

  it("stays hidden when the bridge has no quota history API", () => {
    expect(renderToStaticMarkup(createElement(AccountQuotaTrend, { refreshKey: "", windowOrder: {} }))).toBe("");
  });
});
