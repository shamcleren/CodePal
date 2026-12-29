import { resolveModelPricing } from "./modelPricing";
import { isUnknownProjectPath } from "./projectAttribution";
import type { ActivityItem, SessionRecord } from "./sessionTypes";
import type { ModelPricing, ModelTokenStats, SessionUsage, UsageContext } from "./usageTypes";

export type SessionDiagnosticKind =
  | "tool_thrash"
  | "context_cliff"
  | "cache_drop"
  | "cost_spike"
  | "session_bloat"
  | "workspace_collision";

export type SessionDiagnosticSeverity = "warning" | "critical";

export type SessionDiagnostic = {
  kind: SessionDiagnosticKind;
  severity: SessionDiagnosticSeverity;
  toolName?: string;
  errorCount?: number;
  percent?: number;
  costUsd?: number;
  cachedInputTokens?: number;
  peerCount?: number;
};

export type WorkspaceCollision = {
  projectPath: string;
  peerSessionIds: string[];
  peerTools: string[];
};

const DEFAULT_COST_SPIKE_USD = 5;
const DEFAULT_SESSION_BLOAT_CACHED_TOKENS = 100_000_000;
const CRITICAL_SESSION_BLOAT_CACHED_TOKENS = 300_000_000;
const MIN_CACHE_AUDIT_TOKENS = 20_000;
const LOW_CACHE_HIT_RATIO = 0.25;
const TOOL_THRASH_CONSECUTIVE_ERRORS = 3;

function normalizePathKey(projectPath: string | undefined): string | null {
  const trimmed = projectPath?.trim();
  if (!trimmed || isUnknownProjectPath(trimmed)) return null;
  return trimmed.replace(/\/+$/, "");
}

function isToolErrorItem(item: ActivityItem): boolean {
  if (item.kind !== "tool") return false;
  if (item.tone === "error") return true;
  if (item.toolPhase === "result" || !item.toolPhase) {
    const body = `${item.title} ${item.body}`.toLowerCase();
    return (
      /\bexit(?:ed)?(?:\s+with)?\s+code\s+[1-9]\d*\b/.test(body) ||
      /\bcommand failed\b|\bfatal:\b|\berror:\b/.test(body)
    );
  }
  return false;
}

/**
 * Detects repeated failing tool calls at the tail of a session's recent activity stream.
 */
export function detectToolThrash(items: ActivityItem[]): { toolName: string; errorCount: number } | null {
  const toolResults = items.filter(
    (item) =>
      item.kind === "tool" &&
      (item.toolPhase === "result" || !item.toolPhase || item.tone === "error"),
  );
  if (toolResults.length < TOOL_THRASH_CONSECUTIVE_ERRORS) return null;

  const recent = toolResults.slice(-6);
  let consecutive = 0;
  let lastTool = "";
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const item = recent[i];
    if (isToolErrorItem(item)) {
      consecutive += 1;
      if (!lastTool) {
        lastTool = item.toolName?.trim() || item.title.trim() || "tool";
      }
    } else {
      break;
    }
  }
  if (consecutive >= TOOL_THRASH_CONSECUTIVE_ERRORS) {
    return { toolName: lastTool, errorCount: consecutive };
  }

  // Also catch alternating call/error patterns where >= 4 of the last 6 tool results failed.
  const errorItems = recent.filter(isToolErrorItem);
  if (errorItems.length >= 4) {
    const latest = errorItems[errorItems.length - 1];
    return {
      toolName: latest.toolName?.trim() || latest.title.trim() || "tool",
      errorCount: errorItems.length,
    };
  }

  return null;
}

/**
 * Detects active running sessions pointing at the exact same physical directory (non-worktree collision risk).
 */
export function detectWorkspaceCollisions(
  sessions: readonly Pick<SessionRecord, "id" | "tool" | "status" | "projectPath">[],
): Map<string, WorkspaceCollision> {
  const activeByPath = new Map<string, Array<Pick<SessionRecord, "id" | "tool" | "status" | "projectPath">>>();

  for (const session of sessions) {
    if (session.status !== "running") continue;
    const key = normalizePathKey(session.projectPath);
    if (!key) continue;
    const list = activeByPath.get(key) ?? [];
    list.push(session);
    activeByPath.set(key, list);
  }

  const collisions = new Map<string, WorkspaceCollision>();
  for (const [projectPath, group] of activeByPath.entries()) {
    if (group.length < 2) continue;
    for (const session of group) {
      const peers = group.filter((candidate) => candidate.id !== session.id);
      collisions.set(session.id, {
        projectPath,
        peerSessionIds: peers.map((peer) => peer.id),
        peerTools: [...new Set(peers.map((peer) => peer.tool))],
      });
    }
  }
  return collisions;
}

