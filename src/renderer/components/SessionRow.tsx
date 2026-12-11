import { forwardRef, memo, useState } from "react";
import antigravityAppIcon from "../assets/antigravity-app-icon.png?no-inline";
import claudeAppIcon from "../assets/claude-app-icon.png";
import codebuddyAppIcon from "../assets/codebuddy-app-icon.png";
import codexAppIcon from "../assets/codex-app-icon.png";
import cursorAppIcon from "../assets/cursor-app-icon.png";
import jetbrainsAppIcon from "../assets/jetbrains-app-icon.png";
import pycharmAppIcon from "../assets/pycharm-app-icon.png";
import { formatSessionDuration } from "../../shared/sessionTiming";
import { computeRunningHeartbeat, countSessionSubagents } from "../../shared/sessionObservation";
import type { ProjectGitStatus } from "../../shared/gitContextTypes";
import type { SessionDiagnostic } from "../../shared/sessionDiagnostics";
import type { WorkItem } from "../../shared/workItems";
import { useI18n } from "../i18n";
import type { MonitorSessionRow } from "../monitorSession";
import { toolDisplay } from "../agentDisplay";
import { formatUsageCost } from "../usageFormat";
import { SessionHistoryTimeline } from "./SessionHistoryTimeline";

function ToolGlyph({ tool }: { tool: string }) {
  if (tool === "antigravity") {
    return <img src={antigravityAppIcon} alt="" aria-hidden="true" className="tool-icon__img" />;
  }

  if (tool === "codex") {
    return (
      <img src={codexAppIcon} alt="" aria-hidden="true" className="tool-icon__img" />
    );
  }

  if (tool === "claude" || tool === "qoder" || tool === "qwen" || tool === "factory") {
    return (
      <img src={claudeAppIcon} alt="" aria-hidden="true" className="tool-icon__img" />
    );
  }

  if (tool === "cursor") {
    return (
      <img src={cursorAppIcon} alt="" aria-hidden="true" className="tool-icon__img" />
    );
  }

  if (tool === "codebuddy") {
    return (
      <img src={codebuddyAppIcon} alt="" aria-hidden="true" className="tool-icon__img" />
    );
  }

  if (tool === "goland" || tool === "jetbrains") {
    return (
      <img src={jetbrainsAppIcon} alt="" aria-hidden="true" className="tool-icon__img" />
    );
  }

  if (tool === "pycharm") {
    return (
      <img src={pycharmAppIcon} alt="" aria-hidden="true" className="tool-icon__img" />
    );
  }

  return (
    <span className="tool-icon__fallback" aria-hidden="true">
      {tool.slice(0, 2).toUpperCase()}
    </span>
  );
}

function attentionReason(item: WorkItem, session: MonitorSessionRow, { locale, t }: ReturnType<typeof useI18n>): string {
  if (item.state === "failed") return t("dashboard.reason.failed");
  if (item.state === "needs_follow_up") {
    return t("dashboard.reason.quiet", { duration: formatSessionDuration(item.durationMs, locale) });
  }
  if (session.externalApproval) return session.externalApproval.title.trim() || t("dashboard.reason.approval");
  return session.pendingActions?.[0]?.title.trim() || t(session.pendingCount ? "dashboard.reason.pending" : "dashboard.reason.waiting");
}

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
  attentionItem?: WorkItem;
  diagnostics?: SessionDiagnostic[];
  gitStatus?: ProjectGitStatus;
  historyVersion?: number;
  expanded: boolean;
  defaultShowRawLog?: boolean;
  deemphasized: boolean;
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
    case "context_cliff":
      return null;
  }
}

function contextPercentTone(percent: number): "normal" | "notice" | "warning" | "danger" {
  if (percent >= 95) return "danger";
  if (percent >= 85) return "warning";
  if (percent >= 70) return "notice";
  return "normal";
}

