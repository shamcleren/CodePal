import { memo, useMemo, useState } from "react";
import type { ProjectGitStatus } from "../../shared/gitContextTypes";
import { computeRunningHeartbeat, countSessionSubagents } from "../../shared/sessionObservation";
import { formatSessionDuration } from "../../shared/sessionTiming";
import type { UsageOverview } from "../../shared/usageTypes";
import { toolDisplay } from "../agentDisplay";
import { describeAttention } from "../attentionLabels";
import { useI18n } from "../i18n";
import type { MonitorSessionRow } from "../monitorSession";
import { sessionProjectKey } from "../projectGroups";
import type { SessionAttentionReason } from "../../shared/sessionAttention";
import { sessionBoardLanes, type SessionDashboard, type SessionFilter } from "../sessionDashboard";
import { SessionHistoryTimeline, type SessionHistoryTimelineProps } from "./SessionHistoryTimeline";
import { GitBranch, SessionContext, SessionJump, useSessionClock, useSessionContexts } from "./SessionIndicators";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { ToolGlyph } from "./ToolGlyph";

type SessionBoardProps = {
  rows: MonitorSessionRow[];
  dashboard: SessionDashboard;
  filter: SessionFilter;
  searching: boolean;
  gitStatusByProject: Readonly<Record<string, ProjectGitStatus>>;
  usageOverview: UsageOverview | null;
  historyVersion: number;
  onRespond: SessionHistoryTimelineProps["onRespond"];
};

function BoardDetail({ onDismiss, ...props }: SessionHistoryTimelineProps & { onDismiss: () => void }) {
  const { t } = useI18n();
  return (
    <WorkspaceDialog className="board-detail" label={props.session.titleLabel} onDismiss={onDismiss}>
      <header>
        <span className="tool-icon"><ToolGlyph tool={props.session.tool} /></span>
        <h3>{props.session.titleLabel}</h3>
        <button type="button" className="insight-close" aria-label={t("app.settings.close")} onClick={onDismiss} autoFocus>×</button>
      </header>
      <SessionHistoryTimeline {...props} />
    </WorkspaceDialog>
  );
}

const BoardCard = memo(function BoardCard({ session, reasons, gitStatus, context, now, onInspect }: {
  session: MonitorSessionRow;
  reasons?: SessionAttentionReason[];
  gitStatus?: ProjectGitStatus;
  context?: number;
  now: number;
  onInspect: (id: string) => void;
}) {
  const i18n = useI18n();
  const { t, locale } = i18n;
  const meta = toolDisplay(session.tool);
  const heartbeat = computeRunningHeartbeat(session, now);
  const subagents = useMemo(() => countSessionSubagents(session.activityItems), [session.activityItems]);
  const elapsed = session.status === "running" && typeof session.latestRunningStartedAt === "number"
    ? formatSessionDuration(now - session.latestRunningStartedAt, locale, { includeSeconds: true }) : undefined;
  const summary = session.collapsedSummary !== session.titleLabel ? session.collapsedSummary.trim() : null;
  const detail = reasons?.filter(({ kind }) => {
    if (!summary) return true;
    if (kind === "failed") return false;
    if (kind === "waiting") return session.externalApproval || session.pendingCount;
    return true;
  }).map((signal) => describeAttention(signal, session, i18n, now).reason).join(" · ");

  return (
    <article className={`session-board__card session-board__card--${session.status}`}>
      <div className="session-board__card-top">
        <span className="tool-icon"><ToolGlyph tool={meta.key} /></span>
        <span className="session-board__tool">{meta.label}</span>
        <span className={`state state-${session.status}`}>{t(`session.state.${session.status}`)}</span>
      </div>
      <button type="button" className="session-board__card-title" onClick={() => onInspect(session.id)}
        aria-haspopup="dialog" title={session.titleLabel}>{session.titleLabel}</button>
      {summary && <p className="session-board__card-summary">{summary}</p>}
      {detail && <p className="session-board__reason">{detail}</p>}
      <div className="session-board__project">
        {session.projectName && <span title={session.projectPath}>{session.projectName}</span>}
        <GitBranch status={gitStatus} />
      </div>
      <div className="session-board__metrics">
        <span title={session.updatedLabel}>{elapsed ?? session.updatedLabel}</span>
        <SessionContext percent={context} />
        {subagents > 0 && <span className="session-row__subagent-pill">{t("session.observe.subagents", { count: subagents })}</span>}
        {heartbeat?.isStalled && !reasons && <span className="session-row__stall-pill">
          {t("session.observe.quietStall", { duration: formatSessionDuration(heartbeat.quietMs, locale) })}
        </span>}
      </div>
      <div className="session-board__actions">
        <button type="button" onClick={() => onInspect(session.id)} aria-haspopup="dialog">
          {t("session.observe.board.inspect")} <span aria-hidden="true">›</span>
        </button>
        <SessionJump session={session} board />
      </div>
    </article>
  );
});

export function SessionBoard({
  rows, dashboard, filter, searching, gitStatusByProject, usageOverview, historyVersion, onRespond,
}: SessionBoardProps) {
  const { t } = useI18n();
  const now = useSessionClock(rows);
  const [inspectedId, setInspectedId] = useState<string>();
  const [showOlder, setShowOlder] = useState(false);
  const selected = inspectedId && dashboard.all.find((row) => row.id === inspectedId);
  const contexts = useSessionContexts(usageOverview);
  const lanes = useMemo(() => sessionBoardLanes(dashboard, rows, filter), [dashboard, rows, filter]);
  const gitStatus = (session: MonitorSessionRow) => gitStatusByProject[sessionProjectKey(session.projectPath)];

  function card(session: MonitorSessionRow) {
    return (
      <BoardCard key={session.id} session={session} gitStatus={gitStatus(session)}
        reasons={dashboard.attentionById.get(session.id)} context={contexts.get(session.id)}
        now={session.status === "running" ? now : dashboard.now} onInspect={setInspectedId} />
    );
  }

  return (
    <section className="session-board" aria-label={t("session.observe.viewBoard")} data-filter={filter}>
      {lanes.map(({ key, items, more }) => (
        <section key={key} className={`session-board__lane session-board__lane--${key}`}>
          <header className="session-board__lane-head">
            <h3>{!items.length && more.length ? t("session.observe.board.more") : t(`session.observe.board.${key}`)}</h3>
            <span>{items.length || more.length}</span>
          </header>
          {!items.length && !more.length && <div className="session-board__empty">{t("session.observe.board.emptyLane")}</div>}
          <div className="session-board__cards">
            {items.map(card)}
            {more.length > 0 && items.length > 0 && (
              <details className="session-board__more" open={searching || showOlder}
                onToggle={(event) => { if (!searching) setShowOlder(event.currentTarget.open); }}>
                <summary>{t("session.observe.board.more")} · {more.length}</summary>
                {(showOlder || searching) && more.map(card)}
              </details>
            )}
            {!items.length && more.map(card)}
          </div>
        </section>
      ))}
      {selected && (
        <BoardDetail key={`${selected.id}:${historyVersion}`} session={selected} expanded
          attentionReasons={dashboard.attentionById.get(selected.id)}
          onDismiss={() => setInspectedId(undefined)} onRespond={onRespond}
          contextPercent={contexts.get(selected.id)} gitBranch={gitStatus(selected)?.branch}
          gitDirtyFiles={gitStatus(selected)?.dirtyFiles} />
      )}
    </section>
  );
}
