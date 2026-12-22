import { describe, expect, it } from "vitest";
import type { UsageSnapshot } from "../../shared/usageTypes";
import { claudeSnapshotToAccountQuotaReading } from "./claudeAccountQuota";

describe("claudeSnapshotToAccountQuotaReading", () => {
  it("converts multi-window Claude statusLine rate_limits into AccountQuotaReading", () => {
    const snapshot: UsageSnapshot = {
      agent: "claude",
      sessionId: "claude-1",
      source: "statusline-derived",
      updatedAt: 1_700_000_000_000,
      rateLimit: {
        usedPercent: 28,
        resetAt: 1_700_010_000,
        windowLabel: "5h",
        planType: "Max",
        windows: [
          { key: "five_hour", label: "5h", usedPercent: 28, resetAt: 1_700_010_000, planType: "Max" },
          { key: "seven_day", label: "7d", usedPercent: 45, resetAt: 1_700_500_000 },
        ],
      },
    };

    const reading = claudeSnapshotToAccountQuotaReading(snapshot);
    expect(reading).toEqual({
      status: "ready",
      checkedAt: 1_700_000_000_000,
      plan: "Max",
      windows: [
        { id: "claude:5h", label: "Claude · 5h", remainingPercent: 72, resetAt: 1_700_010_000_000 },
        { id: "claude:7d", label: "Claude · 7d", remainingPercent: 55, resetAt: 1_700_500_000_000 },
      ],
    });
  });

  it("handles single-window fallback and missing snapshots gracefully", () => {
    expect(claudeSnapshotToAccountQuotaReading(null)).toEqual({ status: "unavailable", windows: [] });
    expect(claudeSnapshotToAccountQuotaReading(null, { statusLineReady: false })).toEqual({
      status: "unavailable",
      windows: [],
    });
    expect(claudeSnapshotToAccountQuotaReading(null, { statusLineReady: true })).toEqual({
      status: "awaiting-sync",
      windows: [],
    });
    const reading = claudeSnapshotToAccountQuotaReading({
      agent: "claude",
      sessionId: "claude-2",
      source: "statusline-derived",
      updatedAt: 5000,
      rateLimit: { remaining: 30, limit: 100, windowLabel: "5h" },
    }, { statusLineReady: true });
    expect(reading.status).toBe("ready");
    expect(reading.windows).toEqual([{ id: "claude:5h", label: "Claude · 5h", remainingPercent: 30 }]);
  });
});
