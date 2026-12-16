import path from "node:path";
import { normalizeClaudeLogEvent } from "../../adapters/claude/normalizeClaudeLogEvent";
import type { SessionEvent } from "../session/sessionStore";
import { ACTIVE_SESSION_STALENESS_MS } from "../session/sessionStore";
import { isSessionStatus, type ActivityItem } from "../../shared/sessionTypes";
import type { UsageSnapshot, TokenUsageWrite } from "../../shared/usageTypes";
import type { ProjectAttribution } from "../../shared/projectAttribution";
import { createAdaptivePollScheduler } from "../session/createAdaptivePollScheduler";
import { listRecentSessionFiles, readSessionLogLines, type SessionFile } from "../session/sessionFileIO";
import { resolveProjectAttribution } from "../history/projectAttribution";
import {
  applyClaudeSubagentFolding,
  loadClaudeTeamRegistry,
  resolveClaudeSubagentContext,
} from "./claudeAgentTeams";

type ClaudeSessionWatcherOptions = {
  projectsRoot: string;
  teamsRoot?: string;
  onEvent: (event: SessionEvent) => void;
  onUsageSnapshot?: (snapshot: UsageSnapshot) => void;
  onTokenUsage?: (entry: TokenUsageWrite) => void;
  pollIntervalMs?: number;
  initialBootstrapLookbackMs?: number;
};

type FileCursor = {
  offset: number;
  inode: number;
};

type SessionToolState = {
  toolNamesByCallId: Map<string, string>;
};

