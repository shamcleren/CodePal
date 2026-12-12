import type { SessionRecord } from "../shared/sessionTypes";
import type { ResolvedLocale } from "../shared/i18nTypes";
import type { MonitorSessionRow } from "./monitorSession";
import { sessionRecordToRow } from "./sessionRows";

function sessionAttentionRank(session: MonitorSessionRow): number {
  if (session.status === "waiting") {
    return 0;
  }
  if (session.pendingCount > 0) {
    return 1;
  }
  if (session.status === "running") {
    return 2;
  }
  return 3;
}

export function compareMonitorSessionRows(a: MonitorSessionRow, b: MonitorSessionRow): number {
  const aAttentionRank = sessionAttentionRank(a);
  const bAttentionRank = sessionAttentionRank(b);
  if (aAttentionRank !== bAttentionRank) {
    return aAttentionRank - bAttentionRank;
  }
  const aUserTs = a.lastUserMessageAt ?? a.updatedAt;
  const bUserTs = b.lastUserMessageAt ?? b.updatedAt;
  if (aUserTs !== bUserTs) {
    return bUserTs - aUserTs;
  }
  if (a.updatedAt !== b.updatedAt) {
    return b.updatedAt - a.updatedAt;
  }
  return a.id.localeCompare(b.id);
}

export function rowsFromSessions(
  sessions: SessionRecord[],
  locale: ResolvedLocale = "en",
): MonitorSessionRow[] {
  return sessions.map((session) => sessionRecordToRow(session, locale)).sort(compareMonitorSessionRows);
}

function sameStringArray(a: string[] | undefined, b: string[] | undefined): boolean {
  const left = a?.length ? a : undefined;
  const right = b?.length ? b : undefined;
  if (left === right) {
    return true;
  }
  if (!left || !right) {
    return !left && !right;
  }
  if (left.length !== right.length) {
    return false;
  }
  return left.every((value, index) => value === right[index]);
}

function sameActivityItems(
  a: SessionRecord["activityItems"],
  b: SessionRecord["activityItems"],
): boolean {
  const left = a?.length ? a : undefined;
  const right = b?.length ? b : undefined;
  if (left === right) {
    return true;
  }
  if (!left || !right) {
    return !left && !right;
  }
  if (left.length !== right.length) {
    return false;
  }
  return left.every((item, index) => {
    const other = right[index];
    if (!other) {
      return false;
    }
    return (
      item.id === other.id &&
      item.kind === other.kind &&
      item.source === other.source &&
      item.title === other.title &&
      item.body === other.body &&
      item.timestamp === other.timestamp &&
      item.tone === other.tone &&
      item.toolName === other.toolName &&
      item.toolPhase === other.toolPhase &&
      JSON.stringify(item.meta ?? null) === JSON.stringify(other.meta ?? null)
    );
  });
}

function samePendingActions(
  a: SessionRecord["pendingActions"],
  b: SessionRecord["pendingActions"],
): boolean {
  const left = a?.length ? a : undefined;
  const right = b?.length ? b : undefined;
  if (left === right) {
    return true;
  }
  if (!left || !right) {
    return !left && !right;
  }
  if (left.length !== right.length) {
    return false;
  }
  return left.every((item, index) => {
    const other = right[index];
    if (!other) {
      return false;
    }
    return (
      item.id === other.id &&
      item.type === other.type &&
      item.title === other.title &&
      sameStringArray(item.options, other.options)
    );
  });
}

function sessionMatchesRow(row: MonitorSessionRow, session: SessionRecord): boolean {
  return (
    row.id === session.id &&
    row.tool === session.tool &&
    row.status === session.status &&
    row.updatedAt === session.updatedAt &&
    row.firstUserPrompt === session.firstUserPrompt &&
    row.startedAt === session.startedAt &&
    row.latestRunningStartedAt === session.latestRunningStartedAt &&
    row.latestRunningDurationMs === session.latestRunningDurationMs &&
    row.sessionDurationMs === session.sessionDurationMs &&
    row.modelSource === session.modelSource &&
    row.title === session.title &&
    row.task === session.task &&
    row.model === session.model &&
    JSON.stringify(row.terminalContext) === JSON.stringify(session.terminalContext) &&
    row.projectPath === session.projectPath &&
    row.projectName === session.projectName &&
    JSON.stringify(row.externalApproval) === JSON.stringify(session.externalApproval) &&
    JSON.stringify(row.actionLog) === JSON.stringify(session.actionLog) &&
    row.lastUserMessageAt === session.lastUserMessageAt &&
    row.outcome === session.outcome &&
    sameActivityItems(row.activityItems, session.activityItems) &&
    sameStringArray(row.activities, session.activities) &&
    samePendingActions(row.pendingActions, session.pendingActions)
  );
}

export function reconcileRows(
  currentRows: MonitorSessionRow[],
  sessions: SessionRecord[],
  locale: ResolvedLocale = "en",
): MonitorSessionRow[] {
  const currentById = new Map(currentRows.map((row) => [row.id, row]));
  const next = sessions
    .map((session) => {
      const existing = currentById.get(session.id);
      return existing && sessionMatchesRow(existing, session)
        ? existing
        : sessionRecordToRow(session, locale);
    })
    .sort(compareMonitorSessionRows);
  return next.length === currentRows.length && next.every((row, index) => row === currentRows[index])
    ? currentRows : next;
}

export function hydrateRowsIfEmpty(
  currentRows: MonitorSessionRow[],
  sessions: SessionRecord[],
  locale: ResolvedLocale = "en",
): MonitorSessionRow[] {
  return currentRows.length === 0 ? rowsFromSessions(sessions, locale) : currentRows;
}
