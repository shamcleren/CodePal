import crypto from "node:crypto";
import {
  defaultOtlpExporterSettings,
  resolveOtlpTracesEndpoint,
  type OtlpExporterSettings,
  type OtlpExporterStatus,
  type OtlpExporterSyncResult,
  type OtlpExporterTestResult,
} from "../../shared/appSettings";
import { redactSensitiveText } from "../../shared/handoffPack";
import { isUnknownProjectPath, projectDisplayName } from "../../shared/projectAttribution";
import { detectToolThrash } from "../../shared/sessionDiagnostics";
import type { ActivityItem, SessionRecord } from "../../shared/sessionTypes";
import type { AnalysisGeneration } from "../history/sessionActivityAnalysis";

const MAX_OTLP_FIELD_CHARS = 65_536;
const DEFAULT_DEBOUNCE_MS = 5_000;
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_SPANS_PER_REQUEST = 200;
const OTLP_EXPORT_SCHEMA_VERSION = 3;
const TURN_CACHE_AUDIT_MIN_TOKENS = 20_000;
const TURN_LOW_CACHE_HIT_RATIO = 0.25;
const TURN_COST_SPIKE_USD = 1.0;
const SESSION_BLOAT_CACHED_TOKENS = 100_000_000;
const PRE_TURN_WINDOW_MS = 5 * 60 * 1000;
const GENERATION_GAP_SPLIT_MS = 30 * 60 * 1000;
const ACTIVE_GAP_CAP_MS = 5 * 60 * 1000;

function sanitizeLangfuseEnvironment(tool: string): string {
  const cleaned = tool
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  if (!cleaned || cleaned.startsWith("langfuse")) return "codepal";
  return cleaned;
}

type TurnDiagnosticsSummary = {
  tags: string[];
  level: "DEFAULT" | "WARNING" | "ERROR";
  statusMessage?: string;
  toolErrorCount: number;
  turnCostUsd: number;
  cacheHitRatio: number | null;
  cumulativeCachedTokens: number;
};

function computeTurnDiagnostics(
  turn: TurnBucket,
  toolSpans: PairedToolSpan[],
  rootHasError: boolean,
  cumulativeCachedTokensBefore: number,
): TurnDiagnosticsSummary {
  const diagTags: string[] = [];
  const reasons: string[] = [];
  let level: "DEFAULT" | "WARNING" | "ERROR" = "DEFAULT";

  const toolErrorCount = toolSpans.filter((t) => t.isError).length;
  const thrash = detectToolThrash(turn.toolItems);
  if (thrash) {
    diagTags.push("diag:tool_thrash");
    reasons.push(`Tool thrash (${thrash.toolName} x${thrash.errorCount})`);
    level = "ERROR";
  } else if (toolErrorCount > 0) {
    diagTags.push("diag:tool_error");
    reasons.push(`${toolErrorCount} tool error${toolErrorCount > 1 ? "s" : ""}`);
    level = "WARNING";
  }

  if (rootHasError) {
    diagTags.push("diag:turn_error");
    const errText = shortLine(turn.errorItems[0]?.body, 100);
    reasons.push(errText ? `Turn error: ${errText}` : "Turn ended with error");
    level = "ERROR";
  }

  let inputTokens = 0;
  let cacheReadTokens = 0;
  let turnCostUsd = 0;
  for (const gen of turn.generations) {
    inputTokens += Math.max(0, gen.inputTokens);
    cacheReadTokens += Math.max(0, gen.cacheReadTokens);
    if (gen.cost !== null && Number.isFinite(gen.cost) && gen.cost > 0) {
      turnCostUsd += gen.cost;
    }
  }

  const cumulativeCachedTokens = cumulativeCachedTokensBefore + cacheReadTokens;
  const cacheDenom = inputTokens + cacheReadTokens;
  const cacheHitRatio = cacheDenom > 0 ? cacheReadTokens / cacheDenom : null;
  // Skip turn 0 cold-start where prompt cache cannot exist yet.
  if (
    turn.index > 0 &&
    cacheDenom >= TURN_CACHE_AUDIT_MIN_TOKENS &&
    cacheHitRatio !== null &&
    cacheHitRatio < TURN_LOW_CACHE_HIT_RATIO
  ) {
    diagTags.push("diag:cache_drop");
    reasons.push(`Cache hit dropped to ${Math.round(cacheHitRatio * 100)}%`);
    if (level === "DEFAULT") level = "WARNING";
  }

  if (turnCostUsd >= TURN_COST_SPIKE_USD) {
    diagTags.push("diag:cost_spike");
    reasons.push(`Turn cost $${turnCostUsd.toFixed(2)}`);
    if (level === "DEFAULT") level = "WARNING";
  }

  if (turn.generations.length > 0 && cumulativeCachedTokens >= SESSION_BLOAT_CACHED_TOKENS) {
    diagTags.push("diag:session_bloat");
    const millions = Math.round(cumulativeCachedTokens / 1_000_000);
    reasons.push(`Session snowball (${millions}M cumulative cached tokens)`);
    if (level === "DEFAULT") level = "WARNING";
  }

  return {
    tags: diagTags,
    level,
    ...(reasons.length > 0 ? { statusMessage: reasons.join(" · ") } : {}),
    toolErrorCount,
    turnCostUsd,
    cacheHitRatio,
    cumulativeCachedTokens,
  };
}

