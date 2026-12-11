import { useEffect, useMemo, useState } from "react";
import type { ProjectGitStatus } from "../../shared/gitContextTypes";
import {
  computeRunningHeartbeat,
  countSessionSubagents,
  selectRecentCompletedSessions,
} from "../../shared/sessionObservation";
import { formatSessionDuration } from "../../shared/sessionTiming";
import type { UsageOverview } from "../../shared/usageTypes";
import type { WorkItem } from "../../shared/workItems";
import { toolDisplay } from "../agentDisplay";
import { useI18n } from "../i18n";
import type { MonitorSessionRow } from "../monitorSession";

type SessionBoardProps = {
  rows: MonitorSessionRow[];
  attentionRows: MonitorSessionRow[];
  runningRows: MonitorSessionRow[];
  attentionById: ReadonlyMap<string, WorkItem>;
  gitStatusByProject?: Readonly<Record<string, ProjectGitStatus>>;
  usageOverview?: UsageOverview | null;
  onInspectSession: (sessionId: string) => void;
};

type LaneKey = "running" | "attention" | "recentDone";

export function SessionBoard({
  rows,
  attentionRows,
  runningRows,
  attentionById,
  gitStatusByProject,
  usageOverview,
  onInspectSession,
}: SessionBoardProps) {
  const { t, locale } = useI18n();
  const [now, setNow] = useState(() => Date.now());
  const [jumpingId, setJumpingId] = useState<string | null>(null);
  const [failedJumpId, setFailedJumpId] = useState<string | null>(null);

  useEffect(() => {
    if (runningRows.length === 0) return undefined;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, [runningRows.length]);

  const contextBySession = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of usageOverview?.sessions ?? []) {
      const pct = entry.context?.percent;
      if (typeof pct === "number" && Number.isFinite(pct)) {
        map.set(entry.sessionId, Math.max(0, Math.min(100, Math.round(pct))));
      }
    }
    return map;
  }, [usageOverview]);

  const attentionIds = useMemo(() => new Set(attentionRows.map((row) => row.id)), [attentionRows]);
  const runningOnly = useMemo(
    () => runningRows.filter((row) => !attentionIds.has(row.id)),
    [runningRows, attentionIds],
  );
  const recentDone = useMemo(
    () => selectRecentCompletedSessions(rows, now, { excludeIds: attentionIds, limit: 12 }),
    [rows, now, attentionIds],
  );

  const lanes: Array<{ key: LaneKey; items: MonitorSessionRow[] }> = [
    { key: "running", items: runningOnly },
    { key: "attention", items: attentionRows },
    { key: "recentDone", items: recentDone },
  ];

  async function handleJump(sessionId: string) {
    if (jumpingId) return;
    setJumpingId(sessionId);
    setFailedJumpId(null);
    try {
      const result = await window.codepal.executeSessionAction(sessionId, "jump");
      if (!result?.ok) {
        setFailedJumpId(sessionId);
        window.setTimeout(() => setFailedJumpId((cur) => (cur === sessionId ? null : cur)), 2500);
      }
    } catch {
      setFailedJumpId(sessionId);
      window.setTimeout(() => setFailedJumpId((cur) => (cur === sessionId ? null : cur)), 2500);
    } finally {
      setJumpingId(null);
    }
  }

  return (
    <section className="session-board" aria-label={t("session.observe.viewBoard")}>
      {lanes.map(({ key, items }) => (
        <div key={key} className={`session-board__lane session-board__lane--${key}`}>
          <header className="session-board__lane-head">
            <span className={`session-board__lane-dot session-board__lane-dot--${key}`} aria-hidden="true" />
            <h4 className="session-board__lane-title">{t(`session.observe.board.${key}`)}</h4>
            <span className="session-board__lane-count">{items.length}</span>
          </header>
          {items.length === 0 ? (
            <div className="session-board__empty">{t("session.observe.board.emptyLane")}</div>
          ) : (
            <div className="session-board__cards">
              {items.map((session) => {
                const meta = toolDisplay(session.tool);
                const normalizedPath = session.projectPath?.trim().replace(/\/+$/, "");
                const git = normalizedPath ? gitStatusByProject?.[normalizedPath] : undefined;
                const ctx = contextBySession.get(session.id);
                const subagents = countSessionSubagents(session.activityItems);
                const heartbeat = computeRunningHeartbeat(session, now);
                const workItem = attentionById.get(session.id);
                const canJump =
                  session.capabilities?.jump.support === "supported" ||
                  session.capabilities?.jump.support === "best_effort";
                const elapsed =
                  session.status === "running" && typeof session.latestRunningStartedAt === "number"
                    ? formatSessionDuration(now - session.latestRunningStartedAt, locale, { includeSeconds: true })
                    : session.durationLabel;

                return (
                  <article key={session.id} className={`session-board__card session-board__card--${session.status}`}>
                    <div className="session-board__card-top">
                      <span className={`session-board__tool tool-name tool-name--${meta.key}`}>{meta.label}</span>
                      {session.projectName ? (
                        <span className="session-board__project">{session.projectName}</span>
                      ) : null}
                      {git?.isGitRepo && git.branch ? (
                        <span className={`session-row__branch ${git.dirtyCount > 0 ? "session-row__branch--dirty" : ""}`}>
                          {git.branch}
                        </span>
                      ) : null}
                      <span className="session-board__time">{elapsed || session.updatedLabel}</span>
                    </div>

                    <button
                      type="button"
                      className="session-board__card-title"
                      onClick={() => onInspectSession(session.id)}
                      title={session.titleLabel}
                    >
                      {session.titleLabel}
                    </button>

                    {session.collapsedSummary && session.collapsedSummary !== session.titleLabel ? (
                      <p className="session-board__card-summary">{session.collapsedSummary}</p>
                    ) : null}

                    <div className="session-board__card-foot">
                      <div className="session-board__pills">
                        {workItem?.nextAction ? (
                          <span className="session-board__pill session-board__pill--warn">{workItem.nextAction}</span>
                        ) : null}
                        {subagents > 0 ? (
                          <span className="session-row__subagent-pill">
                            {t("session.observe.subagents", { count: subagents })}
                          </span>
                        ) : null}
                        {heartbeat?.isStalled ? (
                          <span className="session-row__stall-pill">
                            {t("session.observe.quietStall", {
                              duration: formatSessionDuration(heartbeat.quietMs, locale),
                            })}
                          </span>
                        ) : null}
                        {typeof ctx === "number" ? (
                          <span className="session-board__pill">{t("session.meta.context", { percent: ctx })}</span>
                        ) : null}
                      </div>
                      <div className="session-board__actions">
                        <button
                          type="button"
                          className="session-board__btn"
                          onClick={() => onInspectSession(session.id)}
                        >
                          {t("session.observe.board.inspect")}
                        </button>
                        {canJump ? (
                          <button
                            type="button"
                            className="session-board__btn session-board__btn--primary"
                            disabled={jumpingId === session.id}
                            title={
                              failedJumpId === session.id
                                ? t("actionBar.error")
                                : t("session.observe.quickJump", { tool: meta.label })
                            }
                            onClick={() => void handleJump(session.id)}
                          >
                            {failedJumpId === session.id ? `! ${t("actionBar.error")}` : `↗ ${t("actionBar.jump")}`}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
