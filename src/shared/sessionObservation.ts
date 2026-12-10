import type { ActivityItem, SessionRecord } from "./sessionTypes";

export const RUNNING_QUIET_STALL_MS = 3 * 60_000;
export const RECENT_COMPLETED_WINDOW_MS = 2 * 60 * 60_000;
export const POPOVER_RECENT_COMPLETED_WINDOW_MS = 30 * 60_000;

const FOLDED_BADGE_PATTERN = /^\[(Team:[^\]]+|Subagent(?::[^\]]+)?)\]\s*/;

export type AgentFilterFacet = {
  tool: string;
  total: number;
  running: number;
  attention: number;
};

export type RunningHeartbeat = {
  quietMs: number;
  isStalled: boolean;
};

export function countSessionSubagents(items: ActivityItem[] | undefined): number {
  if (!items || items.length === 0) return 0;
  const ids = new Set<string>();
  for (const item of items) {
    const sub = item.meta?.subagent;
    if (sub && typeof sub === "object" && !Array.isArray(sub)) {
      const record = sub as Record<string, unknown>;
      const id = typeof record.id === "string" && record.id.trim() ? record.id.trim() : item.id;
      ids.add(`sub:${id}`);
      continue;
    }
    if (item.kind === "tool" && item.toolPhase === "call") {
      const name = (item.toolName ?? item.title ?? "").trim().toLowerCase();
      if (name === "invoke_subagent" || name === "agent" || name === "task" || name === "dispatch_agent") {
        const callId = typeof item.meta?.callId === "string" ? item.meta.callId : item.id;
        ids.add(`call:${callId}`);
        continue;
      }
    }
    const badge = FOLDED_BADGE_PATTERN.exec(item.title);
    if (badge) {
      ids.add(`badge:${badge[1]}`);
    }
  }
  return ids.size;
}

export function computeRunningHeartbeat(
  session: Pick<SessionRecord, "status" | "updatedAt">,
  now: number,
  thresholdMs = RUNNING_QUIET_STALL_MS,
): RunningHeartbeat | null {
  if (session.status !== "running") return null;
  const quietMs = Math.max(0, now - session.updatedAt);
  return {
    quietMs,
    isStalled: quietMs >= thresholdMs,
  };
}

export function buildAgentFilterFacets(
  rows: ReadonlyArray<Pick<SessionRecord, "id" | "tool" | "status">>,
  attentionIds: ReadonlySet<string>,
): AgentFilterFacet[] {
  const byTool = new Map<string, AgentFilterFacet>();
  for (const row of rows) {
    const key = row.tool.trim().toLowerCase() || "unknown";
    const existing = byTool.get(key) ?? { tool: key, total: 0, running: 0, attention: 0 };
    existing.total += 1;
    if (row.status === "running") existing.running += 1;
    if (attentionIds.has(row.id)) existing.attention += 1;
    byTool.set(key, existing);
  }
  return Array.from(byTool.values()).sort(
    (a, b) =>
      b.running - a.running ||
      b.attention - a.attention ||
      b.total - a.total ||
      a.tool.localeCompare(b.tool),
  );
}

export function selectRecentCompletedSessions<T extends Pick<SessionRecord, "id" | "status" | "updatedAt">>(
  rows: readonly T[],
  now: number,
  options?: {
    windowMs?: number;
    limit?: number;
    excludeIds?: ReadonlySet<string>;
  },
): T[] {
  const windowMs = options?.windowMs ?? RECENT_COMPLETED_WINDOW_MS;
  const limit = options?.limit ?? 12;
  const excludeIds = options?.excludeIds;
  return rows
    .filter(
      (row) =>
        (row.status === "completed" || row.status === "idle") &&
        now - row.updatedAt <= windowMs &&
        !excludeIds?.has(row.id),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit);
}
