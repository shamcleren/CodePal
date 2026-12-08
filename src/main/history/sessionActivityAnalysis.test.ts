import { describe, expect, it } from "vitest";
import type { ActivityItem } from "../../shared/sessionTypes";
import { analyzeSessionActivity, type AnalysisEvent } from "./sessionActivityAnalysis";

function tool(id: string, timestamp: number, phase: "call" | "result", callId?: string): AnalysisEvent {
  return { id, kind: "tool", source: "tool", timestamp, phase, callId, name: "read_file", excerpt: id };
}

function prompt(id: string, timestamp: number): AnalysisEvent {
  return { id, timestamp, kind: "message", source: "user", excerpt: id };
}

describe("session activity analysis", () => {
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
