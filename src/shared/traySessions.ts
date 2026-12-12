import { sessionAttention, type SessionAttentionReason } from "./sessionAttention";
import { sessionContextPercent } from "./sessionDiagnostics";
import { POPOVER_RECENT_COMPLETED_WINDOW_MS, selectRecentCompletedSessions } from "./sessionObservation";
import type { SessionRecord } from "./sessionTypes";
import type { SessionUsage } from "./usageTypes";
import { RUNNING_FOLLOW_UP_MS } from "./workItems";

export type TrayAttentionReason = SessionAttentionReason;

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
  const { attentionById: reasonsById } = sessionAttention(sessions, usageBySession, now);
  const running: TraySessionSnapshot["running"] = [];
  let runningCount = 0;
  let nextFollowUpAt = Infinity;
  for (const session of sessions) {
    if (session.status !== "running") continue;
    runningCount += 1;
    if (session.updatedAt && !session.externalApproval && !session.pendingActions?.length) {
      const followUpAt = session.updatedAt + RUNNING_FOLLOW_UP_MS + 1;
      if (followUpAt > now) nextFollowUpAt = Math.min(nextFollowUpAt, followUpAt);
    }
    if (reasonsById.has(session.id) || running.length >= 5) continue;
    running.push({ session, contextPercent: sessionContextPercent(usageBySession.get(session.id)?.context) });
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
