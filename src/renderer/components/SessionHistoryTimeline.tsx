import { useEffect, useMemo, useRef, useState } from "react";
import type { ActivityItem } from "../../shared/sessionTypes";
import { canUseSessionReply } from "../../shared/sessionTypes";
import { buildCrossAgentHandoffPack } from "../../shared/handoffPack";
import { mergeBriefingItems } from "../../shared/sessionBriefing";
import type { SessionAttentionReason } from "../../shared/sessionAttention";
import { SessionFooterUsageStats, summarizeSessionFooterUsage } from "./SessionFooterUsage";
import { SessionBriefingPanel } from "./SessionBriefingPanel";
import type { SessionTokenUsageResult } from "../../shared/usageTypes";
import { toolDisplay } from "../agentDisplay";
import { useI18n } from "../i18n";
import type { MonitorSessionRow, TimelineItem } from "../monitorSession";
import { HoverDetails } from "./HoverDetails";
import { SessionMessageInput } from "./SessionMessageInput";
import { SessionAnalysisDialog } from "./SessionAnalysisDialog";
import { SessionActionBar } from "./SessionActionBar";
import { buildSessionSummaryText, mergeSessionTimelineItems, pendingEyebrow, SUMMARY_MESSAGE_LIMIT } from "./sessionTimeline";
import { useSessionHistory } from "./useSessionHistory";

export type SessionHistoryTimelineProps = {
  session: MonitorSessionRow;
  attentionReasons?: SessionAttentionReason[];
  contextPercent?: number;
  gitBranch?: string;
  gitDirtyFiles?: string[];
  expanded: boolean;
  defaultShowRawLog?: boolean;
  onRespond: (sessionId: string, actionId: string, option: string) => void;
};