function computeTurnActiveMs(turn: TurnBucket, toolSpans: PairedToolSpan[]): number {
  const timestamps: number[] = [];
  for (const m of turn.userMessages) timestamps.push(m.timestamp);
  for (const m of turn.assistantMessages) timestamps.push(m.timestamp);
  for (const e of turn.errorItems) timestamps.push(e.timestamp);
  for (const t of toolSpans) {
    timestamps.push(t.startMs);
    timestamps.push(t.endMs);
  }
  for (const g of turn.generations) timestamps.push(g.timestamp);
  if (timestamps.length <= 1) {
    return Math.max(0, turn.endMs - turn.startMs);
  }
  timestamps.sort((a, b) => a - b);
  let activeMs = 0;
  for (let i = 1; i < timestamps.length; i += 1) {
    const gap = Math.max(0, timestamps[i] - timestamps[i - 1]);
    activeMs += Math.min(gap, ACTIVE_GAP_CAP_MS);
  }
  return activeMs;
}

export type OtlpExportSessionMeta = {
  id: string;
  tool: string;
  status: string;
  title?: string | null;
  latestTask?: string | null;
  model?: string | null;
  projectPath?: string | null;
  projectName?: string | null;
  startedAt?: number | null;
  updatedAt: number;
};

export type OtlpExportSessionBundle = {
  session: OtlpExportSessionMeta;
  items: ActivityItem[];
  generations: AnalysisGeneration[];
};

export type OtlpKeyValue = {
  key: string;
  value:
    | { stringValue: string }
    | { intValue: string }
    | { doubleValue: number }
    | { boolValue: boolean }
    | { arrayValue: { values: Array<{ stringValue: string }> } };
};

export type OtlpExportSpan = {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: number;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: OtlpKeyValue[];
  status?: { code: number; message?: string };
};

export type OtlpExportTurnBatch = {
  turnKey: string;
  fingerprint: string;
  traceId: string;
  spans: OtlpExportSpan[];
};

export type OtlpTracePayload = {
  resourceSpans: Array<{
    resource: { attributes: OtlpKeyValue[] };
    scopeSpans: Array<{
      scope: { name: string; version: string };
      spans: OtlpExportSpan[];
    }>;
  }>;
};

type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  },
) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

export type OtlpExporterDeps = {
  getSessionBundle: (sessionId: string) => OtlpExportSessionBundle | null;
  listRecentSessionIds: (limit: number) => string[];
  getMetaValue?: (key: string) => string | null;
  setMetaValue?: (key: string, value: string) => void;
  fetchImpl?: FetchLike;
  debounceMs?: number;
  serviceVersion?: string;
};

function sha256Hex(input: string): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

function deterministicTraceId(seed: string): string {
  return sha256Hex(`trace:${seed}`).slice(0, 32);
}

function deterministicSpanId(seed: string): string {
  return sha256Hex(`span:${seed}`).slice(0, 16);
}

function msToNanoString(ms: number): string {
  const safe = Number.isFinite(ms) && ms > 0 ? Math.floor(ms) : Date.now();
  return `${safe}000000`;
}

function strKv(key: string, value: string): OtlpKeyValue {
  return { key, value: { stringValue: value } };
}

function intKv(key: string, value: number): OtlpKeyValue {
  return { key, value: { intValue: String(Math.max(0, Math.round(value))) } };
}

function strArrayKv(key: string, values: string[]): OtlpKeyValue {
  return {
    key,
    value: {
      arrayValue: {
        values: values.map((entry) => ({ stringValue: entry })),
      },
    },
  };
}

function clipField(raw: string, redact: boolean): string {
  const processed = redact ? redactSensitiveText(raw) : raw;
  if (processed.length <= MAX_OTLP_FIELD_CHARS) return processed;
  return `${processed.slice(0, MAX_OTLP_FIELD_CHARS - 1)}…`;
}

function inferProvider(tool: string, model?: string | null): string {
  const m = (model ?? "").toLowerCase();
  if (m.includes("claude")) return "anthropic";
  if (m.includes("gpt") || m.includes("o1") || m.includes("o3") || m.includes("o4") || m.includes("codex")) {
    return "openai";
  }
  if (m.includes("gemini")) return "google";
  if (m.includes("deepseek")) return "deepseek";
  const t = tool.trim().toLowerCase();
  if (t === "claude") return "anthropic";
  if (t === "codex") return "openai";
  if (t === "antigravity" || t === "gemini") return "google";
  return t || "codepal";
}

function shortLine(text: string | undefined | null, max = 80): string {
  if (!text) return "";
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length <= max) return compact;
  return `${compact.slice(0, max - 1)}…`;
}

type TurnBucket = {
  index: number;
  turnKey: string;
  startMs: number;
  endMs: number;
  userMessages: ActivityItem[];
  assistantMessages: ActivityItem[];
  toolItems: ActivityItem[];
  subagentItems: ActivityItem[];
  errorItems: ActivityItem[];
  generations: AnalysisGeneration[];
  itemIds: string[];
};

function mergeLiveAndStoredItems(
  stored: readonly ActivityItem[],
  live?: readonly ActivityItem[],
): ActivityItem[] {
  if (!live || live.length === 0) {
    return [...stored].sort((a, b) => a.timestamp - b.timestamp);
  }
  const byId = new Map<string, ActivityItem>();
  for (const item of stored) byId.set(item.id, item);
  for (const item of live) {
    if (!byId.has(item.id)) byId.set(item.id, item);
  }
  return [...byId.values()].sort((a, b) => a.timestamp - b.timestamp);
}