function parseLine(line: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(line) as Record<string, unknown>;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function projectFields(project: ProjectAttribution | null | undefined) {
  return project
    ? { projectPath: project.projectPath, projectName: project.projectName }
    : {};
}

function decodedClaudeProjectPath(root: string, filePath: string): string | undefined {
  const relative = path.relative(root, filePath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    return undefined;
  }
  const projectDir = relative.split(path.sep).find(Boolean);
  if (!projectDir?.startsWith("-")) {
    return undefined;
  }
  const decoded = `/${projectDir.slice(1).replace(/-/g, "/")}`;
  return decoded === "/" ? undefined : decoded;
}

function extractUsageSnapshot(
  entry: Record<string, unknown> | null,
  sourcePath: string,
  projectsRoot: string,
): { snapshot: UsageSnapshot; tokenWrite: TokenUsageWrite } | null {
  if (!entry || entry.type !== "assistant") {
    return null;
  }
  const sessionId =
    (typeof entry.sessionId === "string" && entry.sessionId.trim()) ||
    path.basename(sourcePath, ".jsonl");
  if (!sessionId) {
    return null;
  }

  const message = asRecord(entry.message);
  const usage = asRecord(message?.usage);
  if (!usage) {
    return null;
  }

  const input = numberValue(usage.prompt_cache_miss_tokens) ?? numberValue(usage.input_tokens);
  const output = numberValue(usage.output_tokens);
  const cachedInput =
    numberValue(usage.cache_read_input_tokens) ?? numberValue(usage.prompt_cache_hit_tokens);
  const cacheCreation = numberValue(usage.cache_creation_input_tokens);
  const total =
    input !== undefined || output !== undefined || cachedInput !== undefined
      ? (input ?? 0) + (output ?? 0) + (cachedInput ?? 0)
      : undefined;
  const model = typeof message?.model === "string" ? message.model : undefined;
  const timestamp = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : Date.now();
  const messageId =
    (typeof message?.id === "string" && message.id.trim()) ||
    (typeof entry.uuid === "string" && entry.uuid.trim());
  const project =
    resolveProjectAttribution({ cwd: stringValue(entry.cwd) }) ??
    resolveProjectAttribution({ cwd: decodedClaudeProjectPath(projectsRoot, sourcePath) });

  return {
    snapshot: {
      agent: "claude",
      sessionId,
      source: "session-derived",
      updatedAt: timestamp,
      ...(model ? { title: model } : {}),
      tokens: {
        input,
        output,
        total,
        cachedInput,
      },
      meta: {
        ...(model ? { model } : {}),
      },
    },
    tokenWrite: {
      sessionId,
      agent: "claude",
      model,
      timestamp,
      inputTokens: input,
      outputTokens: output,
      cacheReadTokens: cachedInput,
      cacheCreationTokens: cacheCreation,
      sourceKind: "claude-jsonl",
      sourceKey: messageId
        ? `claude:${messageId}`
        : `claude:${path.resolve(sourcePath)}:${timestamp}:${input ?? 0}:${output ?? 0}:${cachedInput ?? 0}:${cacheCreation ?? 0}`,
      ...projectFields(project),
    },
  };
}

function stateForSession(
  stateBySessionId: Map<string, SessionToolState>,
  sessionId: string,
): SessionToolState {
  const existing = stateBySessionId.get(sessionId);
  if (existing) {
    return existing;
  }
  const created: SessionToolState = {
    toolNamesByCallId: new Map<string, string>(),
  };
  stateBySessionId.set(sessionId, created);
  return created;
}

function firstCallId(items: ActivityItem[] | undefined): string | undefined {
  const raw = items?.[0]?.meta?.callId;
  return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
}

function rewriteToolResultNames(
  event: SessionEvent,
  toolNamesByCallId: Map<string, string>,
): SessionEvent {
  const callId = firstCallId(event.activityItems);
  if (!callId) {
    return event;
  }
  const toolName = toolNamesByCallId.get(callId);
  if (!toolName) {
    return event;
  }
  return {
    ...event,
    task: event.task === "Tool result" ? toolName : event.task,
    activityItems: event.activityItems?.map((item) =>
      item.kind === "tool" && item.toolPhase === "result"
        ? {
            ...item,
            title: toolName,
            toolName,
          }
        : item,
    ),
  };
}

export function createClaudeSessionWatcher(options: ClaudeSessionWatcherOptions) {
  const pollIntervalMs = options.pollIntervalMs ?? 1500;
  const initialBootstrapLookbackMs =
    options.initialBootstrapLookbackMs ?? ACTIVE_SESSION_STALENESS_MS;
  const cursors = new Map<string, FileCursor>();
  const stateBySessionId = new Map<string, SessionToolState>();
  const knownSubagentsByParent = new Map<string, Set<string>>();
  const teamsRoot = options.teamsRoot ?? path.join(path.dirname(options.projectsRoot), "teams");
  const scheduler = createAdaptivePollScheduler({
    poll: () => api.pollOnce(),
    fastIntervalMs: pollIntervalMs,
    maxIntervalMs: pollIntervalMs * 4,
    onError: (error) => {
      console.error("[CodePal Claude] poll failed:", (error as Error).message);
    },
  });
  let didInitialBootstrap = false;
  let pendingPoll: Promise<boolean> | undefined;

  async function pollFile(
    { filePath, stat }: SessionFile,
    initialCutoffMs: number | null,
    getTeamRegistry: () => ReturnType<typeof loadClaudeTeamRegistry>,
  ): Promise<boolean> {
    const existing = cursors.get(filePath);
    const current =
      existing?.inode === stat.ino && existing.offset <= stat.size ? existing : undefined;
    const offset = current?.offset ?? 0;
    if (offset >= stat.size) {
      if (!current) {
        cursors.set(filePath, { offset, inode: stat.ino });
      }
      return false;
    }

    const teamRegistry = getTeamRegistry();
    let nextOffset = offset;

    for await (const { line, nextOffset: lineEnd } of readSessionLogLines(
      filePath,
      offset,
      stat.size,
    )) {
      nextOffset = lineEnd;
      const trimmed = line.trim();
      if (!trimmed) continue;

      const parsedEntry = parseLine(trimmed);
      if (initialCutoffMs !== null) {
        const parsedTimestamp =
          typeof parsedEntry?.timestamp === "string" ? Date.parse(parsedEntry.timestamp) : NaN;
        if (Number.isFinite(parsedTimestamp) && parsedTimestamp < initialCutoffMs) {
          continue;
        }
      }

      const subagentCtx = resolveClaudeSubagentContext(parsedEntry, filePath, teamRegistry);

      const usageResult = extractUsageSnapshot(parsedEntry, filePath, options.projectsRoot);
      if (usageResult) {
        const snapshotSessionId = subagentCtx.foldIntoSessionId ?? usageResult.snapshot.sessionId;
        const tokenSessionId = subagentCtx.foldIntoSessionId ?? usageResult.tokenWrite.sessionId;
        options.onUsageSnapshot?.({
          ...usageResult.snapshot,
          sessionId: snapshotSessionId,
        });
        options.onTokenUsage?.({
          ...usageResult.tokenWrite,
          sessionId: tokenSessionId,
        });
      }

      const normalized = normalizeClaudeLogEvent(trimmed, filePath);
      if (!normalized || !isSessionStatus(normalized.status)) {
        continue;
      }

      const sessionState = stateForSession(stateBySessionId, normalized.sessionId);
      const toolCall = normalized.activityItems?.find(
        (item) => item.kind === "tool" && item.toolPhase === "call",
      );
      const callId =
        typeof toolCall?.meta?.callId === "string" ? toolCall.meta.callId.trim() : undefined;
      if (callId && toolCall.toolName) {
        sessionState.toolNamesByCallId.set(callId, toolCall.toolName);
      }

      const rewritten = rewriteToolResultNames(normalized, sessionState.toolNamesByCallId);
      const folded = applyClaudeSubagentFolding(
        {
          type: rewritten.type,
          sessionId: rewritten.sessionId,
          tool: rewritten.tool,
          status: rewritten.status,
          task: rewritten.task,
          timestamp: rewritten.timestamp,
          ...(rewritten.meta !== undefined ? { meta: rewritten.meta } : {}),
          ...(rewritten.activityItems !== undefined
            ? { activityItems: rewritten.activityItems }
            : {}),
        },
        subagentCtx,
        knownSubagentsByParent,
      );

      options.onEvent(folded);
    }

    cursors.set(filePath, { offset: nextOffset, inode: stat.ino });
    return offset !== nextOffset;
  }

  async function pollSessions(): Promise<boolean> {
    const initialCutoffMs = didInitialBootstrap
      ? null
      : Number.isFinite(initialBootstrapLookbackMs)
        ? Date.now() - initialBootstrapLookbackMs
        : null;
    const files = await listRecentSessionFiles(options.projectsRoot, 10, (filePath) =>
      filePath.endsWith(".jsonl"),
    );
    let teamRegistry: ReturnType<typeof loadClaudeTeamRegistry> | undefined;
    const getTeamRegistry = () => {
      teamRegistry ??= loadClaudeTeamRegistry(teamsRoot);
      return teamRegistry;
    };
    let hadActivity = false;
    for (const file of files) {
      hadActivity = (await pollFile(file, initialCutoffMs, getTeamRegistry)) || hadActivity;
    }
    if (cursors.size > 64) {
      const activePaths = new Set(files.map((file) => file.filePath));
      for (const filePath of cursors.keys()) {
        if (!activePaths.has(filePath)) cursors.delete(filePath);
      }
    }
    didInitialBootstrap = true;
    return hadActivity;
  }

  const api = {
    pollOnce() {
      pendingPoll ??= pollSessions().finally(() => {
        pendingPoll = undefined;
      });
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
