import {
  isValidElement,
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
  type JSX,
  useCallback,
} from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { SessionStatus } from "../../shared/sessionTypes";
import { createI18nValue, useI18n } from "../i18n";
import type { TimelineItem } from "../monitorSession";
import { parseMessageBody, toRenderableMessageBody } from "../messageBody";

type HoverDetailsProps = {
  items: TimelineItem[];
  sessionStatus: SessionStatus;
  scrollContainerRef?: RefObject<HTMLDivElement | null>;
};

type PrimaryRenderEntry = {
  renderKey: string;
  item: TimelineItem;
  isTypingItem: boolean;
};

type ToolGroupDisplayItem = {
  renderKey: string;
  items: TimelineItem[];
  activeArtifact: boolean;
};

type PrimaryDisplayItem =
  | {
      kind: "item";
      renderKey: string;
      entry: PrimaryRenderEntry;
      attachedToolGroup?: ToolGroupDisplayItem;
    }
  | ({ kind: "tool-group" } & ToolGroupDisplayItem);

const PRIMARY_ITEM_GAP_PX = 10;
const PRIMARY_VIRTUALIZATION_THRESHOLD = 24;
const PRIMARY_OVERSCAN_PX = 720;

type ScrollMetrics = { scrollTop: number; viewportHeight: number; sectionOffsetTop: number };

/** The slice of the virtual list (in section coordinates) that should be mounted. */
export function virtualBounds(metrics: ScrollMetrics): { top: number; bottom: number } {
  const top = Math.max(0, metrics.scrollTop - metrics.sectionOffsetTop - PRIMARY_OVERSCAN_PX);
  const bottom = metrics.viewportHeight > 0
    ? Math.max(top, metrics.scrollTop + metrics.viewportHeight - metrics.sectionOffsetTop + PRIMARY_OVERSCAN_PX)
    : Number.POSITIVE_INFINITY;
  return { top, bottom };
}

function extractCodeText(node: unknown): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map((item) => extractCodeText(item)).join("");
  if (isValidElement<{ children?: unknown }>(node)) {
    return extractCodeText(node.props.children);
  }
  return "";
}

function noteToneLabel(item: TimelineItem, t: (key: string) => string): string {
  switch (item.tone) {
    case "completed":
      return t("session.note.completed");
    case "running":
      return t("session.note.running");
    case "waiting":
      return t("session.note.waiting");
    case "idle":
      return t("session.note.idle");
    case "error":
      return t("session.note.error");
    default:
      return t("session.note.default");
  }
}

const COMPACT_STATUS_BODIES = new Set([
  "completed",
  "running",
  "working",
  "waiting",
  "done",
  "idle",
  "offline",
  "error",
]);

function isCompactStatusNote(item: TimelineItem): boolean {
  const body = item.body.trim().toLowerCase();
  const label = item.label.trim().toLowerCase();
  const toneLabel = item.tone?.trim().toLowerCase() ?? "system";

  return COMPACT_STATUS_BODIES.has(body) || body === label || body === toneLabel;
}

function isLowSignalSystemEvent(item: TimelineItem): boolean {
  const body = item.body.trim().toLowerCase();
  const title = item.title.trim().toLowerCase();

  if (isCompactStatusNote(item)) {
    return true;
  }

  return (
    title === "file edit" ||
    body === "file edited" ||
    body.startsWith("edited ") ||
    body.startsWith("file edited")
  );
}

function messageRole(label: string): "user" | "agent" | "assistant" {
  const normalized = label.trim().toLowerCase();
  if (normalized === "user") {
    return "user";
  }
  if (normalized === "assistant") {
    return "assistant";
  }
  return "agent";
}

export function timelineItemModelLabel(item: Pick<TimelineItem, "kind" | "meta">): string | null {
  if (item.kind !== "message") {
    return null;
  }
  const model = item.meta?.model;
  if (typeof model !== "string") {
    return null;
  }
  const normalized = model.replace(/\s+/g, " ").trim();
  return normalized || null;
}

function isExternalTarget(href: string): boolean {
  if (/^https?:\/\//i.test(href)) {
    return true;
  }

  return href.startsWith("/") || /^[.]{1,2}\//.test(href) || /^[A-Za-z0-9_-]+\//.test(href);
}

const REMARK_PLUGINS = [remarkGfm];