export function mergeSessionExportBundle(
  stored: OtlpExportSessionBundle | null,
  liveSession?: SessionRecord | null,
): OtlpExportSessionBundle | null {
  if (!stored && !liveSession) return null;
  if (!stored && liveSession) {
    return {
      session: {
        id: liveSession.id,
        tool: liveSession.tool,
        status: liveSession.status,
        title: liveSession.title,
        latestTask: liveSession.task,
        model: liveSession.model,
        projectPath: liveSession.projectPath,
        projectName: liveSession.projectName,
        startedAt: liveSession.startedAt,
        updatedAt: liveSession.updatedAt,
      },
      items: mergeLiveAndStoredItems(liveSession.activityItems ?? []),
      generations: [],
    };
  }
  if (!stored) return null;
  if (!liveSession) return stored;
  return {
    session: {
      ...stored.session,
      status: liveSession.status || stored.session.status,
      title: liveSession.title ?? stored.session.title,
      latestTask: liveSession.task ?? stored.session.latestTask,
      model: liveSession.model ?? stored.session.model,
      projectPath: liveSession.projectPath ?? stored.session.projectPath,
      projectName: liveSession.projectName ?? stored.session.projectName,
      updatedAt: Math.max(stored.session.updatedAt, liveSession.updatedAt),
    },
    items: mergeLiveAndStoredItems(stored.items, liveSession.activityItems),
    generations: stored.generations,
  };
}

function isSubstantiveTurnItem(item: ActivityItem): boolean {
  if (item.kind === "message" && (item.source === "user" || item.source === "assistant")) return true;
  if (item.kind === "tool") return true;
  if (item.meta?.subagent && typeof item.meta.subagent === "object") return true;
  if (item.tone === "error") return true;
  return false;
}

function clusterGenerationsIntoBuckets(
  prefix: string,
  gens: readonly AnalysisGeneration[],
): TurnBucket[] {
  if (gens.length === 0) return [];
  const sorted = [...gens].sort((a, b) => a.timestamp - b.timestamp);
  const clustered: TurnBucket[] = [];
  let active: TurnBucket | null = null;
  for (const gen of sorted) {
    if (!active || gen.timestamp - active.endMs > GENERATION_GAP_SPLIT_MS) {
      active = {
        index: 0,
        turnKey: `${prefix}:${gen.timestamp}`,
        startMs: gen.timestamp,
        endMs: gen.timestamp,
        userMessages: [],
        assistantMessages: [],
        toolItems: [],
        subagentItems: [],
        errorItems: [],
        generations: [],
        itemIds: [],
      };
      clustered.push(active);
    }
    active.generations.push(gen);
    active.startMs = Math.min(active.startMs, gen.timestamp);
    active.endMs = Math.max(active.endMs, gen.timestamp);
  }
  return clustered;
}

function segmentIntoTurns(
  session: OtlpExportSessionMeta,
  items: readonly ActivityItem[],
  generations: readonly AnalysisGeneration[],
): TurnBucket[] {
  const buckets: TurnBucket[] = [];
  let current: TurnBucket | null = null;

  const startBucket = (seedId: string, timestamp: number): TurnBucket => {
    const index = buckets.length;
    const bucket: TurnBucket = {
      index,
      turnKey: `${index}:${seedId}`,
      startMs: timestamp,
      endMs: timestamp,
      userMessages: [],
      assistantMessages: [],
      toolItems: [],
      subagentItems: [],
      errorItems: [],
      generations: [],
      itemIds: [],
    };
    buckets.push(bucket);
    current = bucket;
    return bucket;
  };

  for (const item of items) {
    const substantive = isSubstantiveTurnItem(item);
    const isUser = item.kind === "message" && item.source === "user" && Boolean((item.body || item.title).trim());
    if (isUser) {
      startBucket(item.id, item.timestamp);
    } else if (!substantive) {
      // Passive system/heartbeat notes ("Working", "Auto-inferred: success") must not
      // create empty turns or stretch an earlier turn across overnight idle gaps.
      continue;
    } else if (!current) {
      startBucket(item.id, item.timestamp);
    }
    const bucket = current!;
    bucket.startMs = Math.min(bucket.startMs, item.timestamp);
    bucket.endMs = Math.max(bucket.endMs, item.timestamp);
    bucket.itemIds.push(item.id);

    if (item.kind === "message" && item.source === "user") {
      bucket.userMessages.push(item);
    } else if (item.kind === "message" && item.source === "assistant") {
      bucket.assistantMessages.push(item);
    } else if (item.kind === "tool") {
      bucket.toolItems.push(item);
    } else if (item.meta?.subagent && typeof item.meta.subagent === "object") {
      bucket.subagentItems.push(item);
    }
    if (item.tone === "error") {
      bucket.errorItems.push(item);
    }
  }

  if (buckets.length === 0 && generations.length > 0) {
    const synthetic = clusterGenerationsIntoBuckets("gen", generations);
    return synthetic.map((b, i) => ({ ...b, index: i }));
  }

  if (buckets.length === 0) {
    return [];
  }

  // Assign each generation row to its matching turn by timestamp without letting
  // truncated pre-window history or post-idle detached calls stretch real turns.
  const preWindowGens: AnalysisGeneration[] = [];
  const detachedByAfterBucket = new Map<number, AnalysisGeneration[]>();
  const sortedGens = [...generations].sort((a, b) => a.timestamp - b.timestamp);

  for (const gen of sortedGens) {
    if (gen.timestamp < buckets[0].startMs - PRE_TURN_WINDOW_MS) {
      preWindowGens.push(gen);
      continue;
    }

    let targetIndex = 0;
    for (let i = 0; i < buckets.length; i += 1) {
      const candidate = buckets[i];
      const next = buckets[i + 1];
      if (gen.timestamp >= candidate.startMs - 2_000 && (!next || gen.timestamp < next.startMs)) {
        targetIndex = i;
        break;
      }
      if (gen.timestamp >= candidate.startMs) {
        targetIndex = i;
      }
    }

    const target = buckets[targetIndex];
    if (gen.timestamp > target.endMs + GENERATION_GAP_SPLIT_MS) {
      const list = detachedByAfterBucket.get(targetIndex) ?? [];
      list.push(gen);
      detachedByAfterBucket.set(targetIndex, list);
      continue;
    }

    target.generations.push(gen);
    target.startMs = Math.min(target.startMs, gen.timestamp);
    target.endMs = Math.max(target.endMs, gen.timestamp);
  }

  const finalBuckets: TurnBucket[] = [];
  for (const pre of clusterGenerationsIntoBuckets("pre", preWindowGens)) {
    finalBuckets.push(pre);
  }
  for (let i = 0; i < buckets.length; i += 1) {
    finalBuckets.push(buckets[i]);
    const detached = detachedByAfterBucket.get(i);
    if (detached && detached.length > 0) {
      for (const extra of clusterGenerationsIntoBuckets(`cont-${i}`, detached)) {
        finalBuckets.push(extra);
      }
    }
  }

  // Ensure every bucket has a sequential index and a valid span range.
  for (let i = 0; i < finalBuckets.length; i += 1) {
    const bucket = finalBuckets[i];
    bucket.index = i;
    if (bucket.endMs < bucket.startMs) {
      bucket.endMs = bucket.startMs;
    }
    if (bucket.startMs <= 0) {
      bucket.startMs = session.startedAt ?? session.updatedAt;
      bucket.endMs = Math.max(bucket.startMs, session.updatedAt);
    }
  }

  return finalBuckets;
}

