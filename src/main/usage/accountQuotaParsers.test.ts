import { describe, expect, it } from "vitest";
import { agySupportsReadOnlyUsage } from "./accountQuotaCli";
import { parseAntigravityQuota, parseCodexQuota, parseCursorQuota } from "./accountQuotaParsers";

describe("subscription quota readers", () => {
  const renewal = "2027-01-01T00:00:00Z";

  it("keeps Antigravity model pools separate and preserves a real zero", () => {
    const fixture = {
      status: "SUCCESS", num_turns: 0, command: { name: "usage", data: { groups: [
        { name: "Gemini Models", buckets: [
          { id: "gemini-weekly", remaining_fraction: 0.75, reset_time: renewal },
          { id: "gemini-disabled", remaining_fraction: 1, disabled: true },
        ] },
        { name: "Claude and GPT", buckets: [
          { id: "3p-weekly", remaining_fraction: 0 },
          { id: "invalid", remaining_fraction: "0.5" },
        ] },
      ] } },
    };
    expect(parseAntigravityQuota(fixture)).toEqual([
      { id: "gemini-weekly", label: "Gemini Models · gemini-weekly", remainingPercent: 75, resetAt: Date.parse(renewal) },
      { id: "3p-weekly", label: "Claude and GPT · 3p-weekly", remainingPercent: 0, resetAt: undefined },
    ]);
    expect(parseAntigravityQuota({ ...fixture, num_turns: 1 })).toEqual([]);
  });

  it("does not send the print command to an unverified old agy release", () => {
    expect(["1.2.6", "unknown", "1.2.7-dev"].map(agySupportsReadOnlyUsage)).toEqual([false, false, false]);
    expect(["1.2.7", "agy v1.5.12", "2.0.0"].map(agySupportsReadOnlyUsage)).toEqual([true, true, true]);
  });

  it("converts Codex account usage once and deduplicates the default pool", () => {
    const rateLimits = {
      limitId: "codex",
      primary: { usedPercent: 12, resetsAt: Date.parse(renewal) / 1000, windowDurationMins: 300 },
      secondary: { usedPercent: 100, windowDurationMins: 10080 },
    };
    expect(parseCodexQuota({ rateLimits, rateLimitsByLimitId: { codex: rateLimits } })).toEqual([
      { id: "codex:primary", label: "Codex · 5h", remainingPercent: 88, resetAt: Date.parse(renewal) },
      { id: "codex:secondary", label: "Codex · 7d", remainingPercent: 0, resetAt: undefined },
    ]);
  });

  it("shows included Cursor allowance without turning on-demand spending into quota", () => {
    const onDemand = { used: 10, limit: 100, remaining: 90 };
    expect(parseCursorQuota({
      billingCycleEnd: renewal,
      individualUsage: { plan: { used: 25, limit: 100, remaining: 75 }, apiPercentUsed: 50, onDemand },
    })).toEqual([
      { id: "included", label: "Included plan", remainingPercent: 75, resetAt: Date.parse(renewal) },
      { id: "third-party", label: "Other models", remainingPercent: 50, resetAt: Date.parse(renewal) },
    ]);
    expect(parseCursorQuota({ individualUsage: { onDemand } })).toEqual([]);
  });
});
