import { describe, expect, it } from "vitest";
import type { ActivityItem } from "../../shared/sessionTypes";
import { analyzeSessionActivity, summarizeToolSpans, type AnalysisEvent, type AnalysisGeneration } from "./sessionActivityAnalysis";

function tool(id: string, timestamp: number, phase: "call" | "result", callId?: string): AnalysisEvent {
  return { id, kind: "tool", source: "tool", timestamp, phase, callId, name: "read_file", excerpt: id };
}

function prompt(id: string, timestamp: number): AnalysisEvent {
  return { id, timestamp, kind: "message", source: "user", excerpt: id };
}

function generation(timestamp: number, model: string, cost: number | null): AnalysisGeneration {
  return { timestamp, model, inputTokens: 100, outputTokens: 20, cacheReadTokens: 1000, cacheCreationTokens: 0, cost };
}

describe("session activity analysis", () => {
  it("attributes LLM requests, errors, tool stats and first response to each turn", () => {
    const result = analyzeSessionActivity([
      prompt("p1", 1000), { ...tool("a", 1400, "call", "a"), name: "shell" },
      { ...tool("a-out", 3400, "result", "a"), name: "shell", tone: "error" },
      { ...tool("b", 3500, "call", "b"), name: "shell" }, { ...tool("b-out", 4500, "result", "b"), name: "shell" },
      prompt("p2", 10_000),
      { id: "oops", timestamp: 10_500, kind: "note", source: "system", tone: "error", excerpt: "stream failed" },
      { ...prompt("reply", 12_000), source: "assistant" },
    ], [], [
      generation(500, "before", 1), generation(1200, "opus", 0.5), generation(4600, "opus", 0.25),
      generation(11_000, "Hy4", null),
    ]);
    const [first, second] = result.turns;
    expect(first.firstResponseMs).toBe(200);
    expect(first.trace.generations).toMatchObject({ requests: 2, tokens: 2240, cost: 0.75, unpriced: 0, models: ["opus"] });
    expect(first.trace.errors).toBe(1);
    expect(first.trace.end).toBe(4600);
    expect(first.trace.tools).toEqual([
      { name: "shell", calls: 2, errors: 1, timed: 2, totalMs: 3000, p50Ms: 1000, p95Ms: 2000, maxMs: 2000 },
    ]);
    expect(second.firstResponseMs).toBe(1000);
    expect(second.trace).toMatchObject({ errors: 1, generations: { requests: 1, cost: 0, unpriced: 1, models: ["Hy4"] } });
    expect(result.trace.generations).toMatchObject({ requests: 4, cost: 1.75, unpriced: 1 });
    expect(result.trace.errors).toBe(2);
    expect(result.trace.start).toBe(500);
  });

  it("ranks tools by total time and reports nearest-rank percentiles", () => {
    const span = (name: string, ms?: number) => ({ id: name + ms, name, start: 0, end: ms, input: "", error: false });
    const stats = summarizeToolSpans([
      ...[10, 20, 30, 40, 1000].map((ms) => span("read", ms)), span("edit", 5000), span("edit"),
    ]);
    expect(stats.map((s) => [s.name, s.calls, s.timed, s.p50Ms, s.p95Ms])).toEqual([
      ["edit", 2, 1, 5000, 5000], ["read", 5, 5, 30, 1000],
    ]);
  });

  it("times overlapping calls by ID, attributing a delayed return to the turn that made the call", () => {
    const result = analyzeSessionActivity([
      prompt("p1", 10), tool("a", 11, "call", "a"), tool("b", 12, "call", "b"),
      tool("b-out", 14, "result", "b"), prompt("p2", 16),
      { ...prompt("reply", 18), source: "assistant" }, { ...tool("a-out", 50, "result", "a"), tone: "error" },
    ]);
    expect(result.trace).toMatchObject({ calls: 2, timed: 2, start: 10, end: 50 });
    expect(result.trace.longest.map(({ id, end }) => [id, end])).toEqual([["a", 50], ["b", 14]]);
    expect(result.turns[0].trace).toMatchObject({ end: 50, calls: 2 });
    expect(result.turns[1]).toMatchObject({ prompt: "p2", reply: "reply", trace: { calls: 0, end: 18 } });
    expect(result.lastSignal).toEqual({ timestamp: 50, tone: "error", text: "a-out" });
  });

  it("deduplicates live, stored and repeated calls, preserving untimed calls and equal-time returns", () => {
    const live: ActivityItem[] = [
      { id: "p", timestamp: 1, title: "User", body: "duplicate", kind: "message", source: "user" },
      { id: "wait", timestamp: 30, title: "Wait", body: "Confirmation", kind: "note", source: "system", tone: "waiting" },
    ];
    const result = analyzeSessionActivity([
      prompt("p", 1), tool("early", 2, "result", "later"), tool("later", 3, "call", "later"),
      tool("r", 5, "result", "same"), tool("c", 5, "call", "same"), tool("dup", 6, "call", "same"),
      tool("no-id", 7, "call"), tool("unmatched", 9, "result"),
    ], live);
    expect(result.turnCount).toBe(1);
    expect(result.turns[0].prompt).toBe("p");
    expect(result.trace).toMatchObject({ calls: 3, timed: 1, longest: [{ id: "c", start: 5, end: 5 }] });
    expect(result.trace.recent.map((span) => span.id)).toEqual(["no-id", "c", "later"]);
    expect(result.lastSignal?.tone).toBe("waiting");
  });

  it("bounds the returned details and keeps totals and longest calls across the whole session", () => {
    const events = Array.from({ length: 35 }, (_, i) => {
      const base = i * 100;
      return [prompt("p" + i, base), tool("c" + i, base + 1, "call", String(i)), tool("r" + i, base + 40 - i, "result", String(i))];
    }).flat();
    const { trace, turns, turnCount } = analyzeSessionActivity(events);
    expect(trace).toMatchObject({ calls: 35, timed: 35 });
    expect(trace.longest.map((s) => s.id)).toEqual(["c0", "c1", "c2", "c3", "c4", "c5"]);
    expect(trace.recent.map((s) => s.id)).toEqual(["c34", "c33", "c32", "c31", "c30", "c29"]);
    expect(turnCount).toBe(35);
    expect(turns).toHaveLength(35);
    expect(turns[0].number).toBe(1);
    expect(turns[34].number).toBe(35);
  });
});