type PairedToolSpan = {
  id: string;
  name: string;
  startMs: number;
  endMs: number;
  input?: string;
  output?: string;
  isError: boolean;
};

function pairTurnToolItems(toolItems: readonly ActivityItem[]): PairedToolSpan[] {
  const spans: PairedToolSpan[] = [];
  const openByCallId = new Map<string, PairedToolSpan>();
  const openByName = new Map<string, PairedToolSpan[]>();

  for (const item of toolItems) {
    const name = (item.toolName || item.title || "tool").trim();
    const callId = typeof item.meta?.callId === "string" ? item.meta.callId.trim() : "";
    const phase = item.toolPhase;
    const isError = item.tone === "error";

    if (phase === "result") {
      let matched: PairedToolSpan | undefined;
      if (callId && openByCallId.has(callId)) {
        matched = openByCallId.get(callId);
        openByCallId.delete(callId);
      } else {
        const queue = openByName.get(name);
        if (queue && queue.length > 0) {
          matched = queue.shift();
        }
      }
      if (matched) {
        matched.endMs = Math.max(matched.startMs, item.timestamp);
        matched.output = item.body || item.title;
        matched.isError = matched.isError || isError;
      } else {
        spans.push({
          id: item.id,
          name,
          startMs: item.timestamp,
          endMs: item.timestamp,
          output: item.body || item.title,
          isError,
        });
      }
      continue;
    }

    const span: PairedToolSpan = {
      id: item.id,
      name,
      startMs: item.timestamp,
      endMs: item.timestamp,
      input: item.body || item.title,
      isError,
    };
    spans.push(span);
    if (callId) {
      openByCallId.set(callId, span);
    } else {
      const queue = openByName.get(name) ?? [];
      queue.push(span);
      openByName.set(name, queue);
    }
  }

  return spans;
}

