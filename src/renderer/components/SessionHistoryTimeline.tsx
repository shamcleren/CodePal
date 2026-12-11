import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { WheelEvent } from "react";
import type { ActivityItem } from "../../shared/sessionTypes";
import type { PendingAction } from "../../shared/sessionTypes";
import { canUseSessionReply } from "../../shared/sessionTypes";
import { buildCrossAgentHandoffPack } from "../../shared/handoffPack";
import { buildSessionBriefing } from "../../shared/sessionBriefing";
import { formatSessionDuration } from "../../shared/sessionTiming";
import type { ModelPricing, SessionTokenUsageResult, UsageContext } from "../../shared/usageTypes";
import { toolDisplay } from "../agentDisplay";
import { useI18n } from "../i18n";
import { estimateTokenCost, formatUsageCost, formatUsageTokens, selectUsageCost } from "../usageFormat";
import type { UsageCostKind } from "../usageFormat";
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
const DUPLICATE_HISTORY_TIME_WINDOW_MS = 5_000;

export type SessionFooterUsageSummary = {
  requestCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheTokens: number;
  context?: UsageContext;
  cost: number | null;
  costKind?: UsageCostKind;
  costCurrency?: string;
};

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

function estimatePersistedUsageCost(
  persisted: SessionTokenUsageResult["persisted"],
  pricing: ModelPricing[],
): number | null {
  let total = 0;
  let matched = false;

  for (const row of persisted) {
    const cost = row.estimatedCost ?? estimateTokenCost(
      {
        agent: row.agent,
        model: row.model,
        inputTokens: row.inputTokens,
        outputTokens: row.outputTokens,
        cacheReadTokens: row.cacheReadTokens,
        cacheCreationTokens: row.cacheCreationTokens,
      },
      pricing,
      { allowModelFallback: false },
    );
    if (cost === undefined) continue;
    matched = true;
    total += cost;
  }

  return matched ? total : null;
}

function normalizeFooterContext(
  context: UsageContext | undefined,
): SessionFooterUsageSummary["context"] | undefined {
  if (!context) return undefined;
  const derivedPercent =
    typeof context.percent === "number"
      ? context.percent
      : typeof context.used === "number" && typeof context.max === "number" && context.max > 0
        ? (context.used / context.max) * 100
        : undefined;
  const hasUsed = typeof context.used === "number" && Number.isFinite(context.used);
  const hasMax = typeof context.max === "number" && Number.isFinite(context.max);
  if (typeof derivedPercent !== "number" || !Number.isFinite(derivedPercent)) {
    if (!hasUsed && !hasMax) {
      return undefined;
    }
    return context;
  }

  return {
    ...context,
    percent: Math.max(0, Math.round(derivedPercent)),
  };
}

function contextValue(context: UsageContext | undefined, locale: string): string {
  if (!context) {
    return "";
  }
  if (typeof context.percent === "number" && Number.isFinite(context.percent)) {
    return `${context.percent}%`;
  }
  if (typeof context.used === "number" && Number.isFinite(context.used)) {
    return formatUsageTokens(context.used, locale);
  }
  if (typeof context.max === "number" && Number.isFinite(context.max)) {
    return formatUsageTokens(context.max, locale);
  }
  return "";
}

function contextToneFromUsage(context: UsageContext | undefined): "normal" | "notice" | "warning" | "danger" | undefined {
  if (typeof context?.percent !== "number" || !Number.isFinite(context.percent)) {
    return undefined;
  }
  return contextTone(context.percent);
}

function contextTone(percent: number): "normal" | "notice" | "warning" | "danger" {
  if (percent >= 95) return "danger";
  if (percent >= 85) return "warning";
  if (percent >= 70) return "notice";
  return "normal";
}