export function sessionContextPercent(context?: UsageContext): number | undefined {
  if (!context) return undefined;
  const { percent, used, max } = context;
  const value = typeof percent === "number" && Number.isFinite(percent) ? percent
    : typeof used === "number" && typeof max === "number" && max > 0 ? used / max * 100 : NaN;
  return Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : undefined;
}

/**
 * Runs deterministic local diagnostics on a session without any LLM calls or network access.
 */
export function diagnoseSession(
  session: Pick<SessionRecord, "id" | "status" | "activityItems">,
  usage?: SessionUsage,
  options?: {
    costSpikeUsd?: number;
    collision?: WorkspaceCollision;
  },
): SessionDiagnostic[] {
  const diagnostics: SessionDiagnostic[] = [];
  const activityItems = session.activityItems ?? [];
  const isActive = session.status === "running" || session.status === "waiting" || session.status === "error";

  if (options?.collision) {
    diagnostics.push({
      kind: "workspace_collision",
      severity: "warning",
      peerCount: options.collision.peerSessionIds.length + 1,
    });
  }

  if (isActive && activityItems.length >= TOOL_THRASH_CONSECUTIVE_ERRORS) {
    const thrash = detectToolThrash(activityItems);
    if (thrash) {
      diagnostics.push({
        kind: "tool_thrash",
        severity: "critical",
        toolName: thrash.toolName,
        errorCount: thrash.errorCount,
      });
    }
  }

  const contextPercent = sessionContextPercent(usage?.context);
  if (isActive && contextPercent !== undefined && contextPercent >= 85) {
    diagnostics.push({
      kind: "context_cliff",
      severity: contextPercent >= 95 ? "critical" : "warning",
      percent: Math.min(100, contextPercent),
    });
  }

  if (isActive && usage?.tokens && activityItems.length >= 6) {
    const input = usage.tokens.input ?? 0;
    const cached = usage.tokens.cachedInput ?? 0;
    const denom = input + cached;
    if (denom >= MIN_CACHE_AUDIT_TOKENS) {
      const ratio = cached / denom;
      if (ratio < LOW_CACHE_HIT_RATIO) {
        diagnostics.push({
          kind: "cache_drop",
          severity: "warning",
          percent: Math.round(ratio * 100),
        });
      }
    }
  }

  const costUsd = usage?.cost?.reported ?? usage?.cost?.estimated;
  const threshold = options?.costSpikeUsd ?? DEFAULT_COST_SPIKE_USD;
  if (typeof costUsd === "number" && Number.isFinite(costUsd) && costUsd >= threshold) {
    diagnostics.push({
      kind: "cost_spike",
      severity: costUsd >= threshold * 2 ? "critical" : "warning",
      costUsd,
    });
  }

  const cachedInput = usage?.tokens?.cachedInput;
  if (
    typeof cachedInput === "number" &&
    Number.isFinite(cachedInput) &&
    cachedInput >= DEFAULT_SESSION_BLOAT_CACHED_TOKENS
  ) {
    diagnostics.push({
      kind: "session_bloat",
      severity: isActive && cachedInput >= CRITICAL_SESSION_BLOAT_CACHED_TOKENS ? "critical" : "warning",
      cachedInputTokens: Math.round(cachedInput),
    });
  }

  return diagnostics;
}

/**
 * Estimates total USD saved by prompt caching relative to paying standard uncached input pricing.
 */
export function computeCacheSavingsUsd(
  byModel: readonly Pick<ModelTokenStats, "model" | "cacheReadTokens" | "agent">[],
  pricing: readonly ModelPricing[],
): { savedUsd: number; cacheReadTokens: number } {
  let savedUsd = 0;
  let cacheReadTokens = 0;
  for (const row of byModel) {
    if (!Number.isFinite(row.cacheReadTokens) || row.cacheReadTokens <= 0) continue;
    cacheReadTokens += row.cacheReadTokens;
    const match = resolveModelPricing(
      { model: row.model, agent: row.agent },
      [...pricing],
      { allowModelFallback: false },
    );
    if (!match) continue;
    const inputRate = Number(match.pricing.inputPerMillion);
    const cacheReadRate = Number(match.pricing.cacheReadPerMillion);
    if (!Number.isFinite(inputRate) || !Number.isFinite(cacheReadRate)) continue;
    const deltaPerMillion = inputRate - cacheReadRate;
    if (deltaPerMillion > 0) {
      savedUsd += (row.cacheReadTokens / 1_000_000) * deltaPerMillion;
    }
  }
  return { savedUsd, cacheReadTokens };
}