export function buildSessionOtlpTurnBatches(
  bundle: OtlpExportSessionBundle,
  options: { redactSecrets?: boolean } = {},
): OtlpExportTurnBatch[] {
  const redact = options.redactSecrets === true;
  const { session, items, generations } = bundle;
  const turns = segmentIntoTurns(session, items, generations);
  if (turns.length === 0) return [];

  const validProjectPath =
    session.projectPath && !isUnknownProjectPath(session.projectPath)
      ? session.projectPath.trim()
      : undefined;
  const projectName =
    session.projectName?.trim() && !isUnknownProjectPath(session.projectName)
      ? session.projectName.trim()
      : validProjectPath
        ? projectDisplayName(validProjectPath)
        : undefined;

  const baseTags = ["codepal", session.tool.trim().toLowerCase()];
  if (projectName) baseTags.push(projectName);
  const langfuseEnv = sanitizeLangfuseEnvironment(session.tool);

  const batches: OtlpExportTurnBatch[] = [];
  let cumulativeCachedTokens = 0;

  for (const turn of turns) {
    const traceId = deterministicTraceId(`${session.id}:${turn.turnKey}`);
    const rootSpanId = deterministicSpanId(`${session.id}:${turn.turnKey}:root`);

    const userInput = turn.userMessages
      .map((m) => (m.body || m.title).trim())
      .filter(Boolean)
      .join("\n\n");
    const assistantOutput = turn.assistantMessages
      .map((m) => (m.body || m.title).trim())
      .filter(Boolean)
      .join("\n\n");

    const promptPreview = shortLine(userInput || session.title || session.latestTask, 72);
    const traceName = [
      `[${session.tool}]`,
      projectName ? `${projectName}:` : "",
      promptPreview || `Turn ${turn.index + 1}`,
    ]
      .filter(Boolean)
      .join(" ");

    const toolSpans = pairTurnToolItems(turn.toolItems);
    const rootHasError = turn.errorItems.length > 0 && !assistantOutput;
    const turnDiag = computeTurnDiagnostics(turn, toolSpans, rootHasError, cumulativeCachedTokens);
    cumulativeCachedTokens = turnDiag.cumulativeCachedTokens;
    const tags = [...baseTags, ...turnDiag.tags];
    const wallMs = Math.max(0, turn.endMs - turn.startMs);
    const activeMs = computeTurnActiveMs(turn, toolSpans);

    const rootAttrs: OtlpKeyValue[] = [
      strKv("langfuse.session.id", session.id),
      strKv("langfuse.environment", langfuseEnv),
      strKv("langfuse.trace.name", traceName),
      strArrayKv("langfuse.trace.tags", tags),
      strKv("langfuse.observation.type", "agent"),
      strKv("langfuse.observation.level", turnDiag.level),
      strKv("codepal.agent", session.tool),
      strKv("codepal.session.status", session.status),
      intKv("codepal.turn.index", turn.index + 1),
      intKv("codepal.turn.wall_ms", wallMs),
      intKv("codepal.turn.active_ms", activeMs),
    ];
    if (turnDiag.statusMessage) {
      rootAttrs.push(strKv("langfuse.observation.status_message", turnDiag.statusMessage));
    }
    if (turnDiag.tags.length > 0) {
      rootAttrs.push(strArrayKv("codepal.diagnostics", turnDiag.tags));
    }
    if (turnDiag.toolErrorCount > 0) {
      rootAttrs.push(intKv("codepal.turn.tool_errors", turnDiag.toolErrorCount));
    }
    if (turnDiag.cacheHitRatio !== null) {
      rootAttrs.push(intKv("codepal.turn.cache_hit_pct", Math.round(turnDiag.cacheHitRatio * 100)));
    }
    if (turnDiag.cumulativeCachedTokens > 0) {
      rootAttrs.push(intKv("codepal.session.cumulative_cache_tokens", turnDiag.cumulativeCachedTokens));
    }
    if (projectName) rootAttrs.push(strKv("codepal.project.name", projectName));
    if (validProjectPath) rootAttrs.push(strKv("codepal.project.path", validProjectPath));
    if (session.model) {
      rootAttrs.push(strKv("gen_ai.request.model", session.model));
      rootAttrs.push(strKv("langfuse.observation.model.name", session.model));
    }

    if (userInput) {
      const cleanedInput = clipField(userInput, redact);
      rootAttrs.push(strKv("langfuse.trace.input", cleanedInput));
      rootAttrs.push(strKv("langfuse.observation.input", cleanedInput));
    }
    if (assistantOutput) {
      const cleanedOutput = clipField(assistantOutput, redact);
      rootAttrs.push(strKv("langfuse.trace.output", cleanedOutput));
      rootAttrs.push(strKv("langfuse.observation.output", cleanedOutput));
    }

    const spans: OtlpExportSpan[] = [];
    spans.push({
      traceId,
      spanId: rootSpanId,
      name: traceName,
      kind: 1,
      startTimeUnixNano: msToNanoString(turn.startMs),
      endTimeUnixNano: msToNanoString(Math.max(turn.startMs + 1, turn.endMs)),
      attributes: rootAttrs,
      ...(rootHasError ? { status: { code: 2, message: shortLine(turn.errorItems[0]?.body, 160) } } : {}),
    });

    // 1. Paired tool call spans
    for (let i = 0; i < toolSpans.length; i += 1) {
      const tool = toolSpans[i];
      const toolAttrs: OtlpKeyValue[] = [
        strKv("langfuse.session.id", session.id),
        strKv("langfuse.environment", langfuseEnv),
        strArrayKv("langfuse.trace.tags", tags),
        strKv("langfuse.observation.type", "tool"),
        strKv("langfuse.observation.level", tool.isError ? "ERROR" : "DEFAULT"),
        strKv("gen_ai.tool.name", tool.name),
        strKv("codepal.agent", session.tool),
      ];
      if (projectName) toolAttrs.push(strKv("codepal.project.name", projectName));
      if (tool.input) {
        toolAttrs.push(strKv("langfuse.observation.input", clipField(tool.input, redact)));
      }
      if (tool.output) {
        toolAttrs.push(strKv("langfuse.observation.output", clipField(tool.output, redact)));
      }
      spans.push({
        traceId,
        spanId: deterministicSpanId(`${session.id}:${turn.turnKey}:tool:${tool.id}:${i}`),
        parentSpanId: rootSpanId,
        name: `tool:${tool.name}`,
        kind: 1,
        startTimeUnixNano: msToNanoString(tool.startMs),
        endTimeUnixNano: msToNanoString(Math.max(tool.startMs + 1, tool.endMs)),
        attributes: toolAttrs,
        ...(tool.isError ? { status: { code: 2, message: shortLine(tool.output, 160) } } : {}),
      });
    }

    // 2. Folded subagent spans
    for (let i = 0; i < turn.subagentItems.length; i += 1) {
      const item = turn.subagentItems[i];
      const sub = item.meta?.subagent as Record<string, unknown>;
      const role =
        (typeof sub.agentName === "string" && sub.agentName.trim()) ||
        (typeof sub.role === "string" && sub.role.trim()) ||
        "subagent";
      const subModel = typeof sub.model === "string" ? sub.model.trim() : undefined;
      const subPrompt = typeof sub.prompt === "string" ? sub.prompt.trim() : undefined;
      const subResult =
        (typeof sub.result === "string" && sub.result.trim()) || item.body.trim();
      const subStart = typeof sub.startedAt === "number" ? sub.startedAt : item.timestamp;
      const subEnd = typeof sub.completedAt === "number" ? sub.completedAt : item.timestamp;
      const subStatus = typeof sub.status === "string" ? sub.status : "completed";
      const subToolCalls = typeof sub.toolCalls === "number" ? sub.toolCalls : undefined;

      const subAttrs: OtlpKeyValue[] = [
        strKv("langfuse.session.id", session.id),
        strKv("langfuse.environment", langfuseEnv),
        strArrayKv("langfuse.trace.tags", tags),
        strKv("langfuse.observation.type", "agent"),
        strKv("langfuse.observation.level", subStatus === "error" ? "ERROR" : "DEFAULT"),
        strKv("codepal.subagent.role", role),
        strKv("codepal.agent", session.tool),
      ];
      if (projectName) subAttrs.push(strKv("codepal.project.name", projectName));
      if (subModel) {
        subAttrs.push(strKv("gen_ai.request.model", subModel));
        subAttrs.push(strKv("langfuse.observation.model.name", subModel));
      }
      if (subToolCalls !== undefined) subAttrs.push(intKv("codepal.subagent.tool_calls", subToolCalls));
      if (subPrompt) subAttrs.push(strKv("langfuse.observation.input", clipField(subPrompt, redact)));
      if (subResult) subAttrs.push(strKv("langfuse.observation.output", clipField(subResult, redact)));

      spans.push({
        traceId,
        spanId: deterministicSpanId(`${session.id}:${turn.turnKey}:subagent:${item.id}:${i}`),
        parentSpanId: rootSpanId,
        name: `subagent:${role}`,
        kind: 1,
        startTimeUnixNano: msToNanoString(subStart),
        endTimeUnixNano: msToNanoString(Math.max(subStart + 1, subEnd)),
        attributes: subAttrs,
        ...(subStatus === "error" ? { status: { code: 2, message: shortLine(subResult, 160) } } : {}),
      });
    }

    // 3. LLM generation spans from token_usage
    for (let i = 0; i < turn.generations.length; i += 1) {
      const gen = turn.generations[i];
      const model = gen.model?.trim() || session.model?.trim() || "unknown";
      const provider = inferProvider(session.tool, model);
      const isLastGen = i === turn.generations.length - 1;
      const usageDetails: Record<string, number> = {
        input: Math.max(0, Math.round(gen.inputTokens)),
        output: Math.max(0, Math.round(gen.outputTokens)),
      };
      if (gen.cacheReadTokens > 0) {
        usageDetails.cache_read_input_tokens = Math.round(gen.cacheReadTokens);
      }
      if (gen.cacheCreationTokens > 0) {
        usageDetails.cache_creation_input_tokens = Math.round(gen.cacheCreationTokens);
      }
      const totalInput =
        gen.inputTokens + gen.cacheReadTokens + gen.cacheCreationTokens;

      const genAttrs: OtlpKeyValue[] = [
        strKv("langfuse.session.id", session.id),
        strKv("langfuse.environment", langfuseEnv),
        strArrayKv("langfuse.trace.tags", tags),
        strKv("langfuse.observation.type", "generation"),
        strKv("langfuse.observation.model.name", model),
        strKv("gen_ai.system", provider),
        strKv("gen_ai.provider.name", provider),
        strKv("gen_ai.request.model", model),
        strKv("gen_ai.response.model", model),
        intKv("gen_ai.usage.input_tokens", totalInput),
        intKv("gen_ai.usage.output_tokens", gen.outputTokens),
        strKv("langfuse.observation.usage_details", JSON.stringify(usageDetails)),
        strKv("codepal.agent", session.tool),
      ];
      if (projectName) genAttrs.push(strKv("codepal.project.name", projectName));
      if (gen.cost !== null && Number.isFinite(gen.cost) && gen.cost >= 0) {
        genAttrs.push(
          strKv(
            "langfuse.observation.cost_details",
            JSON.stringify({ total: Number(gen.cost.toFixed(8)) }),
          ),
        );
      }
      if (i === 0 && userInput) {
        genAttrs.push(strKv("langfuse.observation.input", clipField(userInput, redact)));
      }
      if (isLastGen && assistantOutput) {
        genAttrs.push(strKv("langfuse.observation.output", clipField(assistantOutput, redact)));
      }

      spans.push({
        traceId,
        spanId: deterministicSpanId(`${session.id}:${turn.turnKey}:gen:${gen.timestamp}:${i}`),
        parentSpanId: rootSpanId,
        name: `llm:${model}`,
        kind: 3,
        startTimeUnixNano: msToNanoString(gen.timestamp),
        endTimeUnixNano: msToNanoString(gen.timestamp + 1),
        attributes: genAttrs,
      });
    }

    const fingerprint = sha256Hex(
      JSON.stringify({
        schemaVersion: OTLP_EXPORT_SCHEMA_VERSION,
        turnKey: turn.turnKey,
        itemCount: turn.itemIds.length,
        lastItemId: turn.itemIds[turn.itemIds.length - 1] ?? "",
        outLen: assistantOutput.length,
        toolCount: toolSpans.length,
        toolOutputs: toolSpans.map((t) => t.output?.length ?? 0),
        subCount: turn.subagentItems.length,
        genCount: turn.generations.length,
        genTokens: turn.generations.reduce(
          (sum, g) => sum + g.inputTokens + g.outputTokens + g.cacheReadTokens + g.cacheCreationTokens,
          0,
        ),
        diagTags: turnDiag.tags,
        redact,
      }),
    ).slice(0, 16);

    batches.push({
      turnKey: turn.turnKey,
      fingerprint,
      traceId,
      spans,
    });
  }

  return batches;
}