export const SessionRow = memo(forwardRef<HTMLElement, SessionRowProps>(function SessionRow({
  session,
  projectLabel,
  attentionItem,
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
  const [hasEverExpanded, setHasEverExpanded] = useState(expanded);
  if (expanded && !hasEverExpanded) {
    setHasEverExpanded(true);
  }

  const i18n = useI18n();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [jumping, setJumping] = useState(false);
  const [jumpFailed, setJumpFailed] = useState(false);
  const meta = toolDisplay(session.tool);
  const stateLabel = i18n.t(`session.state.${session.status}`);
  const reason = attentionItem ? attentionReason(attentionItem, session, i18n) : undefined;
  const showCollapsedSummary =
    normalizeComparableText(session.collapsedSummary) !== normalizeComparableText(session.titleLabel);
  const visibleDiagnostics = (diagnostics ?? [])
    .map((diag) => ({ diag, label: formatDiagnosticPill(diag, i18n) }))
    .filter((entry): entry is { diag: SessionDiagnostic; label: string } => Boolean(entry.label))
    .slice(0, 2);
  const subagentCount = countSessionSubagents(session.activityItems);
  const heartbeat = computeRunningHeartbeat(session, now ?? Date.now());
  const canQuickJump =
    session.capabilities?.jump.support === "supported" ||
    session.capabilities?.jump.support === "best_effort";

  async function handleQuickJump() {
    if (jumping) return;
    setJumping(true);
    setJumpFailed(false);
    try {
      const result = await window.codepal.executeSessionAction(session.id, "jump");
      if (!result?.ok) {
        setJumpFailed(true);
        window.setTimeout(() => setJumpFailed(false), 2500);
      }
    } catch {
      setJumpFailed(true);
      window.setTimeout(() => setJumpFailed(false), 2500);
    } finally {
      setJumping(false);
    }
  }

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
              {gitStatus?.isGitRepo && gitStatus.branch ? (
                <span
                  className={`session-row__branch ${gitStatus.dirtyCount > 0 ? "session-row__branch--dirty" : ""}`}
                  title={[
                    gitStatus.isWorktree ? `worktree: ${gitStatus.branch}` : `branch: ${gitStatus.branch}`,
                    gitStatus.dirtyCount > 0 ? `${gitStatus.dirtyCount} uncommitted changes` : undefined,
                  ].filter(Boolean).join(" · ")}
                >
                  {gitStatus.branch}
                </span>
              ) : null}
              {reason ? <span className={`session-row__reason session-row__reason--${attentionItem?.state}`}>{reason}</span> : showCollapsedSummary ? (
                <span className="session-row__summary-text">{session.collapsedSummary}</span>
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
              {heartbeat?.isStalled ? (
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
            {(session.durationLabel || typeof contextPercent === "number") && <span className="session-row__stats">
              {session.durationLabel && <span className="session-row__meta-item">{session.durationLabel}</span>}
              {typeof contextPercent === "number" ? (
                <span
                  className={[
                    "session-row__meta-item",
                    "session-row__meta-item--context",
                    `session-row__meta-item--context-${contextPercentTone(contextPercent)}`,
                  ].join(" ")}
                >
                  {i18n.t("session.meta.context", { percent: contextPercent })}
                </span>
              ) : null}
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
          {canQuickJump ? (
            <button
              type="button"
              className={`session-row__quick-jump${
                session.status === "running" || session.status === "waiting" || session.status === "error"
                  ? " session-row__quick-jump--active"
                  : ""
              }${jumpFailed ? " session-row__quick-jump--error" : ""}`}
              title={
                jumpFailed
                  ? i18n.t("actionBar.error")
                  : i18n.t("session.observe.quickJump", { tool: meta.label })
              }
              aria-label={i18n.t("session.observe.quickJump", { tool: meta.label })}
              disabled={jumping}
              onClick={(e) => {
                e.stopPropagation();
                void handleQuickJump();
              }}
            >
              {jumpFailed ? "!" : "↗"}
            </button>
          ) : null}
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
      {hasEverExpanded ? (
        <SessionHistoryTimeline
          key={`${session.id}:${historyVersion}`}
          session={session}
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
