import { detectWorkspaceCollisions, diagnoseSession, type SessionDiagnostic } from "./sessionDiagnostics";
import type { SessionRecord } from "./sessionTypes";
import type { SessionUsage } from "./usageTypes";
import { deriveWorkItems, isAttentionItem, type AttentionWorkState } from "./workItems";

type AttentionDiagnostic = SessionDiagnostic & { kind: Exclude<SessionDiagnostic["kind"], "cache_drop"> };

export type SessionAttentionReason = { kind: AttentionWorkState } | AttentionDiagnostic;

/** Count each session once, retaining every cause for the workspace and menu bar. */
export function sessionAttention(
  sessions: SessionRecord[],
  usageBySession: ReadonlyMap<string, SessionUsage>,
  now: number,
) {
  const reasonsById = new Map<string, SessionAttentionReason[]>();
  const diagnosticsById = new Map<string, SessionDiagnostic[]>();
  const priorities = new Map<string, number>();
  const priority = { critical: 0, high: 1, medium: 2, low: 3 };
  for (const item of deriveWorkItems(sessions, now).items.filter(isAttentionItem)) {
    reasonsById.set(item.sessionId, [{ kind: item.state }]);
    priorities.set(item.sessionId, priority[item.priority]);
  }

  const collisions = detectWorkspaceCollisions(sessions);
  for (const session of sessions) {
    const diagnostics = diagnoseSession(session, usageBySession.get(session.id), { collision: collisions.get(session.id) });
    if (!diagnostics.length) continue;
    diagnosticsById.set(session.id, diagnostics);
    const alerts = diagnostics.filter((diag): diag is AttentionDiagnostic =>
      diag.kind !== "cache_drop" && (diag.severity === "critical" || diag.kind === "workspace_collision"));
    if (!alerts.length) continue;
    reasonsById.set(session.id, [...(reasonsById.get(session.id) ?? []), ...alerts]);
    const level = alerts.some((diag) => diag.severity === "critical") ? priority.critical : priority.medium;
    priorities.set(session.id, Math.min(level, priorities.get(session.id) ?? level));
  }

  const ordered = [...reasonsById].sort(([a], [b]) => priorities.get(a)! - priorities.get(b)!);
  return { attentionById: new Map(ordered), diagnosticsById };
}
