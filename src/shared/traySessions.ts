import { detectWorkspaceCollisions, diagnoseSession, type SessionDiagnostic } from "./sessionDiagnostics";
import { POPOVER_RECENT_COMPLETED_WINDOW_MS, selectRecentCompletedSessions } from "./sessionObservation";
import type { SessionRecord } from "./sessionTypes";
import type { SessionUsage } from "./usageTypes";
import { deriveWorkItems, isAttentionItem, RUNNING_FOLLOW_UP_MS, type AttentionWorkState } from "./workItems";

type AttentionDiagnostic = SessionDiagnostic & { kind: Exclude<SessionDiagnostic["kind"], "cache_drop"> };

export type TrayAttentionReason = { kind: AttentionWorkState } | AttentionDiagnostic;

export type TraySessionSnapshot = {
  sessionCount: number;
  runningCount: number;
  attention: Array<{ session: SessionRecord; reasons: TrayAttentionReason[] }>;
  running: Array<{ session: SessionRecord; contextPercent?: number }>;
  recentDone: SessionRecord[];
};

export function buildTraySessionSnapshot(
  sessions: SessionRecord[],
  usageBySession: ReadonlyMap<string, SessionUsage>,
  now: number,
): { snapshot: TraySessionSnapshot; nextFollowUpAt: number } {
  const sessionsById = new Map(sessions.map((session) => [session.id, session]));
  const reasonsById = new Map<string, TrayAttentionReason[]>();
  for (const item of deriveWorkItems(sessions, now).items.filter(isAttentionItem)) {
    reasonsById.set(item.sessionId, [{ kind: item.state }]);
  }

  const collisions = detectWorkspaceCollisions(sessions);
  const running: TraySessionSnapshot["running"] = [];
  let runningCount = 0;
  let nextFollowUpAt = Infinity;
  for (const session of sessions) {
    const usage = usageBySession.get(session.id);
    const diagnostics = diagnoseSession(session, usage, { collision: collisions.get(session.id) }).filter(
      (diagnostic): diagnostic is AttentionDiagnostic =>
        diagnostic.kind !== "cache_drop" && (diagnostic.severity === "critical" || diagnostic.kind === "workspace_collision"),
    );
    if (diagnostics.length > 0) {
      reasonsById.set(session.id, [...(reasonsById.get(session.id) ?? []), ...diagnostics]);
    }

    if (session.status !== "running") continue;
    runningCount += 1;
    if (session.updatedAt && !session.externalApproval && !session.pendingActions?.length) {
      const followUpAt = session.updatedAt + RUNNING_FOLLOW_UP_MS + 1;
      if (followUpAt > now) nextFollowUpAt = Math.min(nextFollowUpAt, followUpAt);
    }
    if (reasonsById.has(session.id) || running.length >= 5) continue;
    const percent = usage?.context?.percent;
    running.push({
      session,
      contextPercent: typeof percent === "number" && Number.isFinite(percent)
        ? Math.max(0, Math.min(100, Math.round(percent)))
        : undefined,
    });
  }

  return {
    snapshot: {
      sessionCount: sessions.length,
      runningCount,
      attention: [...reasonsById].map(([id, reasons]) => ({ session: sessionsById.get(id)!, reasons })),
      running,
      recentDone: selectRecentCompletedSessions(sessions, now, {
        windowMs: POPOVER_RECENT_COMPLETED_WINDOW_MS,
        limit: 4,
        excludeIds: new Set(reasonsById.keys()),
      }),
    },
    nextFollowUpAt,
  };
}
