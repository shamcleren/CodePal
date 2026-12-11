import { describe, expect, it } from "vitest";
import type { SessionRecord } from "../../shared/sessionTypes";
import { buildTraySessionSnapshot } from "../../shared/traySessions";
import type { SessionUsage } from "../../shared/usageTypes";
import { RUNNING_FOLLOW_UP_MS } from "../../shared/workItems";
import {
  formatTraySessionTitle,
  formatTraySessionTooltipLine,
} from "./trayStatusTitle";

function makeSession(overrides: Partial<SessionRecord>): SessionRecord {
  return {
    id: "s1",
    tool: "claude",
    status: "running",
    updatedAt: 10_000,
    activityItems: [],
    ...overrides,
  };
}

describe("trayStatusTitle", () => {
  it("formats compact macOS menu bar titles for attention and running counts", () => {
    expect(formatTraySessionTitle({ running: 0, attention: 0 })).toBe("");
    expect(formatTraySessionTitle({ running: 2, attention: 0 })).toBe(" ●2");
    expect(formatTraySessionTitle({ running: 0, attention: 1 })).toBe(" !1");
    expect(formatTraySessionTitle({ running: 3, attention: 2 })).toBe(" !2 ●3");
  });

  it("shows both same-directory sessions from the menu bar in the popover", () => {
    const { snapshot } = buildTraySessionSnapshot(
      [
        makeSession({ id: "build", projectPath: "/repo/hourwing", tool: "codex" }),
        makeSession({ id: "study", projectPath: "/repo/life-memory", tool: "codex" }),
        makeSession({ id: "review", projectPath: "/repo/hourwing", tool: "codex" }),
      ],
      new Map(),
      10_000,
    );
    const summary = { running: snapshot.runningCount, attention: snapshot.attention.length };
    expect(formatTraySessionTitle(summary)).toBe(" !2 ●3");
    expect(snapshot.attention.map(({ session, reasons }) => ({ id: session.id, reasons }))).toEqual([
      { id: "build", reasons: [{ kind: "workspace_collision", severity: "warning", peerCount: 2 }] },
      { id: "review", reasons: [{ kind: "workspace_collision", severity: "warning", peerCount: 2 }] },
    ]);
    expect(snapshot.running.map(({ session }) => session.id)).toEqual(["study"]);
  });

  it("keeps every counted session visible and shows multiple reasons on one row", () => {
    const usage = new Map<string, SessionUsage>([["usage", {
      sessionId: "usage", agent: "claude", updatedAt: 10_000, sources: [], completeness: "partial",
      context: { percent: 96 }, cost: { estimated: 11, currency: "USD" },
    }]]);
    const sessions = [
      makeSession({ id: "usage" }),
      makeSession({ id: "error", status: "error" }),
      ...Array.from({ length: 5 }, (_, index) => makeSession({ id: `waiting-${index}`, status: "waiting" })),
    ];
    const { snapshot } = buildTraySessionSnapshot(sessions, usage, 10_000);
    expect(snapshot.attention).toHaveLength(7);
    expect(snapshot.attention.find(({ session }) => session.id === "usage")?.reasons.map(({ kind }) => kind))
      .toEqual(["context_cliff", "cost_spike"]);
  });

  it("refreshes follow-up at the quiet threshold and clears collisions when one session finishes", () => {
    const active = makeSession({ id: "active", projectPath: "/repo/a" });
    const peer = makeSession({ id: "peer", projectPath: "/repo/a", status: "completed" });
    const threshold = active.updatedAt + RUNNING_FOLLOW_UP_MS;
    const usage = new Map();
    const colliding = buildTraySessionSnapshot([active, { ...peer, status: "running" }], usage, threshold);
    expect(colliding.snapshot.attention).toHaveLength(2);
    const before = buildTraySessionSnapshot([active, peer], usage, threshold);
    expect(before.nextFollowUpAt).toBe(threshold + 1);
    expect(before.snapshot.attention).toEqual([]);
    const after = buildTraySessionSnapshot([active, peer], usage, before.nextFollowUpAt);
    expect(after.snapshot.attention).toEqual([{ session: active, reasons: [{ kind: "needs_follow_up" }] }]);
    expect(after.snapshot.recentDone.map((session) => session.id)).toEqual(["peer"]);
  });

  it("formats bilingual tooltip lines", () => {
    expect(formatTraySessionTooltipLine({ running: 2, attention: 1 }, "zh-CN")).toBe(
      "会话：2 个运行中 · 1 个待关注",
    );
    expect(formatTraySessionTooltipLine({ running: 2, attention: 1 }, "en")).toBe(
      "Sessions: 2 running · 1 need attention",
    );
    expect(formatTraySessionTooltipLine({ running: 0, attention: 0 }, "en")).toBeNull();
  });
});
