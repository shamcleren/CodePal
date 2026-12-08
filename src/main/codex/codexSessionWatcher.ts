import fs from "node:fs";
import path from "node:path";
import type { SessionEvent } from "../session/sessionStore";
import { ACTIVE_SESSION_STALENESS_MS } from "../session/sessionStore";
import { normalizeCodexLogEvent } from "../../adapters/codex/normalizeCodexLogEvent";
import { isSessionStatus, type ActivityItem } from "../../shared/sessionTypes";
import type { UsageSnapshot, TokenUsageWrite } from "../../shared/usageTypes";
import type { ProjectAttribution } from "../../shared/projectAttribution";
import { createAdaptivePollScheduler } from "../session/createAdaptivePollScheduler";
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

function listJsonlFiles(root: string): string[] {
  if (!fs.existsSync(root)) return [];

  const files: string[] = [];
  const stack = [root];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      const pathname = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(pathname);
      } else if (entry.isFile() && pathname.endsWith(".jsonl")) {
        files.push(pathname);
      }
    }
  }
  return files
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
    .slice(0, 5)
    .sort();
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

  async function pollFile(filePath: string, initialCutoffMs: number | null): Promise<boolean> {
    const stat = fs.statSync(filePath);
    const existing = cursors.get(filePath) ?? { offset: 0 };
    const truncated = stat.size < existing.offset;
    const offset = truncated ? 0 : existing.offset;
    if (stat.size === offset && !truncated) return false;
    const content = fs.readFileSync(filePath).subarray(offset);
    const lastNewline = content.lastIndexOf(0x0a);
    if (lastNewline < 0) {
      if (truncated) cursors.delete(filePath);
      return false;
    }
    const lines = content.subarray(0, lastNewline).toString("utf8").split("\n");
    const sessionId = sessionIdFromPath(filePath);
    let sessionMeta = truncated ? undefined : existing.sessionMeta;

    for (const line of lines) {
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

    cursors.set(filePath, { offset: offset + lastNewline + 1, sessionMeta });
    return true;
  }

  const api = {
    async pollOnce() {
      const initialCutoffMs = didInitialBootstrap
        ? null
        : Number.isFinite(initialBootstrapLookbackMs)
          ? Date.now() - initialBootstrapLookbackMs
          : null;
      const files = listJsonlFiles(options.sessionsRoot);
      if (debug) {
        console.log("[CodePal Codex] polling root", options.sessionsRoot, "files", files);
      }
      let hadActivity = false;
      for (const filePath of files) {
        hadActivity = (await pollFile(filePath, initialCutoffMs)) || hadActivity;
      }
      didInitialBootstrap = true;
      return hadActivity;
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
