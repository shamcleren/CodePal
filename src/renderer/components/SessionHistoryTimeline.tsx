import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { WheelEvent } from "react";
import type { ActivityItem } from "../../shared/sessionTypes";
import type { PendingAction } from "../../shared/sessionTypes";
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

const HISTORY_INITIAL_PAGE_LIMIT = 100;
const HISTORY_INCREMENTAL_PAGE_LIMIT = 60;
const HISTORY_SCROLL_TOP_THRESHOLD_PX = 72;
const HISTORY_SCROLL_BOTTOM_THRESHOLD_PX = 32;
const HISTORY_PREFETCH_TRIGGER_PX = 220;
const SUMMARY_MESSAGE_LIMIT = 10;
const LOW_VALUE_LIFECYCLE_BODIES = new Set([
  "Claude session started",
  "Claude request finished",
  "Claude session ended",
  "CodeBuddy request started",
  "CodeBuddy request finished",
  "Working",
  "Context compacted",
  "Turn aborted",
]);
function normalizeComparableText(text: string): string {
  return text
    .replace(/^(Agent|User|Assistant)\s*:\s*/i, "")
    .replace(/^(Completed|Running|Waiting|Done|Idle|Offline|Error)\s*:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function appendUniqueHistoryItems(current: ActivityItem[], next: ActivityItem[]): ActivityItem[] {
  if (next.length === 0) {
    return current;
  }

  const seen = new Set(current.map((item) => item.id));
  const merged = [...current];
  for (const item of next) {
    if (seen.has(item.id)) {
      continue;
    }
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
}

function shouldHideLowValueLifecycleItem(item: Pick<ActivityItem, "kind" | "source" | "body">): boolean {
  return (
    (item.kind === "system" || item.kind === "note") &&
    item.source === "system" &&
    LOW_VALUE_LIFECYCLE_BODIES.has(item.body.trim())
  );
}

export function mergeHistoryStatusState(options: {
  historyError: string | null;
  historyLoading: boolean;
  persistedCount: number;
  historyHasMore: boolean;
}): { kind: "error" | "loading-initial" | "loading-more" | "hint"; textKey: string } | null {
  if (options.historyError) {
    return { kind: "error", textKey: "session.history.error" };
  }

  if (options.historyLoading) {
    return {
      kind: options.persistedCount > 0 ? "loading-more" : "loading-initial",
      textKey:
        options.persistedCount > 0
          ? "session.history.loadingMore"
          : "session.history.loading",
    };
  }

  if (options.historyHasMore && options.persistedCount > 0) {
    return { kind: "hint", textKey: "session.history.moreAvailable" };
  }

  return null;
}

export function mergeSessionTimelineItems(
  liveItems: TimelineItem[],
  persistedItems: ActivityItem[],
): TimelineItem[] {
  const seen = new Set<string>();
  const bodyFingerprints = new Set<string>();
  const filteredLive: TimelineItem[] = [];

  for (const item of liveItems) {
    if (shouldHideLowValueLifecycleItem(item)) {
      continue;
    }
    if (seen.has(item.id)) {
      continue;
    }
    seen.add(item.id);
    filteredLive.push(item);
    const normalized = normalizeComparableText(item.body);
    if (normalized) {
      bodyFingerprints.add(`${item.kind}:${item.source}:${normalized}`);
    }
  }

  if (persistedItems.length === 0) {
    if (filteredLive.length === liveItems.length) {
      return liveItems;
    }
    return filteredLive;
  }

  const historical: TimelineItem[] = [];
  for (const item of persistedItems) {
    if (shouldHideLowValueLifecycleItem(item)) {
      continue;
    }
    if (seen.has(item.id)) {
      continue;
    }
    const normalized = normalizeComparableText(item.body);
    const contentKey = normalized ? `${item.kind}:${item.source}:${normalized}` : "";
    if (contentKey && bodyFingerprints.has(contentKey)) {
      continue;
    }
    seen.add(item.id);
    if (contentKey) {
      bodyFingerprints.add(contentKey);
    }
    historical.push({
      ...item,
      label: item.title,
    });
  }

  if (historical.length === 0) {
    if (filteredLive.length === liveItems.length) {
      return liveItems;
    }
    return filteredLive;
  }

  const descSort = (left: TimelineItem, right: TimelineItem) => {
    if (left.timestamp !== right.timestamp) {
      return right.timestamp - left.timestamp;
    }
    return left.id.localeCompare(right.id);
  };

  return [...filteredLive, ...historical].sort(descSort);
}

export function shouldLoadNextHistoryPage(options: {
  scrollTop: number;
  hasMore: boolean;
  loading: boolean;
}) {
  return (
    options.scrollTop <= HISTORY_SCROLL_TOP_THRESHOLD_PX &&
    options.hasMore &&
    !options.loading
  );
}

export function shouldLoadNextHistoryPageFromWheel(options: {
  deltaY: number;
  scrollTop: number;
  hasMore: boolean;
  loading: boolean;
}) {
  return (
    options.deltaY < 0 &&
    shouldLoadNextHistoryPage({
      scrollTop: options.scrollTop,
      hasMore: options.hasMore,
      loading: options.loading,
    })
  );
}

export function shouldPrefetchHistoryPage(options: {
  scrollTop: number;
  hasMore: boolean;
  loading: boolean;
}) {
  return (
    options.scrollTop <= HISTORY_PREFETCH_TRIGGER_PX &&
    options.hasMore &&
    !options.loading
  );
}

type ScrollAnchor = {
  id: string;
  offsetTop: number;
  scrollTop: number;
  scrollHeight: number;
};

function captureScrollAnchor(container: HTMLDivElement): ScrollAnchor | null {
  const containerRect = container.getBoundingClientRect();
  const anchors = Array.from(
    container.querySelectorAll<HTMLElement>("[data-timeline-anchor='true'][data-timeline-id]"),
  );

  for (const anchor of anchors) {
    const rect = anchor.getBoundingClientRect();
    if (rect.bottom <= containerRect.top + 4) {
      continue;
    }
    return {
      id: anchor.dataset.timelineId ?? "",
      offsetTop: rect.top - containerRect.top,
      scrollTop: container.scrollTop,
      scrollHeight: container.scrollHeight,
    };
  }

  return {
    id: "",
    offsetTop: 0,
    scrollTop: container.scrollTop,
    scrollHeight: container.scrollHeight,
  };
}

function restoreScrollAnchor(container: HTMLDivElement, anchor: ScrollAnchor): void {
  if (anchor.id) {
    const target = Array.from(
      container.querySelectorAll<HTMLElement>("[data-timeline-anchor='true'][data-timeline-id]"),
    ).find((candidate) => candidate.dataset.timelineId === anchor.id);
    if (target) {
      const containerRect = container.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      container.scrollTop += targetRect.top - containerRect.top - anchor.offsetTop;
      return;
    }
  }

  container.scrollTop =
    anchor.scrollTop + Math.max(0, container.scrollHeight - anchor.scrollHeight);
}

export function shouldStartInitialHistoryLoad(options: {
  expanded: boolean;
  initialLoadDone: boolean;
  loading: boolean;
  historyError: string | null;
}) {
  return (
    options.expanded &&
    !options.initialLoadDone &&
    !options.loading &&
    options.historyError === null
  );
}

export function pendingEyebrow(
  type: string,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  switch (type) {
    case "single_choice":
      return t("session.pending.single_choice");
    case "multi_choice":
      return t("session.pending.multi_choice");
    default:
      return t("session.pending.default");
  }
}

export function actionDisplayOptions(
  action: PendingAction,
): string[] {
  return actionDisplayChoices(action).map((choice) => choice.label);
}

export type PendingActionDisplayChoice = {
  label: string;
  value: string;
};

export function actionDisplayChoices(
  action: PendingAction,
): PendingActionDisplayChoice[] {
  return action.options.map((option) => ({ label: option, value: option }));
}

export function pendingActionButtonLabel(
  label: string,
  cardState: "pending" | "sending" | "success" | "error",
  isSelected: boolean,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  if (cardState === "sending" && isSelected) {
    return t("pendingAction.sending");
  }
  return label;
}

function summarizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function sessionToolLabel(tool: string): string {
  const normalized = tool.trim();
  if (!normalized) {
    return "Unknown";
  }

  return normalized.replace(/[-_]/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function sessionStatusLabel(status: MonitorSessionRow["status"]): string {
  switch (status) {
    case "running":
      return "RUNNING";
    case "waiting":
      return "WAITING";
    case "error":
      return "ERROR";
    case "completed":
      return "DONE";
    case "idle":
      return "IDLE";
    case "offline":
      return "OFFLINE";
  }
}

function summaryLabelForItem(item: TimelineItem): string | null {
  if (item.kind === "tool") {
    return "Tool";
  }

  if (item.kind !== "message") {
    return null;
  }

  if (item.source === "assistant") {
    return "Assistant";
  }

  if (item.source === "user") {
    return "User";
  }

  return item.label || item.title || "Agent";
}

export function buildSessionSummaryText(
  session: Pick<
    MonitorSessionRow,
    "tool" | "status" | "titleLabel" | "updatedLabel" | "pendingActions" | "pendingCount"
  >,
  items: TimelineItem[],
): string {
  const pendingActionCount = session.pendingActions?.length ?? 0;
  const pendingCount = pendingActionCount > 0 ? pendingActionCount : session.pendingCount;
  const messageItems = items.filter((item) => item.kind === "message" && (item.source === "user" || item.source === "assistant"))
    .sort((a, b) => a.timestamp - b.timestamp);
  const selectedMessageItems = messageItems.slice(-SUMMARY_MESSAGE_LIMIT);
  const messageLines = selectedMessageItems
    .map((item) => {
      const label = summaryLabelForItem(item);
      if (!label) {
        return null;
      }

      const body = summarizeText(item.body);
      return body ? `- ${label}: ${body}` : null;
    })
    .filter((line): line is string => line !== null);
  const toolCount = items.filter((item) => item.kind === "tool").length;
  const lines = [
    session.titleLabel,
    "",
    "Session facts",
    `- Tool: ${sessionToolLabel(session.tool)}`,
    `- Status: ${sessionStatusLabel(session.status)}`,
    `- Updated: ${session.updatedLabel}`,
    `- Pending count: ${pendingCount}`,
    `- Timeline items considered: ${items.length}`,
  ];

  lines.push("");
  lines.push("Copied message scope");
  lines.push(`- Last ${SUMMARY_MESSAGE_LIMIT} User/Assistant messages are included when available.`);
  lines.push("- Tool details are intentionally omitted.");

  if ((session.pendingActions?.length ?? 0) > 0) {
    lines.push("");
    lines.push("Pending decisions");
    for (const action of session.pendingActions ?? []) {
      lines.push(`- ${summarizeText(action.title)}`);
    }
  }

  if (messageLines.length > 0) {
    lines.push("");
    lines.push(
      `Recent User/Assistant messages copied (${messageLines.length} of ${messageItems.length} available)`,
    );
    lines.push(...messageLines);
  }

  if (toolCount > 0) {
    lines.push("");
    lines.push("Tool activity summary");
    lines.push(`- Omitted tool details: ${toolCount} ${toolCount === 1 ? "item" : "items"}`);
  }

  return lines.join("\n").trim();
}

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
  const detailsRef = useRef<HTMLDivElement | null>(null);
  const shouldStickToBottomRef = useRef(true);
  const lastExpandedRef = useRef(false);
  const requestIdRef = useRef(0);
  const initialLoadDoneRef = useRef(false);
  const pendingScrollRestoreRef = useRef<ScrollAnchor | null>(null);
  const isRestoringScrollRef = useRef(false);
  const [initialLoadAttempt, setInitialLoadAttempt] = useState(0);
  const [persistedItems, setPersistedItems] = useState<ActivityItem[]>([]);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const [summaryCopied, setSummaryCopied] = useState(false);
  const [handoffCopied, setHandoffCopied] = useState(false);
  const [showRawLog, setShowRawLog] = useState(defaultShowRawLog);
  const [jumpError, setJumpError] = useState<string | null>(null);
  const jumpErrorTimerRef = useRef<number | null>(null);
  const [localUserMessages, setLocalUserMessages] = useState<ActivityItem[]>([]);
  const [tokenUsage, setTokenUsage] = useState<SessionTokenUsageResult | null>(null);

  const mergedItemsBase = useMemo(
    () => mergeSessionTimelineItems(session.timelineItems, persistedItems),
    [session.timelineItems, persistedItems],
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
  const historyStatus = mergeHistoryStatusState({
    historyError,
    historyLoading,
    persistedCount: persistedItems.length,
    historyHasMore,
  });

  useEffect(() => {
    if (!expanded) return;
    let cancelled = false;
    window.codepal.getSessionTokenUsage(session.id).then((result) => {
      if (!cancelled) setTokenUsage(result);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [expanded, session.id]);

  useEffect(() => {
    if (!expanded) {
      requestIdRef.current += 1;
      setHistoryLoading(false);
      if (persistedItems.length === 0) {
        initialLoadDoneRef.current = false;
      }
      return;
    }

    if (
      !shouldStartInitialHistoryLoad({
        expanded,
        initialLoadDone: initialLoadDoneRef.current,
        loading: historyLoading,
        historyError,
      })
    ) {
      return;
    }

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    let cancelled = false;

    async function loadHistoryPages() {
      setHistoryLoading(true);
      setHistoryError(null);

      try {
        const page = await window.codepal.getSessionHistoryPage({
          sessionId: session.id,
          limit: HISTORY_INITIAL_PAGE_LIMIT,
        });

        if (cancelled || requestIdRef.current !== requestId) {
          return;
        }

        if (showRawLog && detailsRef.current && !shouldStickToBottomRef.current) {
          pendingScrollRestoreRef.current = captureScrollAnchor(detailsRef.current);
        }
        setPersistedItems((current) => appendUniqueHistoryItems(current, page.items));
        setHistoryCursor(page.nextCursor);
        setHistoryHasMore(page.hasMore);
        initialLoadDoneRef.current = true;
      } catch (error) {
        if (!cancelled && requestIdRef.current === requestId) {
          setHistoryError((error as Error).message);
          initialLoadDoneRef.current = false;
        }
      } finally {
        if (!cancelled && requestIdRef.current === requestId) {
          setHistoryLoading(false);
        }
      }
    }

    void loadHistoryPages();

    return () => {
      cancelled = true;
      requestIdRef.current += 1;
      setHistoryLoading(false);
    };
  }, [expanded, historyError, initialLoadAttempt, session.id]);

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
    shouldStickToBottomRef.current = true;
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

  function fetchOlderHistoryPage() {
    if (!historyHasMore || historyLoading || !historyCursor) {
      return;
    }

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setHistoryLoading(true);
    setHistoryError(null);

    window.codepal
      .getSessionHistoryPage({
        sessionId: session.id,
        cursor: historyCursor,
        limit: HISTORY_INCREMENTAL_PAGE_LIMIT,
      })
      .then((page) => {
        if (requestIdRef.current !== requestId) {
          return;
        }
        const target = detailsRef.current;
        if (showRawLog && target) {
          pendingScrollRestoreRef.current = captureScrollAnchor(target);
        }
        setPersistedItems((current) => appendUniqueHistoryItems(current, page.items));
        setHistoryCursor(page.nextCursor);
        setHistoryHasMore(page.hasMore);
        setHistoryError(null);
      })
      .catch((error: unknown) => {
        if (requestIdRef.current !== requestId) {
          return;
        }
        setHistoryError((error as Error).message);
      })
      .finally(() => {
        if (requestIdRef.current === requestId) {
          setHistoryLoading(false);
        }
      });
  }

  function maybePrefetchHistory(node: HTMLDivElement) {
    if (!showRawLog) {
      return;
    }
    if (
      !shouldPrefetchHistoryPage({
        scrollTop: node.scrollTop,
        hasMore: historyHasMore,
        loading: historyLoading,
      })
    ) {
      return;
    }
    fetchOlderHistoryPage();
  }

  useLayoutEffect(() => {
    const node = detailsRef.current;
    if (!expanded || !node) {
      lastExpandedRef.current = expanded;
      return;
    }

    if (!showRawLog) {
      pendingScrollRestoreRef.current = null;
      lastExpandedRef.current = expanded;
      return;
    }

    const pendingScrollRestore = pendingScrollRestoreRef.current;
    if (pendingScrollRestore) {
      if (node.scrollHeight <= pendingScrollRestore.scrollHeight) {
        lastExpandedRef.current = expanded;
        return;
      }

      // Suppress scroll handlers during restoration to prevent cascading
      // state updates (e.g. setIsNearHistoryTop) that trigger extra renders.
      isRestoringScrollRef.current = true;

      // Single synchronous restoration in useLayoutEffect is sufficient —
      // React has committed the DOM at this point, so scrollHeight is final.
      restoreScrollAnchor(node, pendingScrollRestore);

      // One safety RAF to handle any deferred layout (e.g. font loading),
      // then clear the suppression flag.
      const frame = window.requestAnimationFrame(() => {
        restoreScrollAnchor(node, pendingScrollRestore);
        isRestoringScrollRef.current = false;
      });

      pendingScrollRestoreRef.current = null;
      shouldStickToBottomRef.current = false;
      lastExpandedRef.current = expanded;
      return () => {
        window.cancelAnimationFrame(frame);
        isRestoringScrollRef.current = false;
      };
    }

    const justOpened = !lastExpandedRef.current;
    if (justOpened || shouldStickToBottomRef.current) {
      const pinToBottom = () => {
        node.scrollTop = node.scrollHeight;
      };

      pinToBottom();
      const frame = window.requestAnimationFrame(pinToBottom);

      lastExpandedRef.current = expanded;

      return () => {
        window.cancelAnimationFrame(frame);
      };
    }

    lastExpandedRef.current = expanded;
  }, [expanded, showRawLog, mergedItems.length, historyLoading, historyError, session.updatedAt, session.pendingCount]);

  // While the user is anchored to the latest message, HoverDetails can still
  // grow the content after React's commit (ResizeObserver-measured heights,
  // font-dependent reflow). Re-pin on any subsequent size change so the most
  // recent message stays in view instead of drifting off the bottom.
  useEffect(() => {
    const node = detailsRef.current;
    if (!expanded || !showRawLog || !node || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      if (isRestoringScrollRef.current) return;
      if (pendingScrollRestoreRef.current) return;
      if (!shouldStickToBottomRef.current) return;
      node.scrollTop = node.scrollHeight;
    });
    observer.observe(node);
    for (const child of Array.from(node.children)) {
      observer.observe(child as Element);
    }
    return () => {
      observer.disconnect();
    };
  }, [expanded, showRawLog, session.id]);

  const briefingItems = useMemo(
    () => mergeBriefingItems(persistedItems, session.activityItems, localUserMessages),
    [persistedItems, session.activityItems, localUserMessages],
  );

  if (!expanded) {
    return null;
  }

  function loadOlderHistory() {
    const node = detailsRef.current;
    if (!node) {
      return;
    }
    maybePrefetchHistory(node);
  }

  function retryInitialHistoryLoad() {
    if (historyLoading) {
      return;
    }
    setHistoryError(null);
    initialLoadDoneRef.current = false;
    setInitialLoadAttempt((current) => current + 1);
  }

  function handleDetailsScroll() {
    if (!showRawLog || isRestoringScrollRef.current) {
      return;
    }
    const node = detailsRef.current;
    if (!node) {
      return;
    }

    const distanceFromBottom = node.scrollHeight - node.scrollTop - node.clientHeight;
    shouldStickToBottomRef.current = distanceFromBottom < HISTORY_SCROLL_BOTTOM_THRESHOLD_PX;
    loadOlderHistory();
  }

  function handleDetailsWheel(event: WheelEvent<HTMLDivElement>) {
    if (!showRawLog || isRestoringScrollRef.current) {
      return;
    }
    const node = detailsRef.current;
    if (!node) {
      return;
    }

    if (event.deltaY < 0) {
      loadOlderHistory();
    }
  }

  function scrollToLatest() {
    const node = detailsRef.current;
    if (!node) {
      return;
    }

    shouldStickToBottomRef.current = true;
    node.scrollTop = node.scrollHeight;
  }

  async function copySummary() {
    await window.codepal.writeClipboardText(buildSessionSummaryText(session, mergedItems));
    setSummaryCopied(true);
    window.setTimeout(() => {
      setSummaryCopied(false);
    }, 1200);
  }

  async function copyHandoffPack() {
    const handoff = buildCrossAgentHandoffPack({
      session,
      items: briefingItems,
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
    historyError === null;
  const footerUsageSummary = summarizeSessionFooterUsage(tokenUsage);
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
            onClick={scrollToLatest}
          >
            {i18n.t("session.footer.backToLatest")}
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
          onClick={retryInitialHistoryLoad}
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
      {!showLoadingPanel ? (
        <SessionBriefingPanel
          session={session} items={briefingItems} reasons={attentionReasons} loading={historyLoading}
          logCount={mergedItems.length} showRawLog={showRawLog}
          onToggle={() => {
            if (!showRawLog) shouldStickToBottomRef.current = true;
            setShowRawLog(!showRawLog);
          }}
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
