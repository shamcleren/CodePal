import { describe, expect, it } from "vitest";
import { sessionRecordToRow } from "./sessionRows";
import { buildTraySessionSnapshot } from "../shared/traySessions";
import type { UsageOverview } from "../shared/usageTypes";
import { buildSessionDashboard, reuseSignals, searchSessionRows, selectSessionResults, sessionBoardLanes } from "./sessionDashboard";
import type { SessionRecord } from "../shared/sessionTypes";

const now = 3_000_000;

function row(id: string, status: SessionRecord["status"], ageMinutes: number, extra: Partial<SessionRecord> = {}) {
  return sessionRecordToRow({ id, title: id, tool: "codex", status, updatedAt: now - ageMinutes * 60_000, ...extra });
}

describe("session dashboard", () => {
  it("reuses unchanged alerts while refreshing peer counts and clearing resolved conflicts", () => {
    const active = ["one", "two", "three"].map((id) => row(id, "running", 0, { projectPath: "/app" }));
    const first = buildSessionDashboard(active, now);
    const same = buildSessionDashboard([...active, row("other", "running", 0)], now + 1000);
    reuseSignals(same.attentionById, first.attentionById);
    expect(same.attentionById.get("one")).toBe(first.attentionById.get("one"));
    const fewer = buildSessionDashboard(active.slice(0, 2), now);
    reuseSignals(fewer.diagnosticsById, first.diagnosticsById);
    expect(fewer.diagnosticsById.get("one")).toMatchObject([{ peerCount: 2 }]);
    expect(first.diagnosticsById.get("one")).toMatchObject([{ peerCount: 3 }]);
    const done = buildSessionDashboard(active.slice(0, 1), now);
    reuseSignals(done.attentionById, fewer.attentionById);
    expect(done.attentionById.size).toBe(0);
  });

  it("uses the same ordered sessions for each attention count, reason and queue entry", () => {
    const rows = [
      row("quiet", "running", 12),
      row("restored-idle", "idle", 19),
      row("fresh", "running", 0),
      row("failed", "error", 1, { projectPath: "/repo/ui" }),
      row("approval", "running", 1, { tool: "cursor", externalApproval: {
        kind: "approval_required", sourceTool: "cursor", updatedAt: now, title: "Confirm", message: "Continue?",
      }, projectPath: "/repo/ui" }),
      row("finished", "completed", 1, { projectPath: "unknown" }),
    ];
    const dashboard = buildSessionDashboard(rows, now);
    expect(dashboard.attention.map((item) => item.id)).toEqual(["failed", "approval", "quiet"]);
    expect([...dashboard.attentionById.keys()]).toEqual(dashboard.attention.map((item) => item.id));
    expect(dashboard.counts).toMatchObject({ failed: 1, waiting: 1, needs_follow_up: 1 });
    expect(dashboard.running).toHaveLength(3);
    expect(dashboard.runningAgentCount).toBe(2);
    expect(dashboard.projectCount).toBe(1);
  });

  it("enters the follow-up queue on elapsed time and leaves after a fresh activity", () => {
    const running = row("build", "running", 10);
    expect(buildSessionDashboard([running], now).attention).toEqual([]);
    expect(buildSessionDashboard([running], now + 60_000).attention).toEqual([running]);
    expect(buildSessionDashboard([{ ...running, updatedAt: now + 60_000 }], now + 60_000).attention).toEqual([]);
  });

  it("finds long session IDs and project paths using multiple terms within the selected rows", () => {
    const target = row("b5b57b4d-9fc6-long-session", "waiting", 0, { model: "Model A", projectPath: "/repo/frontend/site" });
    expect(searchSessionRows([target], " b5b57b4d FRONTEND model ")).toEqual([target]);
    expect(searchSessionRows([target], "backend")).toEqual([]);
  });
});

describe("session results", () => {
  it("counts every attention cause once per session and matches the menu bar", () => {
    const rows = [
      row("critical", "running", 1, { projectPath: "/work/shop/" }),
      row("peer", "running", 1, { projectPath: "/work/shop", tool: "cursor" }),
      row("waiting", "waiting", 2),
      row("offline", "offline", 3),
    ];
    const usage: UsageOverview = {
      summary: { rateLimits: [], contextMode: "single-session" },
      sessions: [{ sessionId: "critical", agent: "codex", updatedAt: now, sources: [], completeness: "partial",
        context: { used: 970, max: 1000 } }],
    };
    const dashboard = buildSessionDashboard(rows, now, usage);
    const { snapshot } = buildTraySessionSnapshot(rows, new Map([["critical", usage.sessions[0]]]), now);
    expect(dashboard.attention.map((item) => item.id)).toEqual(["critical", "waiting", "peer"]);
    expect(dashboard.attention.map((item) => item.id)).toEqual(snapshot.attention.map(({ session }) => session.id));
    expect(dashboard.attentionById.get("critical")?.map((signal) => signal.kind)).toEqual(["workspace_collision", "context_cliff"]);
    expect(dashboard.counts).toMatchObject({ waiting: 1, diagnostic: 2, needs_follow_up: 0 });
  });

  it("applies the status, multi-term search and agent once for both views", () => {
    const rows = [
      row("blocked", "running", 15, { tool: "cursor" }),
      row("healthy", "running", 1, { tool: "cursor" }),
      row("done", "completed", 1),
      row("older", "completed", 200),
      row("offline", "offline", 10),
    ];
    const dashboard = buildSessionDashboard(rows, now);
    const all = sessionBoardLanes(dashboard, rows, "all");
    expect(all.map(({ items }) => items.map((item) => item.id))).toEqual([["blocked"], ["healthy"], ["done"]]);
    expect(all.flatMap(({ more }) => more.map((item) => item.id))).toEqual(["older", "offline"]);
    const result = selectSessionResults(dashboard, "running", "cursor", "cursor");
    expect(result.total).toBe(2);
    expect(result.tools.find(({ tool }) => tool === "cursor")?.total).toBe(2);
    expect(sessionBoardLanes(dashboard, result.rows, "running")).toEqual([
      { key: "running", items: rows.slice(0, 2), more: [] },
    ]);
    expect(selectSessionResults(dashboard, "attention", "blocked cursor", null).rows).toEqual([rows[0]]);
    expect(selectSessionResults(dashboard, "attention", "healthy", null).rows).toEqual([]);
    expect(selectSessionResults(dashboard, "all", "older", "claude").selectedTool).toBeNull();
  });
});
