import { describe, expect, it } from "vitest";
import { sessionRecordToRow } from "./sessionRows";
import { buildSessionDashboard, searchSessionRows } from "./sessionDashboard";
import type { SessionRecord } from "../shared/sessionTypes";

const now = 3_000_000;

function row(id: string, status: SessionRecord["status"], ageMinutes: number, extra: Partial<SessionRecord> = {}) {
  return sessionRecordToRow({ id, title: id, tool: "codex", status, updatedAt: now - ageMinutes * 60_000, ...extra });
}

describe("session dashboard", () => {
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
