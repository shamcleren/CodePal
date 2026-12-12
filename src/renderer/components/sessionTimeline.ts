import type { ActivityItem, PendingAction } from "../../shared/sessionTypes";
import type { MonitorSessionRow, TimelineItem } from "../monitorSession";

const HISTORY_SCROLL_TOP_THRESHOLD_PX = 72;
const HISTORY_PREFETCH_TRIGGER_PX = 220;
export const SUMMARY_MESSAGE_LIMIT = 10;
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

export function appendUniqueHistoryItems(current: ActivityItem[], next: ActivityItem[]): ActivityItem[] {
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
