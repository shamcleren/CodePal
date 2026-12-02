import { isUnknownProjectPath } from "../shared/projectAttribution";
import { deriveWorkItems, isAttentionItem } from "../shared/workItems";
import type { MonitorSessionRow } from "./monitorSession";

export type SessionFilter = "all" | "running" | "attention";

export function buildSessionDashboard(rows: MonitorSessionRow[], now: number) {
  const work = deriveWorkItems(rows, now);
  const attentionItems = work.items.filter(isAttentionItem);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const running = rows.filter((row) => row.status === "running");
  const projects = new Set(rows.map((row) => row.projectPath?.trim()).filter(
    (path) => path && !isUnknownProjectPath(path),
  ));

  return {
    all: rows,
    running,
    // The shared work-item ordering puts the highest priority first, then the oldest signal.
    attention: attentionItems.map((item) => byId.get(item.sessionId)!),
    attentionById: new Map(attentionItems.map((item) => [item.sessionId, item])),
    counts: work.counts,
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