export function SessionHistoryTimeline({
  session,
  attentionReasons,
  contextPercent,
  gitBranch,
  gitDirtyFiles,
  expanded,
  defaultShowRawLog = false,
}: SessionHistoryTimelineProps) {
  const i18n = useI18n();
  const {
    detailsRef, visibleLiveItems, persistedItems, historyLoading, historyStatus, historyHasMore,
    showRawLog, toggleRawLog, hasNewActivity, following, scrollToLatest,
    fetchOlderHistoryPage, retryHistoryLoad, handleDetailsScroll, handleDetailsWheel,
  } = useSessionHistory(session.id, expanded, defaultShowRawLog, session.timelineItems);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const [summaryCopied, setSummaryCopied] = useState(false);
  const [handoffCopied, setHandoffCopied] = useState(false);
  const [jumpError, setJumpError] = useState<string | null>(null);
  const jumpErrorTimerRef = useRef<number | null>(null);
  const [localUserMessages, setLocalUserMessages] = useState<ActivityItem[]>([]);
  const [tokenUsage, setTokenUsage] = useState<SessionTokenUsageResult | null>(null);

  const mergedItemsBase = useMemo(
    () => mergeSessionTimelineItems(visibleLiveItems, persistedItems),
    [visibleLiveItems, persistedItems],
  );

  const mergedItems = useMemo(() => {
    if (localUserMessages.length === 0) return mergedItemsBase;
    const realIds = new Set(mergedItemsBase.map((item) => item.id));
    const realBodies = new Set(
      mergedItemsBase
        .filter((item) => item.source === "user")
        .map((item) => item.body.trim()),
    );
    const remaining = localUserMessages.filter(
      (msg) => !realIds.has(msg.id) && !realBodies.has(msg.body.trim()),
    );
    if (remaining.length === 0) return mergedItemsBase;
    return [
      ...mergedItemsBase,
      ...remaining.map((item): TimelineItem => ({
        ...item,
        label: "",
      })),
    ];
  }, [mergedItemsBase, localUserMessages]);
  const hasRenderablePrimaryContent = mergedItems.some(
    (item) => item.kind === "message" || item.kind === "tool",
  );
  const showLoadingPanel = session.status === "running" && !hasRenderablePrimaryContent && !attentionReasons?.length;
  useEffect(() => {
    if (!expanded) return;
    let cancelled = false;
    window.codepal.getSessionTokenUsage(session.id).then((result) => {
      if (!cancelled) setTokenUsage(result);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [expanded, session.id]);

  function handleSendMessage(sessionId: string, text: string) {
    const localItem: ActivityItem = {
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      kind: "message",
      source: "user",
      title: "",
      body: text,
      timestamp: Date.now(),
    };
    setLocalUserMessages((prev) => [...prev, localItem]);
    scrollToLatest();
    window.codepal.sendMessage(sessionId, text);
  }

  async function handleJumpToOriginalTool() {
    if (jumpErrorTimerRef.current != null) {
      window.clearTimeout(jumpErrorTimerRef.current);
      jumpErrorTimerRef.current = null;
    }
    setJumpError(null);
    const result =
      typeof window.codepal.executeSessionAction === "function"
        ? await window.codepal.executeSessionAction(session.id, "jump")
        : await window.codepal.jumpToSessionTarget(session.externalApproval?.jumpTarget);
    if (!result.ok) {
      const msg = i18n.t("session.externalApproval.jumpError");
      setJumpError(msg);
      jumpErrorTimerRef.current = window.setTimeout(() => {
        setJumpError(null);
        jumpErrorTimerRef.current = null;
      }, 3000);
    }
  }

  const briefingItems = useMemo(
    () => showRawLog ? null : mergeBriefingItems(persistedItems, session.activityItems, localUserMessages),
    [showRawLog, persistedItems, session.activityItems, localUserMessages],
  );

  const footerUsageSummary = useMemo(() => summarizeSessionFooterUsage(tokenUsage), [tokenUsage]);

  if (!expanded) {
    return null;
  }

  async function copySummary() {
    const latest = hasNewActivity ? mergeSessionTimelineItems(session.timelineItems, persistedItems) : mergedItems;
    await window.codepal.writeClipboardText(buildSessionSummaryText(session, latest));
    setSummaryCopied(true);
    window.setTimeout(() => {
      setSummaryCopied(false);
    }, 1200);
  }

  async function copyHandoffPack() {
    const handoff = buildCrossAgentHandoffPack({
      session,
      items: briefingItems ?? mergeBriefingItems(persistedItems, session.activityItems, localUserMessages),
      branch: gitBranch,
      gitDirtyFiles,
      contextPercent,
      locale: i18n.locale,
      redactSecrets: true,
    });
    await window.codepal.writeClipboardText(handoff);
    setHandoffCopied(true);
    window.setTimeout(() => {
      setHandoffCopied(false);
    }, 1500);
  }

  const showTopHistoryLoadingHint =
    showRawLog &&
    historyLoading &&
    persistedItems.length > 0 &&
    historyStatus?.kind !== "error";
  const toolMeta = toolDisplay(session.tool);
  const footer = (
    <div className="session-row__footer">
      <div className="session-row__footer-meta">
        <span className="session-row__footer-chip">
          {i18n.t(mergedItems.length === 1 ? "session.footer.item" : "session.footer.items", { count: mergedItems.length })}
        </span>
        {session.pendingCount > 0 ? (
          <span className="session-row__footer-chip session-row__footer-chip--pending">
            {i18n.t("session.pending", { count: session.pendingCount })}
          </span>
        ) : null}
      </div>
      {footerUsageSummary ? <SessionFooterUsageStats summary={footerUsageSummary} /> : null}
      <div className="session-row__footer-actions">
        {showRawLog ? (
          <button
            type="button"
            className="session-row__footer-button session-row__footer-button--ghost"
            data-unread={hasNewActivity || undefined}
            onClick={scrollToLatest}
          >
            {i18n.t(hasNewActivity ? "session.footer.newActivity" : "session.footer.backToLatest")}
          </button>
        ) : null}
        <button
          type="button"
          className="session-row__footer-button"
          title={i18n.t("session.footer.copyHint", { count: SUMMARY_MESSAGE_LIMIT })}
          onClick={() => {
            void copySummary();
          }}
        >
          {summaryCopied ? i18n.t("common.copied") : i18n.t("session.footer.copySummary")}
        </button>
      </div>
    </div>
  );

  return (
    <div className="session-row__details-shell">
      <div className="session-row__details-header">
        <div className="session-row__details-header-left">
          <button type="button" className="session-insight-trigger" aria-haspopup="dialog" onClick={() => setAnalysisOpen(true)}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true"><path d="M2 2v11h12M5 9V7m3 2V4m3 5V6" /></svg>
            {i18n.t("insight.title")}
          </button>
          <button
            type="button"
            className="session-insight-trigger"
            title={i18n.t("session.handoff.hint")}
            onClick={() => {
              void copyHandoffPack();
            }}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true"><path d="M5 4h7v8H5zM3 6v6a1 1 0 0 0 1 1h6" /></svg>
            {handoffCopied ? i18n.t("session.handoff.copied") : i18n.t("session.handoff.copy")}
          </button>
        </div>
        <SessionActionBar
          sessionId={session.id}
          toolLabel={toolMeta.label}
          capabilities={session.capabilities}
        />
      </div>
      {showTopHistoryLoadingHint ? (
        <div className="session-row__history-peek" role="status">
          <div className="session-row__history-peek-dot" aria-hidden="true" />
          <div className="session-row__history-peek-label">{i18n.t("session.history.loadingMore")}</div>
        </div>
      ) : null}
      <div
        ref={detailsRef}
        className="session-row__details"
        onScroll={handleDetailsScroll}
        onWheel={handleDetailsWheel}
      >
      {historyStatus?.kind === "error" ? (
        <button
          type="button"
          className="session-row__history-status session-row__history-status--error session-row__history-status--action"
          onClick={retryHistoryLoad}
        >
          {i18n.t("session.history.retry")}
        </button>
      ) : null}
      {showLoadingPanel ? (
        <div className="session-row__loading" aria-label={i18n.t("session.loading")}>
          <div className="session-stream__item session-stream__item--message session-stream__item--message-assistant session-row__loading-bubble">
            <div className="session-stream__header">
              <span className="session-stream__label session-row__loading-label">Assistant</span>
            </div>
            <div className="session-stream__body session-row__loading-body">
              <span className="session-row__loading-text">{i18n.t("session.typing")}</span>
              <span className="session-row__loading-dots" aria-hidden="true" />
            </div>
          </div>
        </div>
      ) : null}
      {!showLoadingPanel && showRawLog && (
        <div className="session-log-bar">
          <button type="button" className="session-briefing__raw-toggle" aria-expanded="true" onClick={toggleRawLog}>
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <path d="M8 2 4 6l4 4" />
            </svg>
            {i18n.t("session.briefing.hideRawLog")}
          </button>
          <span data-following={following || undefined} role="status">
            {i18n.t(following ? "session.log.latest" : "session.log.reading")}
          </span>
        </div>
      )}
      {!showLoadingPanel && briefingItems ? (
        <SessionBriefingPanel
          session={session} items={briefingItems} reasons={attentionReasons} loading={historyLoading}
          logCount={mergedItems.length} onToggle={toggleRawLog}
        />
      ) : null}
      {!showLoadingPanel && showRawLog ? (
        <>
          {historyStatus && historyStatus.kind !== "error" && historyStatus.kind !== "loading-more" ? (
            <div
              className={`session-row__history-status ${
                historyStatus.kind === "hint"
                  ? "session-row__history-status--hint"
                  : "session-row__history-status--loading"
              }`}
              role="status"
            >
              <span>{i18n.t(historyStatus.textKey)}</span>
              {historyStatus.kind === "hint" && historyHasMore ? (
                <button
                  type="button"
                  className="session-briefing__raw-toggle"
                  onClick={fetchOlderHistoryPage}
                >
                  {i18n.t("session.briefing.loadOlder")}
                </button>
              ) : null}
            </div>
          ) : null}
          <HoverDetails
            items={mergedItems}
            sessionStatus={session.status}
            scrollContainerRef={detailsRef}
          />
        </>
      ) : null}
      {(session.pendingActions?.length ?? 0) > 0 ? (
        <div className="session-row__interaction">
          {(session.pendingActions ?? []).map((action) => {
            return (
              <div
                key={action.id}
                className="pending-action pending-action--pending pending-action--readonly"
                aria-label={action.title}
              >
                <div className="pending-action__eyebrow">
                  <span className="pending-action__kicker">
                    {pendingEyebrow(action.type, i18n.t)}
                  </span>
                </div>
                <div className="pending-action__title">{action.title}</div>
                <div className="pending-action__readonly-hint">
                  {i18n.t("session.externalApproval.readonlyHint")}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
      {session.externalApproval ? (
        <div className="session-row__interaction">
          <div
            className="external-approval-card"
            aria-label={session.externalApproval.title}
          >
            <div className="external-approval-card__eyebrow">
              {i18n.t("session.externalApproval.eyebrow")}
            </div>
            <div className="external-approval-card__title">{session.externalApproval.title}</div>
            <div className="external-approval-card__message">{session.externalApproval.message}</div>
            <button
              type="button"
              className="external-approval-card__btn"
              onClick={() => {
                void handleJumpToOriginalTool();
              }}
            >
              {i18n.t("session.externalApproval.goToTool")}
            </button>
            {jumpError ? <div className="external-approval-card__error">{jumpError}</div> : null}
            <div className="external-approval-card__hint">
              {i18n.t("session.externalApproval.readonlyHint")}
            </div>
          </div>
        </div>
      ) : null}
      </div>
      {(session.status === "running" || session.status === "waiting") && canUseSessionReply(session) ? (
        <SessionMessageInput
          sessionId={session.id}
          status={session.status}
          tool={session.tool}
          onSend={handleSendMessage}
        />
      ) : null}
      {footer}
      {analysisOpen && <SessionAnalysisDialog target={{ sessionId: session.id, title: session.titleLabel, agent: session.tool, projectName: session.projectName }}
        onClose={() => setAnalysisOpen(false)} />}
    </div>
  );
}
