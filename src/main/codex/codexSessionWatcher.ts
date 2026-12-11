import path from "node:path";
import type { SessionEvent } from "../session/sessionStore";
import { ACTIVE_SESSION_STALENESS_MS } from "../session/sessionStore";
import { normalizeCodexLogEvent } from "../../adapters/codex/normalizeCodexLogEvent";
import { isSessionStatus, type ActivityItem } from "../../shared/sessionTypes";
import type { UsageSnapshot, TokenUsageWrite } from "../../shared/usageTypes";
import type { ProjectAttribution } from "../../shared/projectAttribution";
import { createAdaptivePollScheduler } from "../session/createAdaptivePollScheduler";
import { listRecentSessionFiles, readSessionLogLines, type SessionFile } from "../session/sessionFileIO";
import { codexCacheWriteTokens, codexInputTokensForStorage, makeCodexTokenUsageSourceKey } from "./codexUsage";
import { resolveProjectAttribution } from "../history/projectAttribution";

type CodexSessionWatcherOptions = {
  sessionsRoot: string;
  onEvent: (event: SessionEvent) => void;
  onUsageSnapshot?: (snapshot: UsageSnapshot) => void;
  onTokenUsage?: (entry: TokenUsageWrite) => void;
  pollIntervalMs?: number;
  initialBootstrapLookbackMs?: number;
};

type FileCursor = {
  offset: number;
  inode: number;
  sessionMeta?: Record<string, unknown>;
};

function attachModelToMessageItems(
  items: ActivityItem[] | undefined,
  model: string | undefined,
): ActivityItem[] | undefined {
  const normalizedModel = model?.trim();
  if (!items || !normalizedModel) {
    return items;
  }
  return items.map((item) =>
    item.kind === "message"
      ? {
          ...item,
          meta: {
            ...item.meta,
            model: normalizedModel,
          },
        }
      : item,
  );
}

