import { describe, expect, it } from "vitest";
import type { ActivityItem } from "./sessionTypes";
import {
  computeCacheSavingsUsd,
  detectToolThrash,
  detectWorkspaceCollisions,
  diagnoseSession,
} from "./sessionDiagnostics";

function toolResult(id: string, toolName: string, tone: ActivityItem["tone"], body = "ok"): ActivityItem {
  return {
    id,
    kind: "tool",
    toolPhase: "result",
    source: "tool",
    timestamp: Date.now(),
    title: toolName,
    body,
    toolName,
    tone,
  };
}

describe("sessionDiagnostics", () => {
  it("detects consecutive failing tools as tool_thrash", () => {
    const items: ActivityItem[] = [
      toolResult("1", "Bash", "completed", "ok"),
      toolResult("2", "Bash", "error", "exit code 1"),
      toolResult("3", "Bash", "error", "exit code 1"),
      toolResult("4", "Bash", "error", "exit code 1"),
    ];
    expect(detectToolThrash(items)).toEqual({ toolName: "Bash", errorCount: 3 });
  });

  it("does not flag tool_thrash once a tool succeeds afterwards", () => {
    const items: ActivityItem[] = [
      toolResult("1", "Bash", "error", "fail"),
      toolResult("2", "Bash", "error", "fail"),
      toolResult("3", "Bash", "completed", "passed"),
    ];
    expect(detectToolThrash(items)).toBeNull();
  });

  it("detects concurrent running sessions in the same directory but ignores separate worktrees", () => {
    const collisions = detectWorkspaceCollisions([
      { id: "s1", tool: "claude", status: "running", projectPath: "/repo/app" },
      { id: "s2", tool: "codex", status: "running", projectPath: "/repo/app/" },
      { id: "s3", tool: "cursor", status: "running", projectPath: "/repo/app-wt-2" },
      { id: "s4", tool: "claude", status: "completed", projectPath: "/repo/app" },
    ]);
    expect(collisions.has("s1")).toBe(true);
    expect(collisions.has("s2")).toBe(true);
    expect(collisions.has("s3")).toBe(false);
    expect(collisions.has("s4")).toBe(false);
    expect(collisions.get("s1")?.peerTools).toEqual(["codex"]);
  });

  it("flags context_cliff, cache_drop, and cost_spike deterministically", () => {
    const items: ActivityItem[] = Array.from({ length: 6 }, (_, i) => toolResult(`t${i}`, "Read", "completed"));
    const diags = diagnoseSession(
      { id: "s1", status: "running", activityItems: items },
      {
        agent: "claude",
        sessionId: "s1",
        updatedAt: Date.now(),
        sources: ["session-derived"],
        completeness: "partial",
        context: { percent: 91 },
        tokens: { input: 45_000, cachedInput: 5_000, output: 2_000 },
        cost: { estimated: 6.4 },
      },
    );
    expect(diags.map((d) => d.kind)).toEqual(["context_cliff", "cache_drop", "cost_spike"]);
    expect(diags.find((d) => d.kind === "cache_drop")?.percent).toBe(10);
  });

  it("flags session_bloat when cumulative cached input tokens snowball", () => {
    const activeWarning = diagnoseSession(
      { id: "s-warn", status: "running", activityItems: [] },
      {
        agent: "codex",
        sessionId: "s-warn",
        updatedAt: Date.now(),
        sources: ["session-derived"],
        completeness: "full",
        tokens: { input: 2_000_000, cachedInput: 150_000_000, output: 300_000 },
      },
    );
    expect(activeWarning).toEqual([
      { kind: "session_bloat", severity: "warning", cachedInputTokens: 150_000_000 },
    ]);

    const activeCritical = diagnoseSession(
      { id: "s-crit", status: "running", activityItems: [] },
      {
        agent: "codex",
        sessionId: "s-crit",
        updatedAt: Date.now(),
        sources: ["session-derived"],
        completeness: "full",
        tokens: { input: 10_000_000, cachedInput: 500_000_000, output: 1_000_000 },
      },
    );
    expect(activeCritical).toEqual([
      { kind: "session_bloat", severity: "critical", cachedInputTokens: 500_000_000 },
    ]);

    const completedBloat = diagnoseSession(
      { id: "s-done", status: "completed", activityItems: [] },
      {
        agent: "codex",
        sessionId: "s-done",
        updatedAt: Date.now(),
        sources: ["session-derived"],
        completeness: "full",
        tokens: { input: 10_000_000, cachedInput: 500_000_000, output: 1_000_000 },
      },
    );
    expect(completedBloat).toEqual([
      { kind: "session_bloat", severity: "warning", cachedInputTokens: 500_000_000 },
    ]);
  });

  it("computes USD saved by prompt caching from model pricing", () => {
    const savings = computeCacheSavingsUsd(
      [{ agent: "claude", model: "claude-sonnet-4-6", cacheReadTokens: 2_000_000 }],
      [
        {
          modelId: "claude-sonnet-4-6",
          displayName: "Claude Sonnet 4.6",
          inputPerMillion: "3",
          outputPerMillion: "15",
          cacheReadPerMillion: "0.3",
          cacheCreationPerMillion: "3.75",
        },
      ],
    );
    expect(savings.savedUsd).toBeCloseTo(5.4, 2);
    expect(savings.cacheReadTokens).toBe(2_000_000);
  });
});
