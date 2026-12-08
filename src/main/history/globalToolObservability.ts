import type { GlobalToolObservability, GlobalToolStat } from "../../shared/sessionAnalysisTypes";

export type GlobalToolEvent = {
  sessionId: string;
  timestamp: number;
  name: string;
  phase: string | null;
  tone: string | null;
  callId: string | null;
};

const MAX_GLOBAL_TOOLS = 40;

export function classifyMcpTool(rawName: string): { isMcp: boolean; mcpServer?: string } {
  const name = rawName.trim();
  if (!name) return { isMcp: false };

  // Claude Code / Cursor / Codex double-underscore MCP convention: mcp__<server>__<tool>
  const doubleUnderscore = /^mcp__([^_][^]*?)__.+$/i.exec(name);
  if (doubleUnderscore?.[1]) {
    return { isMcp: true, mcpServer: doubleUnderscore[1].trim() };
  }

  // mcp:<server>:<tool> or mcp:<server>/<tool>
  const mcpColon = /^mcp:([^:/\s]+)[:/].+$/i.exec(name);
  if (mcpColon?.[1]) {
    return { isMcp: true, mcpServer: mcpColon[1].trim() };
  }

  // mcp_<server>_<tool> (e.g. mcp_playwright_browser_click)
  const mcpUnder = /^mcp_([a-z0-9-]+)_.+$/i.exec(name);
  if (mcpUnder?.[1]) {
    return { isMcp: true, mcpServer: mcpUnder[1].trim() };
  }

  // Qualified server:tool format excluding URLs & built-in namespaces
  const qualified = /^([a-z0-9_-]{2,40}):([a-z0-9_.-]+)$/i.exec(name);
  if (qualified?.[1] && !/^(http|https|file|bash|shell|tool)$/i.test(qualified[1])) {
    return { isMcp: true, mcpServer: qualified[1].trim() };
  }

  return { isMcp: false };
}

function percentile(sorted: number[], ratio: number): number | null {
  return sorted.length ? sorted[Math.max(0, Math.ceil(ratio * sorted.length) - 1)] : null;
}

type ToolBucket = {
  name: string;
  calls: number;
  errors: number;
  durations: number[];
  sessions: Set<string>;
  isMcp: boolean;
  mcpServer?: string;
};

/**
 * Aggregates per-tool and MCP server call volume, error rate, and P50/P95 latency across all sessions.
 */
export function aggregateGlobalToolObservability(
  events: Iterable<GlobalToolEvent>,
): GlobalToolObservability {
  const buckets = new Map<string, ToolBucket>();
  const pendingCalls = new Map<string, { name: string; start: number; sessionId: string; error: boolean }>();
  const seenCallIds = new Set<string>();

  function getBucket(rawName: string): ToolBucket {
    const name = rawName.trim() || "Tool";
    let bucket = buckets.get(name);
    if (!bucket) {
      const mcp = classifyMcpTool(name);
      bucket = {
        name,
        calls: 0,
        errors: 0,
        durations: [],
        sessions: new Set<string>(),
        isMcp: mcp.isMcp,
        ...(mcp.mcpServer ? { mcpServer: mcp.mcpServer } : {}),
      };
      buckets.set(name, bucket);
    }
    return bucket;
  }

  for (const event of events) {
    if (!Number.isFinite(event.timestamp)) continue;
    const callKey = event.callId?.trim() ? `${event.sessionId}\u0000${event.callId.trim()}` : null;
    const phase = event.phase?.trim() || "";
    const isError = event.tone === "error";

    if (phase === "call") {
      if (callKey && seenCallIds.has(callKey)) continue;
      const bucket = getBucket(event.name);
      bucket.calls += 1;
      bucket.sessions.add(event.sessionId);
      if (isError) bucket.errors += 1;
      if (callKey) {
        seenCallIds.add(callKey);
        pendingCalls.set(callKey, {
          name: bucket.name,
          start: event.timestamp,
          sessionId: event.sessionId,
          error: isError,
        });
      }
      continue;
    }

    if (phase === "result") {
      if (callKey && pendingCalls.has(callKey)) {
        const pending = pendingCalls.get(callKey)!;
        pendingCalls.delete(callKey);
        const bucket = getBucket(pending.name);
        if (isError && !pending.error) bucket.errors += 1;
        const durationMs = Math.max(0, event.timestamp - pending.start);
        // Ignore implausible multi-hour gaps caused by resumed/restored logs
        if (durationMs <= 30 * 60_000) {
          bucket.durations.push(durationMs);
        }
      } else if (!callKey) {
        // Standalone untimed result without paired call
        const bucket = getBucket(event.name);
        bucket.calls += 1;
        bucket.sessions.add(event.sessionId);
        if (isError) bucket.errors += 1;
      }
      continue;
    }

    // Legacy or hook-level tool record with no explicit phase
    const bucket = getBucket(event.name);
    bucket.calls += 1;
    bucket.sessions.add(event.sessionId);
    if (isError) bucket.errors += 1;
  }

  let totalCalls = 0;
  let totalErrors = 0;
  let mcpCalls = 0;
  let mcpErrors = 0;

  const tools: GlobalToolStat[] = [...buckets.values()]
    .map((bucket) => {
      bucket.durations.sort((a, b) => a - b);
      const totalMs = bucket.durations.reduce((sum, ms) => sum + ms, 0);
      totalCalls += bucket.calls;
      totalErrors += bucket.errors;
      if (bucket.isMcp) {
        mcpCalls += bucket.calls;
        mcpErrors += bucket.errors;
      }
      return {
        name: bucket.name,
        calls: bucket.calls,
        errors: bucket.errors,
        timed: bucket.durations.length,
        totalMs,
        p50Ms: percentile(bucket.durations, 0.5),
        p95Ms: percentile(bucket.durations, 0.95),
        maxMs: bucket.durations.at(-1) ?? null,
        sessionCount: bucket.sessions.size,
        isMcp: bucket.isMcp,
        ...(bucket.mcpServer ? { mcpServer: bucket.mcpServer } : {}),
      };
    })
    .sort((a, b) => b.totalMs - a.totalMs || b.calls - a.calls || a.name.localeCompare(b.name))
    .slice(0, MAX_GLOBAL_TOOLS);

  return {
    totalCalls,
    totalErrors,
    mcpCalls,
    mcpErrors,
    tools,
  };
}