export function buildOtlpTracePayload(
  spans: OtlpExportSpan[],
  serviceVersion = "1.4.6",
): OtlpTracePayload {
  return {
    resourceSpans: [
      {
        resource: {
          attributes: [
            strKv("service.name", "codepal"),
            strKv("service.version", serviceVersion),
          ],
        },
        scopeSpans: [
          {
            scope: {
              name: "codepal.otlp-exporter",
              version: serviceVersion,
            },
            spans,
          },
        ],
      },
    ],
  };
}

function buildAuthHeaders(settings: OtlpExporterSettings): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "x-langfuse-ingestion-version": "4",
  };
  const pk = settings.publicKey.trim();
  const sk = settings.secretKey.trim();
  if (pk && sk) {
    headers.Authorization = `Basic ${Buffer.from(`${pk}:${sk}`).toString("base64")}`;
  } else if (sk) {
    headers.Authorization = `Bearer ${sk}`;
  }
  return headers;
}

function endpointFingerprintKey(resolvedEndpoint: string, sessionId: string): string {
  const endpointHash = sha256Hex(resolvedEndpoint).slice(0, 12);
  return `otlp-export-fp:${endpointHash}:${sessionId}`;
}

function parseSavedTurnFingerprints(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
  } catch {
    // ignore corrupted cursor
  }
  return {};
}

