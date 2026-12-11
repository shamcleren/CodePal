import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { quotaSamplesFromReading, type AccountQuotaSample } from "../../shared/accountQuotaTypes";
import {
  AccountQuotaTrend, beijingDayStart, buildQuotaTrendSeries, describeQuotaWindow, quotaTrendWindow, quotaValueAt, timeTicks, QUOTA_TREND_GAP_MS,
} from "./AccountQuotaTrend";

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
  it("aligns Chinese windows to Beijing midnight and keeps English windows rolling", () => {
    const now = Date.UTC(2026, 11, 8, 3, 30);
    const today = Date.UTC(2026, 11, 7, 16);
    expect(beijingDayStart(now)).toBe(today);
    expect(beijingDayStart(Date.UTC(2026, 11, 7, 15, 59))).toBe(today - 24 * HOUR);
    expect(quotaTrendWindow("24h", now, true)).toEqual({ startMs: today, endMs: now, nowMs: now, calendar: true });
    expect(quotaTrendWindow("7d", now, true)).toMatchObject({ startMs: today - 6 * 24 * HOUR, endMs: now });
    expect(quotaTrendWindow("24h", today + 5 * 60_000, true).endMs).toBe(today + HOUR);
    expect(quotaTrendWindow("24h", now, false)).toEqual({ startMs: now - 24 * HOUR, endMs: now, nowMs: now, calendar: false });
    expect(timeTicks(today, now, "24h", true)).toEqual([0, 2, 4, 6, 8, 10].map((h) => today + h * HOUR));
    expect(timeTicks(today, today + 20 * HOUR, "24h", true)).toEqual([0, 6, 12, 18].map((h) => today + h * HOUR));
    expect(timeTicks(today - 6 * 24 * HOUR, now, "7d", true)).toHaveLength(7);
  });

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
    expect(series.map((row) => [row.key, row.label, row.colorIndex, row.lineStyle])).toEqual([
      ["5h", "Codex · 5h", 0, 0],
      ["weekly", "Codex · Weekly", 1, 1],
    ]);
    expect(series[0].segments.map((segment) => segment.map((point) => point.v))).toEqual([[90, 70], [100]]);
    expect(series[0].latest).toEqual({ t: 9 * HOUR, v: 100 });
  });

  it("names windows by model family and period, one colour per family and one line style per period", () => {
    const samples = [
      sample("included-total", 1, 85, "cursor", "Total"),
      sample("codex:primary", 1, 32, "codex", "Codex · 7d"),
      sample("3p-weekly", 1, 0, "antigravity", "Claude and GPT models · Weekly Limit Remaining"),
      sample("gemini-weekly", 1, 88, "antigravity", "Gemini Models · Weekly Limit Remaining"),
      sample("gemini-5h", 1, 100, "antigravity", "Gemini Models · Five Hour Limit Remaining"),
    ];
    const series = buildQuotaTrendSeries(samples, "all", {
      startMs: 0,
      endMs: 10 * HOUR,
      windowOrder: { antigravity: ["gemini-weekly", "gemini-5h", "3p-weekly"] },
      zh: true,
    });
    expect(series.map((row) => [row.key, row.label, row.colorIndex, row.lineStyle])).toEqual([
      ["codex:codex:primary", "Codex · 每周", 0, 1],
      ["cursor:included-total", "总额度", 1, 0],
      ["antigravity:gemini-5h", "Gemini · 5 小时", 2, 0],
      ["antigravity:gemini-weekly", "Gemini · 每周", 2, 1],
      ["antigravity:3p-weekly", "Claude / GPT · 每周", 3, 1],
    ]);
  });

  it("describes quota windows in both languages", () => {
    expect(describeQuotaWindow("antigravity", "gemini-5h", "Gemini Models · Five Hour Limit Remaining", false))
      .toEqual({ group: "Gemini", period: "5h", periodLabel: "5h" });
    expect(describeQuotaWindow("codex", "codex:secondary", "Codex · 7d", false))
      .toEqual({ group: "Codex", period: "weekly", periodLabel: "Weekly" });
    expect(describeQuotaWindow("cursor", "other-models", "Other Models", true))
      .toEqual({ group: "其他模型", period: null, periodLabel: "" });
    expect(describeQuotaWindow("antigravity", "x", "Opus · Sonnet Limit", false))
      .toEqual({ group: "Opus", period: null, periodLabel: "Sonnet" });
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

  it("shows how to enable recording when local history is disabled", () => {
    const markup = renderToStaticMarkup(createElement(AccountQuotaTrend, {
      history: { enabled: false, samples: [] }, nowMs: HOUR, failed: false, windowOrder: {},
    }));
    expect(markup).toContain("Turn on local history to record quota trends.");
  });
});