export function summarizeSessionFooterUsage(
  usage: SessionTokenUsageResult | null | undefined,
): SessionFooterUsageSummary | null {
  if (!usage) return null;

  let requestCount = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheTokens = 0;

  for (const row of usage.persisted) {
    requestCount += row.requestCount;
    inputTokens += row.inputTokens;
    outputTokens += row.outputTokens;
    cacheTokens += row.cacheReadTokens + row.cacheCreationTokens;
  }

  if (usage.live?.tokens) {
    const live = usage.live.tokens;
    if (typeof live.input === "number") {
      inputTokens = Math.max(inputTokens, live.input);
    }
    if (typeof live.output === "number") {
      outputTokens = Math.max(outputTokens, live.output);
    }
    if (typeof live.cachedInput === "number") {
      cacheTokens = Math.max(cacheTokens, live.cachedInput);
    }

    const liveTotal =
      live.total ??
      (live.input ?? 0) +
        (live.output ?? 0) +
        (live.cachedInput ?? 0) +
        (live.reasoningOutput ?? 0);
    if (requestCount === 0 && liveTotal > 0) {
      requestCount = 1;
    }
  }

  const liveCost = selectUsageCost(usage.live?.cost);
  const persistedCost = estimatePersistedUsageCost(usage.persisted, usage.pricing);
  const cost = liveCost?.amount ?? persistedCost;
  const context = normalizeFooterContext(usage.live?.context);

  if (
    requestCount === 0 &&
    inputTokens === 0 &&
    outputTokens === 0 &&
    cacheTokens === 0 &&
    !context &&
    cost === null
  ) {
    return null;
  }

  return {
    requestCount,
    inputTokens,
    outputTokens,
    cacheTokens,
    ...(context ? { context } : {}),
    cost,
    ...(liveCost
      ? {
          costKind: liveCost.kind,
          ...(liveCost.currency ? { costCurrency: liveCost.currency } : {}),
        }
      : persistedCost !== null
        ? { costKind: "estimated" as const, costCurrency: "USD" }
        : {}),
  };
}

function SessionFooterUsageStats({
  summary,
}: {
  summary: SessionFooterUsageSummary;
}) {
  const i18n = useI18n();
  const contextTitle =
    typeof summary.context?.used === "number" && typeof summary.context.max === "number"
      ? `${formatUsageTokens(summary.context.used, i18n.locale)} / ${formatUsageTokens(summary.context.max, i18n.locale)}`
      : undefined;
  const stats = [
    {
      key: "requests",
      label: i18n.t("session.footer.usage.requests"),
      value: summary.requestCount.toLocaleString(),
      show: summary.requestCount > 0,
    },
    {
      key: "input",
      label: i18n.t("session.footer.usage.input"),
      value: formatUsageTokens(summary.inputTokens, i18n.locale),
      show: summary.inputTokens > 0,
    },
    {
      key: "output",
      label: i18n.t("session.footer.usage.output"),
      value: formatUsageTokens(summary.outputTokens, i18n.locale),
      show: summary.outputTokens > 0,
    },
    {
      key: "cache",
      label: i18n.t("session.footer.usage.cache"),
      value: formatUsageTokens(summary.cacheTokens, i18n.locale),
      show: summary.cacheTokens > 0,
    },
    {
      key: "context",
      label: i18n.t("session.footer.usage.context"),
      value: contextValue(summary.context, i18n.locale),
      show: Boolean(summary.context),
      tone: contextToneFromUsage(summary.context),
      title: contextTitle,
    },
    {
      key: "cost",
      label:
        summary.costKind === "estimated"
          ? i18n.t("tokenStats.estimatedCost")
          : i18n.t("session.footer.usage.cost"),
      value:
        summary.cost === null
          ? ""
          : formatUsageCost(summary.cost, {
              currency: summary.costCurrency ?? (summary.costKind === "estimated" ? "USD" : undefined),
              locale: i18n.locale,
            }),
      show: summary.cost !== null,
    },
  ].filter((item) => item.show);

  if (stats.length === 0) return null;

  return (
    <div className="session-row__footer-usage" aria-label={i18n.t("session.footer.usage.label")}>
      {stats.map((item) => (
        <span
          key={item.key}
          title={item.title}
          className={[
            "session-row__footer-stat",
            `session-row__footer-stat--${item.key}`,
            item.tone ? `session-row__footer-stat--context-${item.tone}` : "",
          ].filter(Boolean).join(" ")}
        >
          <span className="session-row__footer-stat-label">{item.label}</span>
          <span className="session-row__footer-stat-value">{item.value}</span>
        </span>
      ))}
    </div>
  );
}

