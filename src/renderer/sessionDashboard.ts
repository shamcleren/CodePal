import { isUnknownProjectPath } from "../shared/projectAttribution";
import { sessionAttention } from "../shared/sessionAttention";
import { buildAgentFilterFacets, selectRecentCompletedSessions } from "../shared/sessionObservation";
import type { UsageOverview } from "../shared/usageTypes";
import { sessionProjectKey } from "./projectGroups";
import type { MonitorSessionRow } from "./monitorSession";

export type SessionFilter = "all" | "running" | "attention";

// Every diagnostic is a flat set of scalar fields. Keep the committed references
// for unaffected rows, including when peers in the same workspace send updates.
export function reuseSignals<T extends object>(
  next: Map<string, T[]>, previous?: ReadonlyMap<string, T[]>,
) {
  if (!previous) return;
  for (const [id, signals] of next) {
    const prior = previous.get(id);
    if (prior?.length === signals.length && signals.every((signal, index) => {
      const other = prior[index];
      const keys = Object.keys(signal) as (keyof T)[];
      return keys.length === Object.keys(other).length && keys.every((key) => signal[key] === other[key]);
    })) next.set(id, prior);
  }
}

export function buildSessionDashboard(rows: MonitorSessionRow[], now: number, usageOverview?: UsageOverview | null) {
  const usageBySession = new Map((usageOverview?.sessions ?? []).map((usage) => [usage.sessionId, usage]));
  const { attentionById, diagnosticsById } = sessionAttention(rows, usageBySession, now);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const counts = { failed: 0, waiting: 0, needs_follow_up: 0, diagnostic: 0 };
  for (const [primary] of attentionById.values()) {
    const kind = primary.kind;
    counts[kind === "failed" || kind === "waiting" || kind === "needs_follow_up" ? kind : "diagnostic"]++;
  }
  const running = rows.filter((row) => row.status === "running");
  const projects = new Set(rows.map((row) => sessionProjectKey(row.projectPath)).filter((key) => !isUnknownProjectPath(key)));

  return {
    now,
    all: rows,
    agents: buildAgentFilterFacets(rows, new Set(attentionById.keys())),
    running,
    attention: [...attentionById.keys()].map((id) => byId.get(id)!),
    attentionById,
    diagnosticsById,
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
    const text = [row.titleLabel, row.projectName, row.projectPath, row.tool, row.model, row.id, row.collapsedSummary]
      .filter(Boolean).join(" ").toLocaleLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

export function selectSessionResults(
  dashboard: SessionDashboard,
  filter: SessionFilter,
  query: string,
  tool: string | null,
) {
  const matches = searchSessionRows(dashboard[filter], query);
  const selectedTool = dashboard.agents.some((facet) => facet.tool === tool) ? tool : null;
  const counts = new Map<string, number>();
  const rows = matches.filter((row) => {
    const key = row.tool.trim().toLowerCase() || "unknown";
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return !selectedTool || key === selectedTool;
  });
  const tools = dashboard.agents.map(({ tool }) => ({ tool, total: counts.get(tool) ?? 0 }))
    .filter((facet) => facet.total || facet.tool === selectedTool);
  return { tools, selectedTool, total: matches.length, rows };
}

/** Running sessions can also need attention. Show each card once, and honor explicit filters. */
export function sessionBoardLanes(
  dashboard: SessionDashboard,
  rows: MonitorSessionRow[],
  filter: SessionFilter,
) {
  if (filter !== "all") return [{ key: filter, items: rows, more: [] }];
  const matches = new Set(rows.map((row) => row.id));
  const other = rows.filter((row) => !dashboard.attentionById.has(row.id) && row.status !== "running");
  const recent = selectRecentCompletedSessions(other, dashboard.now);
  const shown = new Set(recent.map((row) => row.id));
  return [
    { key: "attention", items: dashboard.attention.filter((row) => matches.has(row.id)), more: [] },
    { key: "running", items: rows.filter((row) => row.status === "running" && !dashboard.attentionById.has(row.id)), more: [] },
    { key: "recentDone", items: recent, more: other.filter((row) => !shown.has(row.id)) },
  ] as const;
}
