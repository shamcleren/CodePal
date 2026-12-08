import type { ActivityItem } from "../../shared/sessionTypes";
import type {
  SessionActivityAnalysis, SessionGenerationStats, SessionToolSpan, SessionToolStat, SessionTraceScope,
} from "../../shared/sessionAnalysisTypes";

// Only short excerpts of the selected session cross the renderer bridge.
const MAX_VISIBLE_CALLS = 6;
// Every turn stays selectable; the cap only guards pathological sessions.
export const MAX_VISIBLE_TURNS = 500;
const EXCERPT_LENGTH = 240;
const MAX_TOOL_STATS = 12;

/** One LLM request from token usage. `cost` is USD, or null when the model has no price. */
export type AnalysisGeneration = {
  timestamp: number;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  cost: number | null;
};

export type AnalysisEvent = Pick<ActivityItem, "id" | "timestamp" | "kind" | "source"> & {
  tone?: string | null;
  phase?: string | null;
  name?: string | null;
  callId?: string | null;
  excerpt: string;
};

function fromLive(item: ActivityItem): AnalysisEvent {
  return {
    id: item.id, timestamp: item.timestamp, kind: item.kind, source: item.source, tone: item.tone,
    name: item.toolName || item.title, phase: item.toolPhase,
    callId: typeof item.meta?.callId === "string" ? item.meta.callId : null,
    excerpt: (item.body || item.title).slice(0, EXCERPT_LENGTH),
  };
}

// Stored events are ordered by time and insertion sequence. Keep that order on ties.
function* mergeActivity(stored: Iterable<AnalysisEvent>, liveItems: ActivityItem[]) {
  const live = liveItems.map(fromLive).sort((a, b) => a.timestamp - b.timestamp);
  const liveIds = new Set(live.map((event) => event.id));
  const consumed = new Set<string>();
  let index = 0;
  for (const event of stored) {
    while (index < live.length && live[index].timestamp < event.timestamp) {
      const item = live[index++];
      if (!consumed.has(item.id)) yield item;
      consumed.add(item.id);
    }
    if (consumed.has(event.id)) continue;
    if (liveIds.has(event.id)) consumed.add(event.id);
    yield event;
  }
  for (; index < live.length; index++) {
    const item = live[index];
    if (!consumed.has(item.id)) yield item;
    consumed.add(item.id);
  }
}

function emptyGenerations(): SessionGenerationStats {
  return { requests: 0, tokens: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cost: 0, unpriced: 0, models: [] };
}

function emptyTrace(): SessionTraceScope {
  return { start: null, end: null, calls: 0, timed: 0, errors: 0, longest: [], recent: [], tools: [], generations: emptyGenerations() };
}

function recordGeneration(trace: SessionTraceScope, row: AnalysisGeneration) {
  const stats = trace.generations;
  stats.requests++;
  stats.inputTokens += row.inputTokens;
  stats.outputTokens += row.outputTokens;
  stats.cacheReadTokens += row.cacheReadTokens;
  stats.cacheWriteTokens += row.cacheCreationTokens;
  stats.tokens += row.inputTokens + row.outputTokens + row.cacheReadTokens + row.cacheCreationTokens;
  if (row.cost === null) stats.unpriced++;
  else stats.cost += row.cost;
  const model = row.model?.trim();
  if (model && model !== "unknown" && !stats.models.includes(model)) stats.models.push(model);
  recordTime(trace, row.timestamp);
}

function percentile(sorted: number[], ratio: number): number | null {
  return sorted.length ? sorted[Math.max(0, Math.ceil(ratio * sorted.length) - 1)] : null;
}

export function summarizeToolSpans(spans: SessionToolSpan[]): SessionToolStat[] {
  const byName = new Map<string, { calls: number; errors: number; durations: number[] }>();
  for (const span of spans) {
    const stat = byName.get(span.name) ?? { calls: 0, errors: 0, durations: [] };
    stat.calls++;
    if (span.error) stat.errors++;
    if (span.end !== undefined) stat.durations.push(Math.max(0, span.end - span.start));
    byName.set(span.name, stat);
  }
  return [...byName.entries()].map(([name, { calls, errors, durations }]) => {
    durations.sort((a, b) => a - b);
    return {
      name, calls, errors, timed: durations.length, totalMs: durations.reduce((sum, ms) => sum + ms, 0),
      p50Ms: percentile(durations, 0.5), p95Ms: percentile(durations, 0.95), maxMs: durations.at(-1) ?? null,
    };
  }).sort((a, b) => b.totalMs - a.totalMs || b.calls - a.calls || a.name.localeCompare(b.name)).slice(0, MAX_TOOL_STATS);
}

function recordTime(trace: SessionTraceScope, at: number) {
  trace.start = Math.min(trace.start ?? at, at);
  trace.end = Math.max(trace.end ?? at, at);
}

const scopeSpans = new WeakMap<SessionTraceScope, SessionToolSpan[]>();