function shouldHideLowValueLifecycleItem(item: Pick<ActivityItem, "kind" | "source" | "body">): boolean {
  return (
    (item.kind === "system" || item.kind === "note") &&
    item.source === "system" &&
    LOW_VALUE_LIFECYCLE_BODIES.has(item.body.trim())
  );
}

function sameRenderableHistoryItem(left: TimelineItem, right: ActivityItem): boolean {
  if (left.kind !== right.kind || left.source !== right.source) {
    return false;
  }

  const leftBody = normalizeComparableText(left.body);
  const rightBody = normalizeComparableText(right.body);
  if (!leftBody || leftBody !== rightBody) {
    return false;
  }

  return Math.abs(left.timestamp - right.timestamp) <= DUPLICATE_HISTORY_TIME_WINDOW_MS;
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
    if (filteredLive.some((existing) => sameRenderableHistoryItem(existing, item))) {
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
  const messageItems = items.filter((item) => item.kind === "message");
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
  contextPercent?: number;
  gitBranch?: string;
  gitDirtyFiles?: string[];
  expanded: boolean;
  defaultShowRawLog?: boolean;
  onRespond: (sessionId: string, actionId: string, option: string) => void;
};

export function SessionHistoryTimeline({
  session,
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
  const jumpErrorTimerRef = useRef<ReturnType<typeof window.setTimeout> | null>(null);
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
  const summaryText = buildSessionSummaryText(session, mergedItems);
  const hasRenderablePrimaryContent = mergedItems.some(
    (item) => item.kind === "message" || item.kind === "tool",
  );
  const showLoadingPanel = session.status === "running" && !hasRenderablePrimaryContent;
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

    if (!showRawLog) {
      lastExpandedRef.current = expanded;
      return;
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

  const rawItemsForBriefing = useMemo(
    () => (persistedItems.length > 0 ? persistedItems : (session.activityItems ?? [])),
    [persistedItems, session.activityItems],
  );
  const briefing = useMemo(
    () => buildSessionBriefing(session, rawItemsForBriefing),
    [session, rawItemsForBriefing],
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
    await window.codepal.writeClipboardText(summaryText);
    setSummaryCopied(true);
    window.setTimeout(() => {
      setSummaryCopied(false);
    }, 1200);
  }

  async function copyHandoffPack() {
    const rawItems = persistedItems.length > 0 ? persistedItems : (session.activityItems ?? []);
    const handoff = buildCrossAgentHandoffPack({
      session,
      items: rawItems,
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
  const showObjective =
    Boolean(briefing.objective) &&
    normalizeComparableText(briefing.objective!) !== normalizeComparableText(session.titleLabel);

  const footer = (
    <div className="session-row__footer">
      <div className="session-row__footer-meta">
        <span className="session-row__footer-chip">
          {i18n.t("session.footer.items", { count: mergedItems.length })}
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
        <div className="session-briefing">
          {showObjective ? (
            <div className="session-briefing__block">
              <div className="session-briefing__label">{i18n.t("session.briefing.objective")}</div>
              <p className="session-briefing__text">{briefing.objective}</p>
            </div>
          ) : null}

          {briefing.latestOutcome ? (
            <div className={`session-briefing__block session-briefing__block--${briefing.latestOutcomeTone}`}>
              <div className="session-briefing__label">{i18n.t("session.briefing.latestOutcome")}</div>
              <p className="session-briefing__text">{briefing.latestOutcome}</p>
            </div>
          ) : null}

          {briefing.subagentTimeline.length > 0 ? (
            <section className="subagent-timeline" aria-label={i18n.t("session.briefing.multiAgentTitle", { count: briefing.subagentTimeline.length })}>
              <div className="subagent-timeline__header">
                <span className="session-briefing__label">
                  {i18n.t("session.briefing.multiAgentTitle", { count: briefing.subagentTimeline.length })}
                </span>
              </div>
              <ol className="subagent-timeline__list">
                {briefing.subagentTimeline.map((entry) => (
                  <li key={entry.id} className={`subagent-timeline__item subagent-timeline__item--${entry.status}`}>
                    <span className="subagent-timeline__dot" aria-hidden="true" />
                    <div className="subagent-timeline__card">
                      <div className="subagent-timeline__meta">
                        <span className="subagent-timeline__role">{entry.agentLabel}</span>
                        {entry.model ? <span className="subagent-timeline__chip">{entry.model}</span> : null}
                        <span className={`subagent-timeline__status subagent-timeline__status--${entry.status}`}>
                          {i18n.t(`session.state.${entry.status}`)}
                        </span>
                        {typeof entry.durationMs === "number" && entry.durationMs >= 1000 ? (
                          <span className="subagent-timeline__stat">
                            {formatSessionDuration(entry.durationMs, i18n.locale)}
                          </span>
                        ) : null}
                        {typeof entry.toolCallCount === "number" && entry.toolCallCount > 0 ? (
                          <span className="subagent-timeline__stat">
                            {i18n.t("session.briefing.subagentTools", { count: entry.toolCallCount })}
                          </span>
                        ) : null}
                      </div>
                      {entry.question ? (
                        <div className="subagent-timeline__pair">
                          <span className="subagent-timeline__tag subagent-timeline__tag--q">{i18n.t("session.briefing.question")}</span>
                          <p className="subagent-timeline__body">{entry.question}</p>
                        </div>
                      ) : null}
                      <div className="subagent-timeline__pair">
                        <span className="subagent-timeline__tag subagent-timeline__tag--a">{i18n.t("session.briefing.result")}</span>
                        <p className="subagent-timeline__body">
                          {entry.result ?? i18n.t("session.briefing.pendingResult")}
                        </p>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}

          {briefing.toolSummary.callCount > 0 ? (
            <div className="session-briefing__tools">
              <span>
                {i18n.t("session.briefing.toolsSummary", {
                  calls: briefing.toolSummary.callCount,
                  unique: briefing.toolSummary.uniqueTools,
                })}
              </span>
              {briefing.toolSummary.errorCount > 0 ? (
                <span className="session-briefing__tools-err">
                  {i18n.t("session.briefing.toolsErrors", { errors: briefing.toolSummary.errorCount })}
                </span>
              ) : null}
              {briefing.toolSummary.recentTools.length > 0 ? (
                <span className="session-briefing__tools-names">
                  {briefing.toolSummary.recentTools.join(" · ")}
                </span>
              ) : null}
            </div>
          ) : null}

          {!showObjective && !briefing.latestOutcome && briefing.subagentTimeline.length === 0 && !historyLoading ? (
            <p className="session-briefing__empty">{i18n.t("session.briefing.empty")}</p>
          ) : null}

          {mergedItems.length > 0 ? (
            <div className="session-briefing__raw-toggle-row">
              <button
                type="button"
                className="session-briefing__raw-toggle"
                aria-expanded={showRawLog}
                onClick={() => {
                  setShowRawLog((open) => {
                    if (!open) {
                      shouldStickToBottomRef.current = true;
                    }
                    return !open;
                  });
                }}
              >
                {showRawLog
                  ? i18n.t("session.briefing.hideRawLog")
                  : i18n.t("session.briefing.showRawLog", { count: mergedItems.length })}
              </button>
            </div>
          ) : null}
        </div>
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
