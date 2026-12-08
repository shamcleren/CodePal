import { describe, expect, it } from "vitest";
import type { SessionActivityAnalysis, SessionAnalysisTurn, SessionTraceScope } from "../shared/sessionAnalysisTypes";
import { errorRate, summarizeTurns, turnLatency, turnMetricValue } from "./sessionObservability";

function trace(start: number | null, end: number | null, extra: Partial<SessionTraceScope> = {}): SessionTraceScope {
  return {
    start, end, calls: 0, timed: 0, errors: 0, longest: [], recent: [], tools: [],
    generations: { requests: 0, tokens: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cost: 0, unpriced: 0, models: [] },
    ...extra,
  };
}

function turn(number: number, start: number | null, end: number | null, extra: Partial<SessionAnalysisTurn> = {}, scope: Partial<SessionTraceScope> = {}): SessionAnalysisTurn {
  return { id: "t" + number, number, prompt: "p", trace: trace(start, end, scope), ...extra };
}

describe("session observability helpers", () => {
  it("summarizes turn latency percentiles, first response and error turns", () => {
    const tokens = (value: number) => ({ generations: { ...trace(0, 0).generations, tokens: value } });
    const activity: SessionActivityAnalysis = {
      trace: trace(0, 100), turnCount: 4, lastSignal: null,
      turns: [
        turn(1, 0, 10, { firstResponseMs: 3 }, tokens(500)),
        turn(2, 20, 60, { firstResponseMs: 9 }, { errors: 2, ...tokens(100) }),
        turn(3, 70, 70),
        turn(4, null, null, { firstResponseMs: 1 }),
      ],
    };
    expect(summarizeTurns(activity, "latency")).toEqual({
      p50LatencyMs: 10, p95LatencyMs: 40, medianFirstResponseMs: 3, errorTurns: 1, max: 40,
    });
    expect(summarizeTurns(activity, "tokens").max).toBe(500);
    expect(turnLatency(activity.turns[3])).toBeNull();
    expect(turnMetricValue(activity.turns[1], "latency")).toBe(40);
    expect(errorRate(1, 4)).toBe(0.25);
    expect(errorRate(0, 0)).toBeNull();
  });
});
