import { isUnknownProjectPath } from "../shared/projectAttribution";
import {
  detectWorkspaceCollisions,
  diagnoseSession,
  type SessionDiagnostic,
} from "../shared/sessionDiagnostics";
import type { UsageOverview } from "../shared/usageTypes";
import { deriveWorkItems, isAttentionItem, type WorkItem } from "../shared/workItems";
import type { MonitorSessionRow } from "./monitorSession";

export type SessionFilter = "all" | "running" | "attention";

export function buildSessionDashboard(
  rows: MonitorSessionRow[],
  now: number,
  usageOverview?: UsageOverview | null,
) {
  const work = deriveWorkItems(rows, now);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const usageBySession = new Map(
    (usageOverview?.sessions ?? []).map((entry) => [entry.sessionId, entry]),
  );
  const collisions = detectWorkspaceCollisions(rows);
  const diagnosticsById = new Map<string, SessionDiagnostic[]>();

  for (const row of rows) {
    const diagnostics = diagnoseSession(row, usageBySession.get(row.id), {
      collision: collisions.get(row.id),
    });
    if (diagnostics.length > 0) {
      diagnosticsById.set(row.id, diagnostics);
    }
  }

  const attentionItems: WorkItem[] = [...work.items.filter(isAttentionItem)];
  const attentionIds = new Set(attentionItems.map((item) => item.sessionId));
  const counts = { ...work.counts };

  // Promote sessions with critical live diagnostics (e.g., tool retry thrash) into Attention Queue.
  for (const row of rows) {
    if (attentionIds.has(row.id)) continue;
    const diags = diagnosticsById.get(row.id);
    if (!diags) continue;
    const critical = diags.find((diag) => diag.severity === "critical");
    if (!critical) continue;
    attentionIds.add(row.id);
    counts.needs_follow_up += 1;
    attentionItems.unshift({
      id: `diag-${row.id}`,
      sessionId: row.id,
      agent: row.tool,
      state: "needs_follow_up",
      priority: "critical",
      title: row.titleLabel,
      nextAction:
        critical.kind === "tool_thrash"
          ? `Tool failing repeatedly (${critical.toolName ?? "tool"})`
          : "Critical session diagnostic",
      project: row.projectPath ?? null,
      since: row.updatedAt ?? now,
      lastActivity: row.updatedAt ?? now,
      durationMs: Math.max(0, now - (row.updatedAt ?? now)),
      recentActions: [],
      hasPendingActions: false,
    });
  }

  const running = rows.filter((row) => row.status === "running");
  const projects = new Set(rows.map((row) => row.projectPath?.trim()).filter(
    (path) => path && !isUnknownProjectPath(path),
  ));

  return {
    all: rows,
    running,
    // The shared work-item ordering puts the highest priority first, then the oldest signal.
    attention: attentionItems.map((item) => byId.get(item.sessionId)!).filter(Boolean),
    attentionById: new Map(attentionItems.map((item) => [item.sessionId, item])),
    diagnosticsById,
    collisionsById: collisions,
    counts,
    projectCount: projects.size,
    runningAgentCount: new Set(running.map((row) => row.tool)).size,
  };
}

export type SessionDashboard = ReturnType<typeof buildSessionDashboard>;

export function searchSessionRows(rows: MonitorSessionRow[], query: string): MonitorSessionRow[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/);
  if (!terms[0]) return rows;
  return rows.filter((row) => {
    const text = [row.titleLabel, row.projectName, row.projectPath, row.tool, row.model, row.id]
      .filter(Boolean).join(" ").toLocaleLowerCase();
    return terms.every((term) => text.includes(term));
  });
}