const RichTextBlock = memo(function RichTextBlock({ text }: { text: string }) {
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const i18n = useI18n();
  const { cleanedText, chips } = useMemo(
    () => parseMessageBody(text, (key, params) => i18n.t(key, params)),
    [text, i18n],
  );
  const hasMarkdownBody = cleanedText.trim().length > 0;
  const renderableText = useMemo(() => toRenderableMessageBody(text), [text]);

  const copyCodeBlock = useCallback(async (code: string) => {
    setCopiedCode(code);
    try {
      await window.codepal.writeClipboardText(code);
    } catch {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
      } else {
        throw new Error("clipboard unavailable");
      }
    }
    window.setTimeout(() => {
      setCopiedCode((current) => (current === code ? null : current));
    }, 1200);
  }, []);

  const markdownComponents = useMemo(
    () => ({
      a: ({ href, children }: { href?: string; children?: ReactNode }) => {
        const target = typeof href === "string" ? href : "";
        if (!isExternalTarget(target)) {
          return <>{children}</>;
        }
        return (
          <a
            className="session-stream__link"
            href={target}
            target="_blank"
            rel="noreferrer"
            onClick={(event) => {
              event.preventDefault();
              void window.codepal.openExternalTarget(target);
            }}
          >
            {children}
          </a>
        );
      },
      code: ({ className, children }: { className?: string; children?: ReactNode }) => {
        const isBlockCode = typeof className === "string" && className.includes("language-");
        return (
          <code
            className={[
              isBlockCode ? "session-stream__codeblock-code" : "session-stream__code",
              className,
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {children}
          </code>
        );
      },
      pre: ({ children }: { children?: ReactNode }) => {
        const codeText = extractCodeText(children).replace(/\n$/, "");
        const copied = copiedCode === codeText;
        return (
          <div className="session-stream__codeblock-shell">
            <button
              type="button"
              className="session-stream__codeblock-copy"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                void copyCodeBlock(codeText);
              }}
            >
              {copied ? i18n.t("common.copied") : i18n.t("common.copy")}
            </button>
            <div className="session-stream__codeblock-content">
              <pre className="session-stream__codeblock">{children}</pre>
            </div>
          </div>
        );
      },
      p: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
      ul: ({ children }: { children?: ReactNode }) => <ul className="session-stream__list">{children}</ul>,
      strong: ({ children }: { children?: ReactNode }) => <strong className="session-stream__strong">{children}</strong>,
      em: ({ children }: { children?: ReactNode }) => <em className="session-stream__em">{children}</em>,
    }),
    [copiedCode, copyCodeBlock, i18n],
  );

  return (
    <div className="session-stream__richtext">
      {hasMarkdownBody ? (
        <ReactMarkdown
          remarkPlugins={REMARK_PLUGINS}
          components={markdownComponents}
        >
          {renderableText}
        </ReactMarkdown>
      ) : null}
      {chips.length > 0 ? (
        <div className="session-stream__directive-chips" aria-label={i18n.t("session.directives")}>
          {chips.map((chip) => (
            <span key={chip.id} className="session-stream__directive-chip">
              {chip.label}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
});

function looksLikeDiff(text: string): boolean {
  const normalized = text.trimStart();
  return (
    normalized.startsWith("diff --git ") ||
    normalized.startsWith("--- ") ||
    normalized.startsWith("+++ ") ||
    normalized.includes("\n@@ ") ||
    normalized.includes("\nindex ")
  );
}

function normalizeJsonText(text: string): string | null {
  const trimmed = text.trim();
  if (!(trimmed.startsWith("{") || trimmed.startsWith("["))) {
    return null;
  }

  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return null;
  }
}

function diffLineClass(line: string): string {
  if (line.startsWith("diff --git ") || line.startsWith("index ") || line.startsWith("+++ ") || line.startsWith("--- ")) {
    return "session-stream__plaintext-line--meta";
  }
  if (line.startsWith("@@")) {
    return "session-stream__plaintext-line--hunk";
  }
  if (line.startsWith("+")) {
    return "session-stream__plaintext-line--add";
  }
  if (line.startsWith("-")) {
    return "session-stream__plaintext-line--remove";
  }
  return "session-stream__plaintext-line--plain";
}

function ToolTextBlock({ text }: { text: string }) {
  if (looksLikeDiff(text)) {
    return (
      <div className="session-stream__plaintext session-stream__plaintext--diff">
        {text.split("\n").map((line, index) => (
          <span
            key={`${index}:${line}`}
            className={`session-stream__plaintext-line ${diffLineClass(line)}`}
          >
            {line || " "}
          </span>
        ))}
      </div>
    );
  }

  const formattedJson = normalizeJsonText(text);
  if (formattedJson) {
    return (
      <pre className="session-stream__plaintext session-stream__plaintext--json">
        {formattedJson}
      </pre>
    );
  }

  return <pre className="session-stream__plaintext session-stream__plaintext--log">{text}</pre>;
}

function toolBodySummary(text: string): string {
  const compact = text
    .replace(/\s+/g, " ")
    .replace(/\s*([{}[\],:])\s*/g, "$1 ")
    .trim();

  if (!compact) {
    return "";
  }

  return compact;
}

function shouldShowArtifactName(item: TimelineItem): boolean {
  if (!item.toolName) {
    return false;
  }
  return item.toolName.trim().toLowerCase() !== item.label.trim().toLowerCase();
}

export function buildItemRenderKeys(items: TimelineItem[]): string[] {
  const seenCounts = new Map<string, number>();

  return items.map((item) => {
    const currentCount = seenCounts.get(item.id) ?? 0;
    seenCounts.set(item.id, currentCount + 1);
    return `${item.id}::${currentCount}`;
  });
}

export function buildPrimaryRenderEntries(
  primaryItems: TimelineItem[],
  sessionStatus: SessionStatus,
  typingLabel: string,
): PrimaryRenderEntry[] {
  const primaryItemRenderKeys = buildItemRenderKeys(primaryItems);
  const renderedPrimaryItems =
    sessionStatus === "running" && primaryItems.length > 0
      ? [
          ...primaryItems,
          {
            id: "session-stream-typing-indicator",
            kind: "message" as const,
            source: "assistant" as const,
            label: "Assistant",
            title: "Assistant",
            body: typingLabel,
            timestamp: Number.MAX_SAFE_INTEGER,
          },
        ]
      : primaryItems;

  return renderedPrimaryItems.map((item, index) => ({
    renderKey:
      item.id === "session-stream-typing-indicator"
        ? item.id
        : (primaryItemRenderKeys[index] ?? `${item.id}::${index}`),
    item,
    isTypingItem: item.id === "session-stream-typing-indicator",
  }));
}

export function buildPrimaryDisplayItems(
  primaryItems: TimelineItem[],
  sessionStatus: SessionStatus,
  typingLabel: string,
): PrimaryDisplayItem[] {
  const entries = buildPrimaryRenderEntries(primaryItems, sessionStatus, typingLabel);
  const displayItems: PrimaryDisplayItem[] = [];
  let index = 0;

  while (index < entries.length) {
    const current = entries[index];
    if (current.item.kind !== "tool") {
      displayItems.push({
        kind: "item",
        renderKey: current.renderKey,
        entry: current,
      });
      index += 1;
      continue;
    }

    const toolItems: TimelineItem[] = [];
    const firstToolIndex = index;
    while (index < entries.length && entries[index].item.kind === "tool") {
      toolItems.push(entries[index].item);
      index += 1;
    }

    const toolGroup: ToolGroupDisplayItem = {
      renderKey: `tool-group:${entries[firstToolIndex].renderKey}`,
      items: toolItems,
      activeArtifact: sessionStatus === "running" && firstToolIndex === 0,
    };
    const previous = displayItems[displayItems.length - 1];

    if (
      previous?.kind === "item" &&
      previous.entry.item.kind === "message" &&
      messageRole(previous.entry.item.label) !== "user"
    ) {
      previous.attachedToolGroup = toolGroup;
      continue;
    }

    displayItems.push({
      kind: "tool-group",
      ...toolGroup,
    });
  }

  return displayItems;
}

export function summarizeToolGroup(items: TimelineItem[], i18n = createI18nValue("en")) {
  const toolLabels = items
    .map((item) => item.toolName?.trim() || item.label.trim() || item.title.trim())
    .filter((label) => label.length > 0);
  const uniqueToolCount = new Set(toolLabels).size;
  const latestToolLabel = toolLabels.at(-1) ?? i18n.t("stream.tools");
  const phaseCounts = items.reduce(
    (counts, item) => {
      if (item.toolPhase === "call") {
        counts.call += 1;
      } else if (item.toolPhase === "result") {
        counts.result += 1;
      }
      return counts;
    },
    { call: 0, result: 0 },
  );

  const quantity = (key: string, n: number) => i18n.t(key, { n, s: n === 1 ? "" : "s" });
  const phases = [
    phaseCounts.call && quantity("stream.callCount", phaseCounts.call),
    phaseCounts.result && quantity("stream.resultCount", phaseCounts.result),
  ].filter(Boolean);
  const unclassified = items.length - phaseCounts.call - phaseCounts.result;
  if (unclassified) phases.push(quantity("stream.eventCount", unclassified));
  const latest = i18n.t("stream.latestTool", { name: latestToolLabel });
  const callLabel = phases.join(" · ");
  const toolLabel = quantity("stream.toolCount", uniqueToolCount);

  return {
    count: items.length,
    uniqueToolCount,
    latestToolLabel,
    phaseCounts,
    callLabel,
    toolLabel,
    latest,
    summary: [callLabel, toolLabel, latest].filter(Boolean).join(" · "),
  };
}

function estimatePrimaryEntryHeight(entry: PrimaryRenderEntry): number {
  if (entry.isTypingItem) {
    return 76;
  }

  const { item } = entry;
  if (item.kind === "tool") {
    const lineCount = item.body.split("\n").length;
    return Math.max(88, Math.min(220, 72 + lineCount * 16));
  }

  const bodyLength = item.body.trim().length;
  const estimatedLines = Math.max(1, Math.ceil(bodyLength / 72));
  return Math.max(74, Math.min(260, 54 + estimatedLines * 22));
}

export function calculateVirtualWindow(
  offsets: number[],
  heights: number[],
  visibleTop: number,
  visibleBottom: number,
): { startIndex: number; endIndex: number } {
  if (offsets.length === 0 || heights.length === 0) {
    return { startIndex: 0, endIndex: -1 };
  }

  // Both edges are monotonic. Seek straight to a distant page on a scrollbar drag.
  let low = 0;
  let high = offsets.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (offsets[mid] + heights[mid] < visibleTop) low = mid + 1;
    else high = mid;
  }
  const startIndex = Math.min(low, offsets.length - 1);
  high = offsets.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (offsets[mid] <= visibleBottom) low = mid + 1;
    else high = mid;
  }
  // Include the next row to cover fractional scroll positions.
  return { startIndex, endIndex: Math.min(low, offsets.length - 1) };
}

function ToolGroupRows({ items }: { items: TimelineItem[] }) {
  const { t } = useI18n();
  return (
    <div className="session-stream__artifact-group-list">
      {items.map((item) => {
        const toolLabel = item.toolName?.trim() || item.label.trim() || item.title.trim();
        const phaseLabel = item.toolPhase ? t(item.toolPhase === "call" ? "insight.call" : "insight.return") : "—";
        return (
          <div key={item.id} className="session-stream__artifact-group-row" title={item.body}>
            <span className="session-stream__artifact-group-tool">{toolLabel}</span>
            <span className="session-stream__artifact-group-phase">{phaseLabel}</span>
            <span className="session-stream__artifact-group-body">
              {toolBodySummary(item.body)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function ToolGroupMarker({
  renderKey,
  items,
  expanded,
  onToggle,
}: {
  renderKey: string;
  items: TimelineItem[];
  expanded: boolean;
  onToggle: (renderKey: string) => void;
}) {
  const i18n = useI18n();
  const summary = summarizeToolGroup(items, i18n);
  const actionLabel = `${expanded ? i18n.t("session.collapse") : i18n.t("session.expand")} ${
    summary.callLabel
  }, ${summary.latest}`;

  return (
    <div className={`session-stream__tool-marker ${expanded ? "session-stream__tool-marker--expanded" : ""}`}>
      <button
        type="button"
        className="session-stream__tool-marker-button"
        aria-expanded={expanded}
        aria-label={actionLabel}
        title={summary.summary}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onToggle(renderKey);
        }}
      >
        <span className="session-stream__tool-marker-dot" aria-hidden="true" />
        <span className="session-stream__tool-marker-label">{i18n.t("stream.tools")}</span>
        <span className="session-stream__tool-marker-count">{summary.callLabel}</span>
        <span className="session-stream__tool-marker-summary">{summary.latestToolLabel}</span>
        <span className="session-stream__tool-marker-action">
          {expanded ? i18n.t("session.collapse") : i18n.t("session.expand")}
        </span>
      </button>
      {expanded ? <ToolGroupRows items={items} /> : null}
    </div>
  );
}

function PrimaryStreamItem({
  entry,
  entryIndex,
  primaryItems,
  sessionStatus,
  attachedToolGroup,
  expandedTools,
  expandedToolGroups,
  onToggleTool,
  onToggleToolGroup,
}: {
  entry: PrimaryRenderEntry;
  entryIndex: number;
  primaryItems: TimelineItem[];
  sessionStatus: SessionStatus;
  attachedToolGroup?: ToolGroupDisplayItem;
  expandedTools: Record<string, boolean>;
  expandedToolGroups: Record<string, boolean>;
  onToggleTool: (renderKey: string) => void;
  onToggleToolGroup: (renderKey: string) => void;
}) {
  const i18n = useI18n();
  const { item, isTypingItem, renderKey } = entry;
  const modelLabel = timelineItemModelLabel(item);

  if (item.kind === "message") {
    return (
      <div
        className={`session-stream__item session-stream__item--message session-stream__item--message-${messageRole(item.label)} ${
          isTypingItem ? "session-stream__item--typing" : ""
        }`}
        data-timeline-anchor="true"
        data-timeline-id={renderKey}
      >
        <div className="session-stream__header">
          <span className="session-stream__label">{item.label}</span>
          {modelLabel ? (
            <span className="session-stream__model-badge" title={`Model: ${modelLabel}`}>
              {modelLabel}
            </span>
          ) : null}
        </div>
        <div className="session-stream__body">
          {isTypingItem ? (
            <div className="session-stream__typing-indicator" aria-label={i18n.t("session.agentTyping")}>
              <span className="session-stream__typing-text">{i18n.t("session.typing")}</span>
              <span className="session-stream__typing-dots" aria-hidden="true" />
            </div>
          ) : (
            <RichTextBlock text={item.body} />
          )}
        </div>
        {attachedToolGroup ? (
          <ToolGroupMarker
            renderKey={attachedToolGroup.renderKey}
            items={attachedToolGroup.items}
            expanded={expandedToolGroups[attachedToolGroup.renderKey] ?? false}
            onToggle={onToggleToolGroup}
          />
        ) : null}
      </div>
    );
  }

  const expanded = expandedTools[renderKey] ?? false;
  const activeArtifact =
    sessionStatus === "running" &&
    !primaryItems.slice(0, entryIndex).some((candidate) => candidate.kind === "tool");

  const artifactPhaseClass = item.toolPhase
    ? `session-stream__item--artifact-${item.toolPhase.toLowerCase()}`
    : "";

  return (
    <div
      className={`session-stream__item session-stream__item--artifact ${artifactPhaseClass} ${
        activeArtifact ? "session-stream__item--artifact-active" : ""
      }`}
      data-timeline-anchor="true"
      data-timeline-id={renderKey}
    >
      <div className="session-stream__artifact-accent" aria-hidden="true" />
      <div className="session-stream__artifact-copy">
        <div className="session-stream__header">
          <span className="session-stream__artifact-kicker">{i18n.t("session.execution")}</span>
          <span className="session-stream__label">{item.label}</span>
          {shouldShowArtifactName(item) ? (
            <span className="session-stream__artifact-name">{item.toolName}</span>
          ) : null}
          {item.toolPhase ? (
            <span className="session-stream__artifact-type">{item.toolPhase}</span>
          ) : null}
          {item.body.length > 72 || item.body.includes("\n") ? (
            <button
              type="button"
              className="session-stream__artifact-toggle"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onToggleTool(renderKey);
              }}
            >
              {expanded ? i18n.t("session.collapse") : i18n.t("session.expand")}
            </button>
          ) : null}
        </div>
        <div className="session-stream__body">
          <div className="session-stream__artifact-body-shell">
            {expanded ? (
              <div className="session-stream__artifact-body session-stream__artifact-body--expanded">
                <ToolTextBlock text={item.body} />
              </div>
            ) : (
              <div className="session-stream__artifact-summary" title={item.body}>
                {toolBodySummary(item.body)}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function ToolGroupItem({
  renderKey,
  items,
  activeArtifact,
  expanded,
  onToggle,
}: {
  renderKey: string;
  items: TimelineItem[];
  activeArtifact: boolean;
  expanded: boolean;
  onToggle: (renderKey: string) => void;
}) {
  const i18n = useI18n();
  const summary = summarizeToolGroup(items, i18n);

  return (
    <div
      className={`session-stream__item session-stream__item--artifact session-stream__item--artifact-group ${
        activeArtifact ? "session-stream__item--artifact-active" : ""
      } ${expanded ? "session-stream__item--artifact-group-expanded" : "session-stream__item--artifact-group-collapsed"}`}
      data-timeline-anchor="true"
      data-timeline-id={renderKey}
    >
      <div className="session-stream__artifact-accent" aria-hidden="true" />
      <div className="session-stream__artifact-copy">
        {!expanded ? (
          <div className="session-stream__header">
            <span className="session-stream__label">{i18n.t("stream.tools")}</span>
            <span
              className="session-stream__artifact-group-summary session-stream__artifact-group-summary--inline"
              title={summary.summary}
            >
              <span className="session-stream__artifact-group-summary-text">{summary.summary}</span>
            </span>
            <button
              type="button"
              className="session-stream__artifact-toggle"
              aria-expanded={false}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onToggle(renderKey);
              }}
            >
              {i18n.t("session.expand")}
            </button>
          </div>
        ) : (
          <>
            <div className="session-stream__header">
              <span className="session-stream__artifact-kicker">{i18n.t("session.execution")}</span>
              <span className="session-stream__label">{i18n.t("stream.tools")}</span>
              <span className="session-stream__artifact-type">{summary.callLabel}</span>
              <span className="session-stream__artifact-name">{summary.latestToolLabel}</span>
              <button
                type="button"
                className="session-stream__artifact-toggle"
                aria-expanded={true}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onToggle(renderKey);
                }}
              >
                {i18n.t("session.collapse")}
              </button>
            </div>
            <div className="session-stream__body">
              <ToolGroupRows items={items} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export const HoverDetails = memo(function HoverDetails({ items, sessionStatus, scrollContainerRef }: HoverDetailsProps) {
  const i18n = useI18n();
  const chronologicalItems = useMemo(() => [...items].reverse(), [items]);
  const primaryItems = useMemo(
    () => chronologicalItems.filter((item) => item.kind === "message" || item.kind === "tool"),
    [chronologicalItems],
  );
  const notes = useMemo(
    () =>
      chronologicalItems
        .filter((item) => item.kind === "note" || item.kind === "system")
        .filter((item) => !(primaryItems.length > 0 && isLowSignalSystemEvent(item))),
    [chronologicalItems, primaryItems.length],
  );
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [expandedToolGroups, setExpandedToolGroups] = useState<Record<string, boolean>>({});
  const primarySectionRef = useRef<HTMLDivElement | null>(null);
  const itemNodesRef = useRef(new Map<string, HTMLElement>());
  const measuredHeightsRef = useRef<Record<string, number>>({});
  const layoutRef = useRef<{ indices: Map<string, number>; offsets: number[]; heights: number[] }>({
    indices: new Map(), offsets: [], heights: [],
  });
  const renderedRangeRef = useRef({ startIndex: 0, endIndex: -1 });
  const scrollCorrectionRef = useRef(0);
  const pinBottomRef = useRef(false);
  const scheduleSyncRef = useRef<(() => void) | null>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const [metricsVersion, setMetricsVersion] = useState(0);
  const [scrollMetrics, setScrollMetrics] = useState<ScrollMetrics>({
    scrollTop: 0,
    viewportHeight: 0,
    sectionOffsetTop: 0,
  });

  const primaryDisplayItems = useMemo(
    () => buildPrimaryDisplayItems(primaryItems, sessionStatus, i18n.t("session.typing")),
    [primaryItems, sessionStatus, i18n],
  );
  const shouldVirtualize =
    primaryDisplayItems.length >= PRIMARY_VIRTUALIZATION_THRESHOLD && Boolean(scrollContainerRef?.current);

  function toggleTool(renderKey: string) {
    setExpandedTools((current) => ({
      ...current,
      [renderKey]: !current[renderKey],
    }));
  }

  function toggleToolGroup(renderKey: string) {
    setExpandedToolGroups((current) => ({
      ...current,
      [renderKey]: !current[renderKey],
    }));
  }

  useEffect(() => {
    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      let changed = false;
      const container = scrollContainerRef?.current;
      const viewportTop = container?.getBoundingClientRect().top;
      const atBottom = container
        ? container.scrollHeight - container.scrollTop - container.clientHeight <= 4
        : false;
      for (const entry of entries) {
        const key = entry.target.getAttribute("data-render-key");
        if (!key) {
          continue;
        }
        const nextHeight = Math.ceil(entry.contentRect.height);
        if (nextHeight > 0 && measuredHeightsRef.current[key] !== nextHeight) {
          const index = layoutRef.current.indices.get(key);
          const laidOut = index !== undefined ? layoutRef.current.heights[index] : undefined;
          // An item above the viewport changing height would push the content the reader
          // is looking at; keep it in place by moving the scroll position by the same amount.
          // A reader parked at the bottom stays at the bottom instead.
          if (atBottom) {
            pinBottomRef.current = true;
          } else if (
            laidOut !== undefined &&
            viewportTop !== undefined &&
            entry.target.getBoundingClientRect().top < viewportTop
          ) {
            scrollCorrectionRef.current += nextHeight - laidOut;
          }
          measuredHeightsRef.current[key] = nextHeight;
          changed = true;
        }
      }
      if (changed) {
        setMetricsVersion((current) => current + 1);
      }
    });

    resizeObserverRef.current = observer;
    itemNodesRef.current.forEach((node) => observer.observe(node));
    return () => {
      resizeObserverRef.current = null;
      observer.disconnect();
    };
  }, [scrollContainerRef]);

  useEffect(() => {
    const activeKeys = new Set(
      primaryDisplayItems.map((entry) =>
        entry.kind === "item" ? entry.entry.renderKey : entry.renderKey,
      ),
    );
    for (const cachedKey of Object.keys(measuredHeightsRef.current)) {
      if (!activeKeys.has(cachedKey)) {
        delete measuredHeightsRef.current[cachedKey];
      }
    }
  }, [primaryDisplayItems]);

  useLayoutEffect(() => {
    const correction = scrollCorrectionRef.current;
    scrollCorrectionRef.current = 0;
    const pinBottom = pinBottomRef.current;
    pinBottomRef.current = false;
    const container = scrollContainerRef?.current;
    if (pinBottom && container && shouldVirtualize) {
      container.scrollTop = container.scrollHeight;
    } else if (correction !== 0 && container && shouldVirtualize) {
      container.scrollTop += correction;
    }
    scheduleSyncRef.current?.();
  }, [metricsVersion, scrollContainerRef, shouldVirtualize]);

  useEffect(() => {
    if (!shouldVirtualize) {
      return;
    }

    const container = scrollContainerRef?.current;
    const section = primarySectionRef.current;
    if (!container || !section) {
      return;
    }

    let frame = 0;
    const syncMetrics = () => {
      frame = 0;
      const next = {
        scrollTop: container.scrollTop,
        viewportHeight: container.clientHeight,
        sectionOffsetTop: section.offsetTop,
      };
      // Re-render only when the mounted slice actually changes, not on every scrolled pixel.
      const { offsets, heights } = layoutRef.current;
      const bounds = virtualBounds(next);
      const range = Number.isFinite(bounds.bottom)
        ? calculateVirtualWindow(offsets, heights, bounds.top, bounds.bottom)
        : { startIndex: 0, endIndex: offsets.length - 1 };
      const rendered = renderedRangeRef.current;
      if (range.startIndex === rendered.startIndex && range.endIndex === rendered.endIndex) return;
      setScrollMetrics(next);
    };
    const scheduleSync = () => {
      if (frame === 0) frame = window.requestAnimationFrame(syncMetrics);
    };
    scheduleSyncRef.current = scheduleSync;

    setScrollMetrics({
      scrollTop: container.scrollTop,
      viewportHeight: container.clientHeight,
      sectionOffsetTop: section.offsetTop,
    });

    container.addEventListener("scroll", scheduleSync, { passive: true });
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(scheduleSync)
        : null;
    observer?.observe(container);
    observer?.observe(section);

    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      scheduleSyncRef.current = null;
      container.removeEventListener("scroll", scheduleSync);
      observer?.disconnect();
    };
  }, [scrollContainerRef, shouldVirtualize]);

  // React 19 callback-ref cleanup keeps surviving rows observed while the window slides.
  const registerPrimaryItemNode = useCallback((node: HTMLDivElement | null) => {
    const key = node?.dataset.renderKey;
    if (!node || !key) return;
    itemNodesRef.current.set(key, node);
    resizeObserverRef.current?.observe(node);
    return () => {
      resizeObserverRef.current?.unobserve(node);
      itemNodesRef.current.delete(key);
    };
  }, []);

  const layout = useMemo(() => {
    if (!shouldVirtualize) return { heights: [], offsets: [], indices: new Map<string, number>(), totalHeight: 0 };
    const heights = primaryDisplayItems.map((entry) => {
      const renderKey = entry.kind === "item" ? entry.entry.renderKey : entry.renderKey;
      if (entry.kind === "tool-group") {
        const expanded = expandedToolGroups[renderKey] ?? false;
        return measuredHeightsRef.current[renderKey] ?? (expanded ? Math.max(90, 60 + entry.items.length * 26) : 42);
      }
      const attached = entry.attachedToolGroup;
      const attachedHeight = attached
        ? expandedToolGroups[attached.renderKey]
          ? Math.max(56, 32 + attached.items.length * 26)
          : 26
        : 0;
      return measuredHeightsRef.current[renderKey] ?? estimatePrimaryEntryHeight(entry.entry) + attachedHeight;
    });
    const offsets: number[] = [];
    let cursor = 0;
    for (let index = 0; index < heights.length; index += 1) {
      offsets.push(cursor);
      cursor += heights[index] + (index < heights.length - 1 ? PRIMARY_ITEM_GAP_PX : 0);
    }
    const totalHeight = cursor;
    const indices = new Map(primaryDisplayItems.map((entry, index) => [entry.renderKey, index]));
    return { offsets, heights, totalHeight, indices };
  }, [primaryDisplayItems, expandedToolGroups, shouldVirtualize, metricsVersion]);

  let primaryContent: JSX.Element;
  if (!shouldVirtualize) {
    primaryContent = (
      <div ref={primarySectionRef} className="session-stream__section session-stream__section--primary">
        {primaryDisplayItems.map((entry, index) =>
          entry.kind === "tool-group" ? (
            <ToolGroupItem
              key={entry.renderKey}
              renderKey={entry.renderKey}
              items={entry.items}
              activeArtifact={entry.activeArtifact}
              expanded={expandedToolGroups[entry.renderKey] ?? false}
              onToggle={toggleToolGroup}
            />
          ) : (
            <PrimaryStreamItem
              key={entry.renderKey}
              entry={entry.entry}
              entryIndex={index}
              primaryItems={primaryItems}
              sessionStatus={sessionStatus}
              attachedToolGroup={entry.attachedToolGroup}
              expandedTools={expandedTools}
              expandedToolGroups={expandedToolGroups}
              onToggleTool={toggleTool}
              onToggleToolGroup={toggleToolGroup}
            />
          ),
        )}
      </div>
    );
  } else {
    const { offsets, heights, totalHeight } = layout;
    const { top: visibleTop, bottom: visibleBottom } = virtualBounds(scrollMetrics);
    const { startIndex, endIndex } =
      Number.isFinite(visibleBottom)
        ? calculateVirtualWindow(offsets, heights, visibleTop, visibleBottom)
        // The log opens at the latest message. Never parse the whole history for the first frame.
        : calculateVirtualWindow(offsets, heights, Math.max(0, totalHeight - 2 * PRIMARY_OVERSCAN_PX), totalHeight);
    layoutRef.current = layout;
    renderedRangeRef.current = { startIndex, endIndex };
    const visibleEntries = primaryDisplayItems.slice(startIndex, endIndex + 1);

    primaryContent = (
      <div ref={primarySectionRef} className="session-stream__section session-stream__section--primary">
        <div className="session-stream__virtual-viewport" style={{ height: `${totalHeight}px` }}>
          {visibleEntries.map((entry, visibleIndex) => {
            const absoluteIndex = startIndex + visibleIndex;
            const renderKey = entry.kind === "item" ? entry.entry.renderKey : entry.renderKey;
            return (
              <div
                key={renderKey}
                ref={registerPrimaryItemNode}
                data-render-key={renderKey}
                className="session-stream__virtual-item"
                style={{ top: `${offsets[absoluteIndex]}px` }}
                data-timeline-anchor="true"
                data-timeline-id={renderKey}
              >
                {entry.kind === "tool-group" ? (
                  <ToolGroupItem
                    renderKey={entry.renderKey}
                    items={entry.items}
                    activeArtifact={entry.activeArtifact}
                    expanded={expandedToolGroups[entry.renderKey] ?? false}
                    onToggle={toggleToolGroup}
                  />
                ) : (
                  <PrimaryStreamItem
                    entry={entry.entry}
                    entryIndex={absoluteIndex}
                    primaryItems={primaryItems}
                    sessionStatus={sessionStatus}
                    attachedToolGroup={entry.attachedToolGroup}
                    expandedTools={expandedTools}
                    expandedToolGroups={expandedToolGroups}
                    onToggleTool={toggleTool}
                    onToggleToolGroup={toggleToolGroup}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="session-stream" role="region" aria-label={i18n.t("session.activityStream")}>
      {items.length === 0 ? (
        <div className="session-stream__empty">{i18n.t("session.noDetails")}</div>
      ) : (
        <>
          {primaryContent}
          {notes.length > 0 ? (
            <div className="session-stream__section session-stream__section--notes">
              {notes.map((item) => (
                <div
                  key={item.id}
                  className="session-stream__item session-stream__item--note"
                  data-timeline-anchor="true"
                  data-timeline-id={item.id}
                >
                  <div className={`session-stream__note session-stream__note--${item.tone ?? "system"}`}>
                    <span className="session-stream__note-dot" aria-hidden="true" />
                    <span className="session-stream__note-body">{item.body}</span>
                    <span className="session-stream__note-meta">{noteToneLabel(item, i18n.t)}</span>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
});