export function createOtlpExporter(deps: OtlpExporterDeps) {
  const fetchImpl: FetchLike =
    deps.fetchImpl ??
    ((url, init) => fetch(url, init));
  const debounceMs = deps.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const serviceVersion = deps.serviceVersion ?? "1.4.6";

  let settings: OtlpExporterSettings = { ...defaultOtlpExporterSettings };
  const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const memoryFingerprints = new Map<string, Record<string, string>>();
  let exportedTraces = 0;
  let exportedSpans = 0;
  let lastExportAt: number | undefined;
  let lastError: string | undefined;
  let stopped = false;

  function loadTurnFingerprints(resolvedEndpoint: string, sessionId: string): Record<string, string> {
    const key = endpointFingerprintKey(resolvedEndpoint, sessionId);
    const inMem = memoryFingerprints.get(key);
    if (inMem) return inMem;
    const saved = parseSavedTurnFingerprints(deps.getMetaValue?.(key));
    memoryFingerprints.set(key, saved);
    return saved;
  }

  function saveTurnFingerprints(
    resolvedEndpoint: string,
    sessionId: string,
    fingerprints: Record<string, string>,
  ): void {
    const key = endpointFingerprintKey(resolvedEndpoint, sessionId);
    memoryFingerprints.set(key, fingerprints);
    try {
      deps.setMetaValue?.(key, JSON.stringify(fingerprints));
    } catch {
      // fail-open
    }
  }

  async function postSpans(
    resolvedEndpoint: string,
    activeSettings: OtlpExporterSettings,
    spans: OtlpExportSpan[],
  ): Promise<{ ok: boolean; statusCode?: number; error?: string }> {
    const payload = buildOtlpTracePayload(spans, serviceVersion);
    try {
      const response = await fetchImpl(resolvedEndpoint, {
        method: "POST",
        headers: buildAuthHeaders(activeSettings),
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        let body = "";
        try {
          body = (await response.text()).slice(0, 200).trim();
        } catch {
          // ignore
        }
        return {
          ok: false,
          statusCode: response.status,
          error: body ? `HTTP ${response.status}: ${body}` : `HTTP ${response.status}`,
        };
      }
      return { ok: true, statusCode: response.status };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async function exportSessionNow(
    sessionId: string,
    overrideSettings?: OtlpExporterSettings,
  ): Promise<{ ok: boolean; traces: number; spans: number; error?: string }> {
    const active = overrideSettings ?? settings;
    const resolvedEndpoint = resolveOtlpTracesEndpoint(active.endpoint);
    if (!resolvedEndpoint) {
      return { ok: false, traces: 0, spans: 0, error: "Invalid or empty OTLP endpoint" };
    }

    const bundle = deps.getSessionBundle(sessionId);
    if (!bundle) {
      return { ok: true, traces: 0, spans: 0 };
    }

    const batches = buildSessionOtlpTurnBatches(bundle, {
      redactSecrets: active.redactSecrets,
    });
    if (batches.length === 0) {
      return { ok: true, traces: 0, spans: 0 };
    }

    const savedFps = loadTurnFingerprints(resolvedEndpoint, sessionId);
    const changed = batches.filter((batch) => savedFps[batch.turnKey] !== batch.fingerprint);
    if (changed.length === 0) {
      return { ok: true, traces: 0, spans: 0 };
    }

    // Chunk spans to keep each HTTP request compact and reliable.
    let sessionTraces = 0;
    let sessionSpans = 0;
    const nextFps = { ...savedFps };

    let chunkSpans: OtlpExportSpan[] = [];
    let chunkBatches: OtlpExportTurnBatch[] = [];

    const flushChunk = async (): Promise<string | null> => {
      if (chunkSpans.length === 0) return null;
      const res = await postSpans(resolvedEndpoint, active, chunkSpans);
      if (!res.ok) {
        lastError = res.error ?? "Export failed";
        return lastError;
      }
      for (const b of chunkBatches) {
        nextFps[b.turnKey] = b.fingerprint;
      }
      sessionTraces += chunkBatches.length;
      sessionSpans += chunkSpans.length;
      exportedTraces += chunkBatches.length;
      exportedSpans += chunkSpans.length;
      lastExportAt = Date.now();
      lastError = undefined;
      chunkSpans = [];
      chunkBatches = [];
      return null;
    };

    for (const batch of changed) {
      if (chunkSpans.length > 0 && chunkSpans.length + batch.spans.length > MAX_SPANS_PER_REQUEST) {
        const err = await flushChunk();
        if (err) {
          saveTurnFingerprints(resolvedEndpoint, sessionId, nextFps);
          return { ok: false, traces: sessionTraces, spans: sessionSpans, error: err };
        }
      }
      chunkSpans.push(...batch.spans);
      chunkBatches.push(batch);
    }

    const finalErr = await flushChunk();
    saveTurnFingerprints(resolvedEndpoint, sessionId, nextFps);
    if (finalErr) {
      return { ok: false, traces: sessionTraces, spans: sessionSpans, error: finalErr };
    }
    return { ok: true, traces: sessionTraces, spans: sessionSpans };
  }

  function clearPendingTimers() {
    for (const timer of pendingTimers.values()) {
      clearTimeout(timer);
    }
    pendingTimers.clear();
  }

  function applyConfig(next: OtlpExporterSettings): void {
    settings = { ...next };
    lastError = undefined;
    if (!settings.enabled || !resolveOtlpTracesEndpoint(settings.endpoint)) {
      clearPendingTimers();
    }
  }

  function notifySessionUpdated(sessionId: string): void {
    if (stopped || !settings.enabled) return;
    if (!resolveOtlpTracesEndpoint(settings.endpoint)) return;
    if (!sessionId.trim()) return;

    const existing = pendingTimers.get(sessionId);
    if (existing) {
      clearTimeout(existing);
    }
    const timer = setTimeout(() => {
      pendingTimers.delete(sessionId);
      if (stopped || !settings.enabled) return;
      void exportSessionNow(sessionId).catch(() => {
        // fail-open
      });
    }, debounceMs);
    pendingTimers.set(sessionId, timer);
  }

  async function testConnection(
    override?: Partial<OtlpExporterSettings>,
  ): Promise<OtlpExporterTestResult> {
    const active: OtlpExporterSettings = {
      ...settings,
      ...(override ?? {}),
    };
    const resolvedEndpoint = resolveOtlpTracesEndpoint(active.endpoint);
    if (!resolvedEndpoint) {
      return {
        ok: false,
        resolvedEndpoint: "",
        error: "Endpoint must start with http:// or https://",
      };
    }
    try {
      const response = await fetchImpl(resolvedEndpoint, {
        method: "POST",
        headers: buildAuthHeaders(active),
        body: JSON.stringify({ resourceSpans: [] }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        let body = "";
        try {
          body = (await response.text()).slice(0, 200).trim();
        } catch {
          // ignore
        }
        return {
          ok: false,
          resolvedEndpoint,
          statusCode: response.status,
          error: body ? `HTTP ${response.status}: ${body}` : `HTTP ${response.status}`,
        };
      }
      lastError = undefined;
      return { ok: true, resolvedEndpoint, statusCode: response.status };
    } catch (error) {
      return {
        ok: false,
        resolvedEndpoint,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async function syncRecentSessions(
    limit = 20,
    override?: Partial<OtlpExporterSettings>,
  ): Promise<OtlpExporterSyncResult> {
    const active: OtlpExporterSettings = {
      ...settings,
      ...(override ?? {}),
    };
    const resolvedEndpoint = resolveOtlpTracesEndpoint(active.endpoint);
    if (!resolvedEndpoint) {
      return {
        ok: false,
        sessionsScanned: 0,
        exportedTraces: 0,
        exportedSpans: 0,
        error: "Endpoint must start with http:// or https://",
      };
    }
    const sessionIds = deps.listRecentSessionIds(limit);
    let totalTraces = 0;
    let totalSpans = 0;
    let firstError: string | undefined;

    for (const sessionId of sessionIds) {
      const res = await exportSessionNow(sessionId, active);
      totalTraces += res.traces;
      totalSpans += res.spans;
      if (!res.ok && !firstError) {
        firstError = res.error;
        break;
      }
    }

    return {
      ok: !firstError,
      sessionsScanned: sessionIds.length,
      exportedTraces: totalTraces,
      exportedSpans: totalSpans,
      ...(firstError ? { error: firstError } : {}),
    };
  }

  function getStatus(): OtlpExporterStatus {
    const resolvedEndpoint = resolveOtlpTracesEndpoint(settings.endpoint);
    return {
      enabled: settings.enabled,
      configured: Boolean(resolvedEndpoint),
      resolvedEndpoint,
      exportedTraces,
      exportedSpans,
      pendingSessions: pendingTimers.size,
      ...(lastExportAt !== undefined ? { lastExportAt } : {}),
      ...(lastError ? { lastError } : {}),
    };
  }

  function stop(): void {
    stopped = true;
    clearPendingTimers();
  }

  return {
    applyConfig,
    notifySessionUpdated,
    exportSessionNow,
    testConnection,
    syncRecentSessions,
    getStatus,
    stop,
  };
}