function parseLine(line: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(line) as Record<string, unknown>;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function nestedNumberValue(record: Record<string, unknown>, key: string, nestedKey: string): number | undefined {
  const nested = record[key];
  if (!nested || typeof nested !== "object" || Array.isArray(nested)) {
    return undefined;
  }
  return numberValue((nested as Record<string, unknown>)[nestedKey]);
}

function cachedInputValue(usage: Record<string, unknown>): number | undefined {
  return (
    numberValue(usage.cached_input_tokens) ??
    nestedNumberValue(usage, "prompt_tokens_details", "cached_tokens") ??
    nestedNumberValue(usage, "input_tokens_details", "cached_tokens") ??
    numberValue(usage.prompt_cache_hit_tokens)
  );
}

function reasoningOutputValue(usage: Record<string, unknown>): number | undefined {
  return (
    numberValue(usage.reasoning_output_tokens) ??
    nestedNumberValue(usage, "completion_tokens_details", "reasoning_tokens") ??
    nestedNumberValue(usage, "output_tokens_details", "reasoning_tokens")
  );
}

function inputTokensValue(usage: Record<string, unknown>): number | undefined {
  const direct = numberValue(usage.input_tokens);
  if (direct !== undefined) {
    return direct;
  }
  const cacheMiss = numberValue(usage.prompt_cache_miss_tokens);
  const cacheHit = numberValue(usage.prompt_cache_hit_tokens);
  if (cacheMiss !== undefined || cacheHit !== undefined) {
    return (cacheMiss ?? 0) + (cacheHit ?? 0);
  }
  return undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function projectFields(project: ProjectAttribution | null | undefined) {
  return project
    ? { projectPath: project.projectPath, projectName: project.projectName }
    : {};
}

function pickRateLimit(snapshot: Record<string, unknown>): UsageSnapshot["rateLimit"] | undefined {
  const primary =
    snapshot.primary && typeof snapshot.primary === "object"
      ? (snapshot.primary as Record<string, unknown>)
      : undefined;
  const secondary =
    snapshot.secondary && typeof snapshot.secondary === "object"
      ? (snapshot.secondary as Record<string, unknown>)
      : undefined;
  if (!primary && !secondary) return undefined;
  const windows = [
    primary
      ? {
          key: "primary",
          label:
            typeof primary.window_minutes === "number" && primary.window_minutes === 300
              ? "5 小时"
              : `${String(primary.window_minutes ?? "")}m`,
          usedPercent: numberValue(primary.used_percent),
          resetAt: numberValue(primary.resets_at),
          windowLabel:
            typeof primary.window_minutes === "number" ? `${primary.window_minutes}m` : undefined,
          planType: typeof snapshot.plan_type === "string" ? snapshot.plan_type : undefined,
        }
      : null,
    secondary
      ? {
          key: "secondary",
          label:
            typeof secondary.window_minutes === "number" && secondary.window_minutes === 10080
              ? "7 天"
              : `${String(secondary.window_minutes ?? "")}m`,
          usedPercent: numberValue(secondary.used_percent),
          resetAt: numberValue(secondary.resets_at),
          windowLabel:
            typeof secondary.window_minutes === "number" ? `${secondary.window_minutes}m` : undefined,
          planType: typeof snapshot.plan_type === "string" ? snapshot.plan_type : undefined,
        }
      : null,
  ].filter((item): item is NonNullable<typeof item> => item !== null);
  return {
    usedPercent: primary ? numberValue(primary.used_percent) : undefined,
    resetAt: primary ? numberValue(primary.resets_at) : undefined,
    windowLabel:
      primary && typeof primary.window_minutes === "number" ? `${primary.window_minutes}m` : undefined,
    planType: typeof snapshot.plan_type === "string" ? snapshot.plan_type : undefined,
    windows,
  };
}

function usageSnapshotFromLine(
  line: string,
  sourcePath: string,
  model: string | undefined,
  project: ProjectAttribution | null,
): { snapshot: UsageSnapshot; tokenWrite: TokenUsageWrite } | null {
  const entry = parseLine(line);
  if (!entry || entry.type !== "event_msg") {
    return null;
  }
  const payload =
    entry.payload && typeof entry.payload === "object"
      ? (entry.payload as Record<string, unknown>)
      : null;
  if (!payload || payload.type !== "token_count") {
    return null;
  }
  const sessionId = sessionIdFromPath(sourcePath);
  if (!sessionId) {
    return null;
  }
  const info = payload.info && typeof payload.info === "object" ? (payload.info as Record<string, unknown>) : {};
  const totalUsage =
    info.total_token_usage && typeof info.total_token_usage === "object"
      ? (info.total_token_usage as Record<string, unknown>)
      : {};
  const lastUsage =
    info.last_token_usage && typeof info.last_token_usage === "object"
      ? (info.last_token_usage as Record<string, unknown>)
      : {};
  const preferredUsage = Object.keys(lastUsage).length > 0 ? lastUsage : totalUsage;
  const modelContextWindow = numberValue(info.model_context_window);
  const totalTokens = numberValue(preferredUsage.total_tokens);
  const rateLimits =
    payload.rate_limits && typeof payload.rate_limits === "object"
      ? (payload.rate_limits as Record<string, unknown>)
      : {};
  const timestamp = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : Date.now();
  const inputTokens = inputTokensValue(preferredUsage);
  const outputTokens = numberValue(preferredUsage.output_tokens);
  const cachedInput = cachedInputValue(preferredUsage);
  const cacheWrite = codexCacheWriteTokens(preferredUsage);
  const reasoningOutput = reasoningOutputValue(preferredUsage);
  const totalInputTokens = inputTokensValue(totalUsage);
  const totalOutputTokens = numberValue(totalUsage.output_tokens);
  const totalCacheReadTokens = cachedInputValue(totalUsage);
  const totalReasoningTokens = reasoningOutputValue(totalUsage);

  return {
    snapshot: {
      agent: "codex",
      sessionId,
      source: "session-derived",
      updatedAt: timestamp,
      tokens: {
        input: inputTokens,
        output: outputTokens,
        total: totalTokens,
        cachedInput,
        reasoningOutput,
      },
      context:
        totalTokens !== undefined && modelContextWindow !== undefined
          ? {
              used: totalTokens,
              max: modelContextWindow,
              percent: (totalTokens / modelContextWindow) * 100,
            }
          : modelContextWindow !== undefined
            ? { max: modelContextWindow }
            : undefined,
      rateLimit: pickRateLimit(rateLimits),
      meta:
        Object.keys(totalUsage).length > 0
          ? {
              totalTokenUsage: totalUsage,
            }
          : undefined,
    },
    tokenWrite: {
      sessionId,
      agent: "codex",
      model,
      timestamp,
      inputTokens: codexInputTokensForStorage(inputTokens, cachedInput, cacheWrite),
      outputTokens,
      cacheReadTokens: cachedInput,
      cacheCreationTokens: cacheWrite,
      reasoningTokens: reasoningOutput,
      sourceKind: "codex-jsonl",
      sourceKey: makeCodexTokenUsageSourceKey(sessionId, {
        inputTokens,
        outputTokens,
        cacheReadTokens: cachedInput,
        reasoningTokens: reasoningOutput,
        totalInputTokens,
        totalOutputTokens,
        totalCacheReadTokens,
        totalReasoningTokens,
      }),
      ...projectFields(project),
    },
  };
}

function sessionIdFromPath(sourcePath: string): string | null {
  const basename = path.basename(sourcePath);
  const match = basename.match(/([0-9a-f]{8,}(?:-[0-9a-f]{4,}){3,})\.jsonl$/i);
  return match?.[1] ?? null;
}

export function createCodexSessionWatcher(options: CodexSessionWatcherOptions) {
  const pollIntervalMs = options.pollIntervalMs ?? 1500;
  const initialBootstrapLookbackMs =
    options.initialBootstrapLookbackMs ?? ACTIVE_SESSION_STALENESS_MS;
  const cursors = new Map<string, FileCursor>();
  const sessionModelMap = new Map<string, string>();
  const sessionProjectMap = new Map<string, ProjectAttribution>();
  const emittedTokenUsageSourceKeys = new Set<string>();
  const debug = process.env.CODEPAL_DEBUG_CODEX === "1";
  const scheduler = createAdaptivePollScheduler({
    poll: () => api.pollOnce(),
    fastIntervalMs: pollIntervalMs,
    maxIntervalMs: pollIntervalMs * 4,
    onError: (error) => {
      console.error("[CodePal Codex] poll failed:", (error as Error).message);
    },
  });
  let didInitialBootstrap = false;
  let pendingPoll: Promise<boolean> | undefined;

  async function pollFile({ filePath, stat }: SessionFile, initialCutoffMs: number | null): Promise<boolean> {
    const existing = cursors.get(filePath);
    const current = existing?.inode === stat.ino && existing.offset <= stat.size ? existing : undefined;
    const offset = current?.offset ?? 0;
    let nextOffset = offset;
    const sessionId = sessionIdFromPath(filePath);
    let sessionMeta = current?.sessionMeta;

    for await (const { line, nextOffset: lineEnd } of readSessionLogLines(filePath, offset, stat.size)) {
      nextOffset = lineEnd;
      const trimmed = line.trim();
      if (!trimmed) continue;
      const entry = parseLine(trimmed);
      if (entry?.type === "session_meta") {
        sessionMeta = normalizeCodexLogEvent(trimmed, filePath)?.meta;
        const project = resolveProjectAttribution({
          workspacePath: stringValue(sessionMeta?.workspacePath),
          cwd: stringValue(sessionMeta?.cwd),
        });
        if (sessionId && project) sessionProjectMap.set(sessionId, project);
      }
      if (initialCutoffMs !== null) {
        const rawTimestamp = entry?.timestamp;
        const timestamp = typeof rawTimestamp === "string" ? Date.parse(rawTimestamp) : rawTimestamp;
        if (typeof timestamp === "number" && timestamp < initialCutoffMs) continue;
      }
      if (entry?.type === "turn_context") {
        const payload =
          entry.payload && typeof entry.payload === "object"
            ? (entry.payload as Record<string, unknown>)
            : null;
        const model = typeof payload?.model === "string" ? payload.model : undefined;
        const sid = sessionIdFromPath(filePath);
        if (model && sid) {
          sessionModelMap.set(sid, model);
        }
        const project = resolveProjectAttribution({
          workspacePath: stringValue(sessionMeta?.workspacePath),
          cwd: stringValue(payload?.cwd),
        });
        if (project && sid) {
          sessionProjectMap.set(sid, project);
        }
      }
      const usageResult = usageSnapshotFromLine(
        trimmed,
        filePath,
        sessionModelMap.get(sessionId ?? ""),
        sessionProjectMap.get(sessionId ?? "") ?? null,
      );
      if (usageResult) {
        options.onUsageSnapshot?.(usageResult.snapshot);
        const sourceKey = usageResult.tokenWrite.sourceKey;
        if (!sourceKey || !emittedTokenUsageSourceKeys.has(sourceKey)) {
          if (sourceKey) {
            emittedTokenUsageSourceKeys.add(sourceKey);
          }
          options.onTokenUsage?.(usageResult.tokenWrite);
        }
      }
      const normalized = normalizeCodexLogEvent(trimmed, filePath);
      if (!normalized || !isSessionStatus(normalized.status)) continue;
      if (sessionMeta?.codex_thread_source === "guardian_review") continue;
      if (
        (sessionMeta?.codex_thread_source === "subagent" || sessionMeta?.codex_parent_session_id) &&
        normalized.meta?.codex_event_type === "item_completed" &&
        normalized.activityItems?.some((item) => item.source === "user")
      ) continue;
      if (debug) {
        console.log(
          "[CodePal Codex] event",
          normalized.sessionId,
          normalized.status,
          normalized.task ?? "",
        );
      }
      const normalizedModel =
        typeof normalized.meta?.model === "string"
          ? normalized.meta.model
          : sessionModelMap.get(normalized.sessionId);
      const activityItems = attachModelToMessageItems(
        normalized.activityItems,
        normalizedModel,
      );
      options.onEvent({
        type: normalized.type,
        sessionId: normalized.sessionId,
        tool: normalized.tool,
        status: normalized.status,
        task: normalized.task,
        timestamp: normalized.timestamp,
        meta: { ...sessionMeta, ...normalized.meta },
        ...(activityItems !== undefined ? { activityItems } : {}),
      });
    }

    cursors.set(filePath, { offset: nextOffset, inode: stat.ino, sessionMeta });
    return offset !== nextOffset;
  }

  async function pollSessions() {
    const initialCutoffMs = didInitialBootstrap || !Number.isFinite(initialBootstrapLookbackMs)
      ? null : Date.now() - initialBootstrapLookbackMs;
    const files = await listRecentSessionFiles(options.sessionsRoot, 5, (filePath) => filePath.endsWith(".jsonl"));
    if (debug) {
      console.log("[CodePal Codex] polling root", options.sessionsRoot, "files", files.map(({ filePath }) => filePath));
    }
    let hadActivity = false;
    for (const file of files) hadActivity = (await pollFile(file, initialCutoffMs)) || hadActivity;
    didInitialBootstrap = true;
    return hadActivity;
  }

  const api = {
    pollOnce() {
      pendingPoll ??= pollSessions().finally(() => { pendingPoll = undefined; });
      return pendingPoll;
    },
    start() {
      scheduler.start();
    },
    stop() {
      scheduler.stop();
    },
  };

  return api;
}
