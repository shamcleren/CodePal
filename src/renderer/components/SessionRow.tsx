import { forwardRef, memo, useMemo, useState } from "react";
import { formatSessionDuration } from "../../shared/sessionTiming";
import { computeRunningHeartbeat, countSessionSubagents } from "../../shared/sessionObservation";
import type { ProjectGitStatus } from "../../shared/gitContextTypes";
import type { SessionDiagnostic } from "../../shared/sessionDiagnostics";
import type { SessionAttentionReason } from "../../shared/sessionAttention";
import { describeAttention } from "../attentionLabels";
import { GitBranch, SessionJump, SessionContext, SessionElapsed, useHeartbeatTime } from "./SessionIndicators";
import { ToolGlyph } from "./ToolGlyph";
import { useI18n } from "../i18n";
import type { MonitorSessionRow } from "../monitorSession";
import { toolDisplay } from "../agentDisplay";
import { formatUsageCost, formatUsageTokens } from "../usageFormat";
import { SessionHistoryTimeline } from "./SessionHistoryTimeline";

function normalizeComparableText(text: string): string {
  return text
    .replace(/^(Agent|User|Assistant)\s*:\s*/i, "")
    .replace(/^(Completed|Running|Waiting|Done|Idle|Offline|Error)\s*:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

type SessionRowProps = {
  session: MonitorSessionRow;
  projectLabel?: string;
  durationLabel?: string;
  attentionReasons?: SessionAttentionReason[];
  showBranch?: boolean;
  diagnostics?: SessionDiagnostic[];
  gitStatus?: ProjectGitStatus;
  historyVersion?: number;
  expanded: boolean;
  defaultShowRawLog?: boolean;
  deemphasized?: boolean;
  contextPercent?: number;
  now?: number;
  onToggleExpanded: (sessionId: string) => void;
  onRespond: (sessionId: string, actionId: string, option: string) => void;
};

function formatDiagnosticPill(
  diag: SessionDiagnostic,
  { locale, t }: ReturnType<typeof useI18n>,
): string | null {
  switch (diag.kind) {
    case "workspace_collision":
      return t("diag.workspaceCollision", { count: diag.peerCount ?? 2 });
    case "tool_thrash":
      return t("diag.toolThrash", {
        tool: diag.toolName ?? "tool",
        count: diag.errorCount ?? 3,
      });
    case "cache_drop":
      return t("diag.cacheDrop", { percent: diag.percent ?? 0 });
    case "cost_spike":
      return t("diag.costSpike", {
        cost: formatUsageCost(diag.costUsd ?? 0, { currency: "USD", locale }),
      });
    case "session_bloat":
      return t("diag.sessionBloat", {
        tokens: formatUsageTokens(diag.cachedInputTokens ?? 0, locale),
      });
    case "context_cliff":
      return null;
  }
}

export const SessionRow = memo(forwardRef<HTMLElement, SessionRowProps>(function SessionRow({
  session,
  projectLabel,
  durationLabel,
  attentionReasons,
  showBranch = true,
  diagnostics,
  gitStatus,
  historyVersion = 0,
  expanded,
  defaultShowRawLog,
  deemphasized,
  contextPercent,
  now,
  onToggleExpanded,
  onRespond,
}, ref) {
  const i18n = useI18n();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const meta = toolDisplay(session.tool);
  const stateLabel = i18n.t(`session.state.${session.status}`);
  const heartbeatTime = useHeartbeatTime(session.status === "running", now);
  const elapsed = session.status === "running" && typeof session.latestRunningStartedAt === "number";
  const duration = typeof session.latestRunningDurationMs === "number"
    ? formatSessionDuration(session.latestRunningDurationMs, i18n.locale, { includeSeconds: true }) : undefined;
  const durationText = durationLabel ?? (duration
    ? i18n.t("session.meta.runningDuration", { duration }) : session.durationLabel);
  const primary = attentionReasons?.[0];
  const reason = primary && (primary.kind === "waiting" || primary.kind === "failed" || primary.kind === "needs_follow_up")
    ? describeAttention(primary, session, i18n, heartbeatTime).reason : undefined;
  // A restored row can use the first prompt as its heading and the saved title as its subtitle.
  // Keep that identity visible when the briefing replaces the live message preview.
  const summary = normalizeComparableText(session.collapsedSummary);
  const showSummary = Boolean(summary) && summary !== normalizeComparableText(session.titleLabel)
    && (!expanded || [session.title, session.task].some((value) => value && summary === normalizeComparableText(value)));
  const visibleDiagnostics = (diagnostics ?? [])
    .map((diag) => ({ diag, label: formatDiagnosticPill(diag, i18n) }))
    .filter((entry): entry is { diag: SessionDiagnostic; label: string } => Boolean(entry.label))
    .slice(0, 2);
  const subagentCount = useMemo(() => countSessionSubagents(session.activityItems), [session.activityItems]);
  const heartbeat = computeRunningHeartbeat(session, heartbeatTime);
  async function handleConfirmDelete() {
    if (deleting) return;
    setDeleting(true);
    try {
      await window.codepal.deleteSession(session.id);
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  }

  return (
    <article
      ref={ref}
      data-attention={attentionReasons?.length ? true : undefined}
      className={`session-row session-row--${session.status} ${expanded ? "session-row--expanded" : ""} ${
        deemphasized ? "session-row--backgrounded" : ""
      }`}
    >
      <button
        type="button"
        className="session-row__summary"
        aria-label={`${session.titleLabel} · ${meta.label} · ${stateLabel}`}
        aria-expanded={expanded}
        onClick={() => onToggleExpanded(session.id)}
      >
        <span className={`tool-icon tool-icon--${meta.key}`} title={meta.label}>
          <ToolGlyph tool={meta.key} />
        </span>
        <span className="session-row__main">
          <span className="session-row__content">
            <span className="session-row__topline">
              <span className="session-row__headline">
                <span className="session-row__title" title={session.titleLabel}>
                  {session.titleLabel}
                </span>
              </span>
            </span>
            <span className="session-row__meta">
              {session.model ? (
                <span className="session-row__model-name" title={`${meta.label} · ${session.model}`}>
                  {session.model}
                </span>
              ) : (
                <span className={`tool-name tool-name--${meta.key}`}>{meta.label}</span>
              )}
              {projectLabel && <span className="session-row__project-name">{projectLabel}</span>}
              {showBranch && <GitBranch status={gitStatus} />}
              {!expanded && reason && (!showSummary || session.externalApproval || session.pendingCount || primary?.kind === "needs_follow_up") ? (
                <span className={`session-row__reason session-row__reason--${primary?.kind}`} title={reason}>{reason}</span>
              ) : showSummary ? (
                <span className="session-row__summary-text" title={session.collapsedSummary}>{session.collapsedSummary}</span>
              ) : null}
              {session.pendingCount > 0 ? (
                <span className="session-row__pending">
                  {i18n.t("session.pending", { count: session.pendingCount })}
                </span>
              ) : null}
              {visibleDiagnostics.map(({ diag, label }) => (
                <span
                  key={diag.kind}
                  className={`session-row__diag session-row__diag--${diag.severity}`}
                  title={label}
                >
                  {label}
                </span>
              ))}
              {subagentCount > 0 ? (
                <span className="session-row__subagent-pill">
                  {i18n.t("session.observe.subagents", { count: subagentCount })}
                </span>
              ) : null}
              {heartbeat?.isStalled && primary?.kind !== "needs_follow_up" ? (
                <span className="session-row__stall-pill">
                  {i18n.t("session.observe.quietStall", {
                    duration: formatSessionDuration(heartbeat.quietMs, i18n.locale),
                  })}
                </span>
              ) : null}
            </span>
          </span>
          <span className="session-row__rail">
            <span className="session-row__rail-top">
              <span className={`state state-${session.status}`}>{stateLabel}</span>
              <span className="session-row__time">{session.updatedLabel}</span>
            </span>
            {(elapsed || durationText || typeof contextPercent === "number") && <span className="session-row__stats">
              {(elapsed || durationText) && <span className="session-row__meta-item">
                {elapsed ? <SessionElapsed now={now} startedAt={session.latestRunningStartedAt!} fallback={session.durationLabel} /> : durationText}
              </span>}
              <SessionContext percent={contextPercent} />
            </span>}
          </span>
        </span>
      </button>
      {confirmDelete ? (
        <div className="session-row__delete-confirm">
          <span className="session-row__delete-confirm-text">{i18n.t("session.deleteConfirm")}</span>
          <button
            type="button"
            className="session-row__delete-btn session-row__delete-btn--yes"
            disabled={deleting}
            onClick={() => void handleConfirmDelete()}
          >
            {i18n.t("common.confirm")}
          </button>
          <button
            type="button"
            className="session-row__delete-btn session-row__delete-btn--no"
            onClick={() => setConfirmDelete(false)}
          >
            {i18n.t("common.cancel")}
          </button>
        </div>
      ) : (
        <>
          <SessionJump session={session} />
          <button
            type="button"
            className="session-row__delete-trigger"
            title={i18n.t("session.delete")}
            onClick={(e) => {
              e.stopPropagation();
              setConfirmDelete(true);
            }}
          >
            ×
          </button>
        </>
      )}
      {expanded ? (
        <SessionHistoryTimeline
          key={`${session.id}:${historyVersion}`}
          session={session}
          attentionReasons={attentionReasons}
          contextPercent={contextPercent}
          gitBranch={gitStatus?.branch}
          gitDirtyFiles={gitStatus?.dirtyFiles}
          expanded={expanded}
          defaultShowRawLog={defaultShowRawLog}
          onRespond={onRespond}
        />
      ) : null}
    </article>
  );
}));
