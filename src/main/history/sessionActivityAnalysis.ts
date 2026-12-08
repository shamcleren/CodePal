import type { ActivityItem } from "../../shared/sessionTypes";
import type { SessionActivityAnalysis, SessionToolSpan, SessionTraceScope } from "../../shared/sessionAnalysisTypes";

// Only short excerpts of the selected session cross the renderer bridge.
const MAX_VISIBLE_CALLS = 6;
// Every turn stays selectable; the cap only guards pathological sessions.
export const MAX_VISIBLE_TURNS = 500;
const EXCERPT_LENGTH = 240;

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

function emptyTrace(): SessionTraceScope {
  return { start: null, end: null, calls: 0, timed: 0, longest: [], recent: [] };
}

function recordTime(trace: SessionTraceScope, at: number) {
  trace.start = Math.min(trace.start ?? at, at);
  trace.end = Math.max(trace.end ?? at, at);
}

function recordCall(trace: SessionTraceScope, span: SessionToolSpan) {
  trace.calls++;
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

export function analyzeSessionActivity(stored: Iterable<AnalysisEvent>, liveItems: ActivityItem[] = []): SessionActivityAnalysis {
  const all = emptyTrace();
  const turns: SessionActivityAnalysis["turns"] = [];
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
      if (turns.length > MAX_VISIBLE_TURNS) turns.shift();
    }
    const currentTurn = turns.at(-1);
    if (currentTurn && event.kind === "message" && (event.source === "assistant" || event.source === "agent") && event.excerpt) {
      currentTurn.reply = event.excerpt;
    }
    const turn = currentTurn?.trace;
    if (turn && !(event.kind === "tool" && event.phase === "result")) recordTime(turn, event.timestamp);
    if (event.tone === "error" || event.tone === "waiting") {
      lastSignal = { timestamp: event.timestamp, tone: event.tone, text: event.excerpt };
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
  return { trace: all, turnCount, lastSignal, turns };
}
