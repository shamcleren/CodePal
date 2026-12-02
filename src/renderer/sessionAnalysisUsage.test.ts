import { describe, expect, it } from "vitest";
import type { SessionTokenStats } from "../shared/usageTypes";
import { sessionAnalysisUsage } from "./sessionAnalysisUsage";

const row: SessionTokenStats = {
  sessionId: "s", agent: "codex", model: "a", totalTokens: 40, inputTokens: 8, outputTokens: 7, cacheReadTokens: 25,
  cacheCreationTokens: 0, firstSeenAt: 100, lastSeenAt: 200, requestCount: 2, estimatedCost: 0.5,
};

describe("session analysis usage", () => {
  it("keeps full history separate from snapshots and gives reported costs precedence", () => {
    const reading = { persisted: [row, { ...row, model: "b" }], live: { completeness: "full" as const,
      tokens: { total: 13 }, cost: { estimated: 3 } }, pricing: [] };
    expect(sessionAnalysisUsage(reading)).toMatchObject({ total: 80, requests: 4, models: ["a", "b"], source: "history",
      cost: { kind: "estimated", amount: 1 }, parts: [{ value: 16 }, { value: 14 }, { value: 50 }, { value: 0 }] });
    expect(sessionAnalysisUsage({ ...reading, live: { ...reading.live, cost: { reported: 0, currency: "EUR" } } }).cost)
      .toEqual({ kind: "reported", amount: 0, currency: "EUR" });
    expect(sessionAnalysisUsage({ persisted: [row, { ...row, estimatedCost: undefined }], pricing: [] }).cost).toBeNull();
    expect(sessionAnalysisUsage({ persisted: [row, { ...row, estimatedCost: undefined }], pricing: [] }).byModel)
      .toEqual([{ name: "a", tokens: 80, requests: 4, estimatedCost: undefined }]);
  });
  it("splits inclusive cached input once and only assigns shares that reconcile to a known total", () => {
    const usage = sessionAnalysisUsage({ persisted: [], pricing: [], live: { completeness: "full",
      tokens: { input: 90, cachedInput: 60, output: 10, reasoningOutput: 3, total: 100 } } });
    expect(usage).toMatchObject({ total: 100, source: "live", parts: [{ key: "input", value: 30 }, { key: "output", value: 10 }, { key: "cacheRead", value: 60 }] });
    const onlyInput = sessionAnalysisUsage({ persisted: [], pricing: [], live: { completeness: "partial", tokens: { input: 8 } } });
    expect(onlyInput).toMatchObject({ total: null, source: "live", parts: [{ key: "input", value: 8 }] });
  });
  it("distinguishes a zero reading, a reported total without detail, and no data", () => {
    expect(sessionAnalysisUsage({ persisted: [], pricing: [] })).toMatchObject({ source: null, total: null, parts: [] });
    for (const total of [0, 340]) {
      expect(sessionAnalysisUsage({ persisted: [], pricing: [], live: { completeness: "minimal", tokens: { total } } }))
        .toMatchObject({ source: "live", total, parts: [] });
    }
  });
});
