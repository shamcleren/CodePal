import { describe, expect, it } from "vitest";
import {
  detectQuotaCyclePeriod,
  inferQuotaModelPool,
  resolveQuotaCycleRange,
} from "./quotaCycleAttribution";

describe("quotaCycleAttribution", () => {
  it("computes exact 5h and 7d cycle starts from resetAt", () => {
    const now = Date.parse("2026-12-25T17:00:00Z");
    const fiveHourReset = Date.parse("2026-12-25T20:00:00Z");
    const cycle5h = resolveQuotaCycleRange({
      provider: "codex",
      window: {
        id: "codex:primary",
        label: "Codex · 5h",
        remainingPercent: 42,
        resetAt: fiveHourReset,
      },
      samples: [],
      now,
    });
    expect(cycle5h).toMatchObject({
      provider: "codex",
      agent: "codex",
      period: "5h",
      source: "reset-window",
      startMs: fiveHourReset - 5 * 3600_000,
      endMs: now,
    });

    const weeklyReset = Date.parse("2026-12-28T00:00:00Z");
    const cycle7d = resolveQuotaCycleRange({
      provider: "antigravity",
      window: {
        id: "gemini-weekly",
        label: "Gemini Models · Weekly",
        remainingPercent: 65,
        resetAt: weeklyReset,
      },
      samples: [],
      now,
    });
    expect(cycle7d).toMatchObject({
      provider: "antigravity",
      agent: "antigravity",
      modelPool: "gemini",
      period: "weekly",
      source: "reset-window",
      startMs: weeklyReset - 7 * 24 * 3600_000,
      endMs: now,
    });
  });

  it("maps Antigravity model pools cleanly and falls back to cycle samples when resetAt is absent", () => {
    expect(inferQuotaModelPool("antigravity", "cg-5h", "Claude and GPT · Five Hour")).toBe("claude-gpt");
    expect(inferQuotaModelPool("antigravity", "gem-5h", "Gemini Models · Five Hour")).toBe("gemini");
    expect(inferQuotaModelPool("codex", "codex:primary", "Codex · 5h")).toBeUndefined();
    expect(detectQuotaCyclePeriod("Monthly limit")).toBe("monthly");

    const now = 2_000_000_000;
    const cycle = resolveQuotaCycleRange({
      provider: "cursor",
      window: {
        id: "included-total",
        label: "Total",
        remainingPercent: 55,
      },
      samples: [
        { provider: "cursor", windowId: "included-total", label: "Total", remainingPercent: 10, sampledAt: now - 10_000_000 },
        { provider: "cursor", windowId: "included-total", label: "Total", remainingPercent: 100, sampledAt: now - 5_000_000 },
        { provider: "cursor", windowId: "included-total", label: "Total", remainingPercent: 55, sampledAt: now - 1_000_000 },
      ],
      now,
    });
    expect(cycle.source).toBe("sample-jump");
    expect(cycle.startMs).toBe(now - 5_000_000);
  });
});
