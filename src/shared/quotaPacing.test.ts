import { describe, expect, it } from "vitest";
import type { AccountQuotaSample } from "./accountQuotaTypes";
import {
  computeWindowPacing,
  formatShortDuration,
  recommendQuotaProvider,
  selectCurrentCycleSamples,
} from "./quotaPacing";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function makeSample(
  provider: AccountQuotaSample["provider"],
  windowId: string,
  sampledAt: number,
  remainingPercent: number,
  resetAt?: number,
): AccountQuotaSample {
  return {
    provider,
    windowId,
    label: `${provider} · 5h`,
    remainingPercent,
    ...(resetAt !== undefined ? { resetAt } : {}),
    sampledAt,
  };
}

describe("quotaPacing", () => {
  it("ignores samples prior to a quota reset jump when computing burn velocity", () => {
    const now = 10 * HOUR;
    const samples = [
      makeSample("codex", "codex:primary", 6 * HOUR, 20),
      makeSample("codex", "codex:primary", 7 * HOUR, 100), // reset jump!
      makeSample("codex", "codex:primary", 8 * HOUR, 80),
      makeSample("codex", "codex:primary", 9 * HOUR, 60),
    ];

    const cycle = selectCurrentCycleSamples(samples, "codex", "codex:primary", now);
    expect(cycle.map((s) => s.remainingPercent)).toEqual([100, 80, 60]);

    const pacing = computeWindowPacing(
      "codex",
      { id: "codex:primary", label: "Codex · 5h", remainingPercent: 60, resetAt: now + 4 * HOUR },
      samples,
      now,
    );
    expect(pacing.burnPerHour).toBeCloseTo(20, 1);
    expect(pacing.projectedExhaustionMs).toBeCloseTo(3 * HOUR, -3);
    expect(pacing.willExhaustBeforeReset).toBe(true);
    expect(pacing.shortfallMs).toBeCloseTo(1 * HOUR, -3);
    expect(pacing.projectedRemainingAtReset).toBeCloseTo(-20, 1);
    expect(pacing.projectedOveragePercent).toBeCloseTo(20, 1);
    expect(pacing.safeBurnPerHour).toBeCloseTo(15, 1);
    expect(pacing.paceMultiple).toBeCloseTo(20 / 15, 2);
    expect(pacing.status).toBe("fast");
  });

  it("marks window safe when projected exhaustion is after reset", () => {
    const now = 10 * HOUR;
    const samples = [
      makeSample("claude", "claude:5h", 8 * HOUR, 80),
      makeSample("claude", "claude:5h", 9 * HOUR, 70),
    ];
    const pacing = computeWindowPacing(
      "claude",
      { id: "claude:5h", label: "Claude · 5h", remainingPercent: 70, resetAt: now + 2 * HOUR },
      samples,
      now,
    );
    expect(pacing.burnPerHour).toBeCloseTo(10, 1);
    expect(pacing.willExhaustBeforeReset).toBe(false);
    expect(pacing.projectedRemainingAtReset).toBeCloseTo(50, 1);
    expect(pacing.projectedOveragePercent).toBeNull();
    expect(pacing.shortfallMs).toBeNull();
    expect(pacing.status).toBe("safe");
  });

  it("marks window critical when remaining is below 15% or imminent exhaustion", () => {
    const now = 10 * HOUR;
    const pacing = computeWindowPacing(
      "codex",
      { id: "codex:primary", label: "Codex · 5h", remainingPercent: 12, resetAt: now + 2 * HOUR },
      [],
      now,
    );
    expect(pacing.status).toBe("critical");
  });

  it("marks window depleted at 0%", () => {
    const now = 10 * HOUR;
    const pacing = computeWindowPacing(
      "cursor",
      { id: "other-models", label: "Other Models", remainingPercent: 0 },
      [],
      now,
    );
    expect(pacing.status).toBe("depleted");
    expect(pacing.projectedExhaustionMs).toBe(0);
  });

  it("ranks healthiest provider and flags pressured pools", () => {
    const now = 10 * HOUR;
    const overview = {
      codex: {
        status: "ready" as const,
        windows: [{ id: "codex:primary", label: "Codex · 5h", remainingPercent: 18, resetAt: now + 3 * HOUR }],
      },
      claude: {
        status: "ready" as const,
        windows: [{ id: "claude:5h", label: "Claude · 5h", remainingPercent: 86, resetAt: now + 4 * HOUR }],
      },
      antigravity: {
        status: "ready" as const,
        windows: [{ id: "gemini-5h", label: "Gemini · 5h", remainingPercent: 95, resetAt: now + 4 * HOUR }],
      },
    };
    const pacings = new Map([
      [
        "codex:codex:primary",
        computeWindowPacing("codex", overview.codex.windows[0], [
          makeSample("codex", "codex:primary", 8 * HOUR, 58),
          makeSample("codex", "codex:primary", 9 * HOUR, 18),
        ], now),
      ],
    ]);
    const rec = recommendQuotaProvider(overview, pacings, now);
    expect(rec.healthiest?.provider).toBe("antigravity");
    expect(rec.pressured.map((entry) => entry.provider)).toEqual(["codex"]);
    expect(rec.atRiskWindows.map((entry) => entry.provider)).toEqual(["codex"]);
    expect(rec.depletedWindows).toEqual([]);
    expect(rec.ranked.map((entry) => entry.provider)).toEqual(["antigravity", "claude", "codex"]);
  });

  it("formats short durations in zh and en", () => {
    expect(formatShortDuration(35 * MINUTE, false)).toBe("35m");
    expect(formatShortDuration(35 * MINUTE, true)).toBe("35 分钟");
    expect(formatShortDuration(95 * MINUTE, false)).toBe("1h 35m");
    expect(formatShortDuration(95 * MINUTE, true)).toBe("1 小时 35 分");
  });
});