function recordCall(trace: SessionTraceScope, span: SessionToolSpan) {
  trace.calls++;
  const spans = scopeSpans.get(trace) ?? [];
  spans.push(span);
  scopeSpans.set(trace, spans);
  trace.recent.unshift(span);
  if (trace.recent.length > MAX_VISIBLE_CALLS) trace.recent.pop();
}

function recordResult(trace: SessionTraceScope, span: SessionToolSpan) {
  recordTime(trace, span.end!);
  trace.timed++;
  trace.longest.push(span);
  trace.longest.sort((a, b) => (b.end! - b.start) - (a.end! - a.start) || b.start - a.start);
  if (trace.longest.length > MAX_VISIBLE_CALLS) trace.longest.pop();
}

function finishScope(trace: SessionTraceScope) {
  const spans = scopeSpans.get(trace) ?? [];
  trace.errors += spans.filter((span) => span.error).length;
  trace.tools = summarizeToolSpans(spans);
  scopeSpans.delete(trace);
}

export function analyzeSessionActivity(
  stored: Iterable<AnalysisEvent>,
  liveItems: ActivityItem[] = [],
  generations: Iterable<AnalysisGeneration> = [],
): SessionActivityAnalysis {
  const all = emptyTrace();
  const turns: SessionActivityAnalysis["turns"] = [];
  const turnStarts: number[] = [];
  const seen = new Set<string>();
  const pending = new Map<string, { span: SessionToolSpan; turn?: SessionTraceScope }>();
  // Coarse timestamps can put the result just before its call at the same instant.
  const results = new Map<string, AnalysisEvent>();
  let resultTime: number | undefined;
  let turnCount = 0;
  let lastSignal: SessionActivityAnalysis["lastSignal"] = null;

  function pair(key: string, result: AnalysisEvent) {
    const call = pending.get(key);
    if (!call) return;
    const { span, turn } = call;
    span.end = result.timestamp;
    span.output = result.excerpt;
    span.error ||= result.tone === "error";
    recordResult(all, span);
    if (turn) recordResult(turn, span);
    pending.delete(key);
  }

  for (const event of mergeActivity(stored, liveItems)) {
    if (!Number.isFinite(event.timestamp)) continue;
    if (resultTime !== event.timestamp && results.size) results.clear();
    recordTime(all, event.timestamp);
    if (event.kind === "message" && event.source === "user") {
      turns.push({ id: event.id, number: ++turnCount, prompt: event.excerpt, trace: emptyTrace() });
      turnStarts.push(event.timestamp);
      if (turns.length > MAX_VISIBLE_TURNS) { turns.shift(); turnStarts.shift(); }
    }
    const currentTurn = turns.at(-1);
    const responds = (event.kind === "message" && (event.source === "assistant" || event.source === "agent"))
      || (event.kind === "tool" && event.phase === "call");
    if (currentTurn && currentTurn.firstResponseMs === undefined && responds) {
      currentTurn.firstResponseMs = Math.max(0, event.timestamp - turnStarts[turnStarts.length - 1]);
    }
    if (currentTurn && event.kind === "message" && (event.source === "assistant" || event.source === "agent") && event.excerpt) {
      currentTurn.reply = event.excerpt;
    }
    const turn = currentTurn?.trace;
    if (turn && !(event.kind === "tool" && event.phase === "result")) recordTime(turn, event.timestamp);
    if (event.tone === "error" || event.tone === "waiting") {
      lastSignal = { timestamp: event.timestamp, tone: event.tone, text: event.excerpt };
    }
    if (event.tone === "error" && event.kind !== "tool") {
      all.errors++;
      if (turn) turn.errors++;
    }
    if (event.kind !== "tool") continue;
    const key = event.callId?.trim();
    if (event.phase === "call") {
      if (key && seen.has(key)) continue;
      const span: SessionToolSpan = {
        id: event.id, name: event.name?.trim() || "Tool", start: event.timestamp,
        input: event.excerpt, error: event.tone === "error",
      };
      recordCall(all, span);
      if (turn) recordCall(turn, span);
      if (key) {
        seen.add(key);
        pending.set(key, { span, turn });
        const result = results.get(key);
        if (result) { pair(key, result); results.delete(key); }
      }
    } else if (event.phase === "result" && key) {
      if (pending.has(key)) pair(key, event);
      else if (!seen.has(key)) {
        resultTime = event.timestamp;
        results.set(key, event);
      }
    }
  }
  for (const row of generations) {
    if (!Number.isFinite(row.timestamp)) continue;
    recordGeneration(all, row);
    let low = 0;
    let high = turnStarts.length - 1;
    let index = -1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (turnStarts[mid] <= row.timestamp) { index = mid; low = mid + 1; } else high = mid - 1;
    }
    if (index < 0) continue;
    const turn = turns[index];
    recordGeneration(turn.trace, row);
    const delay = row.timestamp - turnStarts[index];
    if (turn.firstResponseMs === undefined || delay < turn.firstResponseMs) turn.firstResponseMs = delay;
  }
  finishScope(all);
  for (const turn of turns) finishScope(turn.trace);
  return { trace: all, turnCount, lastSignal, turns };
}
