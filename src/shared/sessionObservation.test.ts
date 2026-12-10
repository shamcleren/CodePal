import { describe, expect, it } from "vitest";
import type { ActivityItem } from "./sessionTypes";
import {
  buildAgentFilterFacets,
  computeRunningHeartbeat,
  countSessionSubagents,
  RUNNING_QUIET_STALL_MS,
  selectRecentCompletedSessions,
} from "./sessionObservation";

describe("sessionObservation", () => {
  it("counts distinct subagents across structured Antigravity, tool call, and Team badges", () => {
    const items: ActivityItem[] = [
      {
        id: "ag-1",
        kind: "note",
        source: "system",
        title: "[Subagent:browser]",
        body: "done",
        timestamp: 1_000,
        meta: { subagent: { id: "sub-a" } },
      },
      {
        id: "ag-1-dup",
        kind: "note",
        source: "system",
        title: "[Subagent:browser]",
        body: "updated",
        timestamp: 2_000,
        meta: { subagent: { id: "sub-a" } },
      },
      {
        id: "team-1",
        kind: "message",
        source: "assistant",
        title: "[Team:review/security] Assistant",
        body: "safe",
        timestamp: 3_000,
      },
      {
        id: "team-2",
        kind: "message",
        source: "assistant",
        title: "[Team:review/security] Assistant",
        body: "more details",
        timestamp: 4_000,
      },
    ];
    expect(countSessionSubagents(items)).toBe(2);
  });

  it("flags running sessions quiet beyond the stall threshold", () => {
    const now = 1_000_000;
    expect(computeRunningHeartbeat({ status: "completed", updatedAt: now - 500_000 }, now)).toBeNull();
    expect(computeRunningHeartbeat({ status: "running", updatedAt: now - 30_000 }, now)).toEqual({
      quietMs: 30_000,
      isStalled: false,
    });
    expect(computeRunningHeartbeat({ status: "running", updatedAt: now - RUNNING_QUIET_STALL_MS }, now)).toEqual({
      quietMs: RUNNING_QUIET_STALL_MS,
      isStalled: true,
    });
  });

  it("builds agent filter facets prioritized by running and attention counts", () => {
    const facets = buildAgentFilterFacets(
      [
        { id: "1", tool: "cursor", status: "completed" },
        { id: "2", tool: "cursor", status: "completed" },
        { id: "3", tool: "antigravity", status: "running" },
        { id: "4", tool: "codex", status: "error" },
      ],
      new Set(["4"]),
    );
    expect(facets.map((f) => f.tool)).toEqual(["antigravity", "codex", "cursor"]);
    expect(facets[0]).toEqual({ tool: "antigravity", total: 1, running: 1, attention: 0 });
  });

  it("selects recent completed sessions within the lookback window", () => {
    const now = 10_000_000;
    const result = selectRecentCompletedSessions(
      [
        { id: "old", status: "completed", updatedAt: now - 5 * 60 * 60_000 },
        { id: "recent-1", status: "completed", updatedAt: now - 60_000 },
        { id: "recent-2", status: "idle", updatedAt: now - 10_000 },
        { id: "running", status: "running", updatedAt: now - 1_000 },
      ],
      now,
      { excludeIds: new Set(["recent-2"]) },
    );
    expect(result.map((r) => r.id)).toEqual(["recent-1"]);
  });
});
