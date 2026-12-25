import path from "node:path";
import type { ActivityItem, SessionStatus } from "../../shared/sessionTypes";
import type { SessionEvent } from "../session/sessionStore";
import { ACTIVE_SESSION_STALENESS_MS } from "../session/sessionStore";
import { createAdaptivePollScheduler } from "../session/createAdaptivePollScheduler";
import { listRecentSessionFiles, readSessionLogLines, type SessionFile } from "../session/sessionFileIO";
import { resolveProjectAttribution } from "../history/projectAttribution";

const DEFAULT_POLL_INTERVAL_MS = 2_000;
const MAX_POLL_INTERVAL_MS = 8_000;
const RUNNING_WINDOW_MS = 90_000;
const MAX_BODY_LENGTH = 4_000;

type CursorSessionWatcherOptions = {
  projectsRoot: string;
  onEvent: (event: SessionEvent) => void;
  pollIntervalMs?: number;
  initialBootstrapLookbackMs?: number;
  now?: () => number;
};

type FileCursor = {
  offset: number;
  inode: number;
  lineIndex: number;
  title?: string;
  workspacePath?: string;
};

function clip(value: string, max = MAX_BODY_LENGTH): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function extractUserQuery(text: string): { query: string; timestamp?: number } {
  let timestamp: number | undefined;
  const tsMatch = /<timestamp>\s*([\s\S]*?)\s*<\/timestamp>/i.exec(text);
  if (tsMatch?.[1]) {
    const cleaned = tsMatch[1].replace(/\s*\(UTC([+-]\d+)\)\s*$/i, " GMT$1").trim();
    const parsed = Date.parse(cleaned);
    if (Number.isFinite(parsed)) {
      timestamp = parsed;
    }
  }
  const queryMatch = /<user_query>\s*([\s\S]*?)\s*<\/user_query>/i.exec(text);
  const query = (queryMatch?.[1] ?? text)
    .replace(/<timestamp>[\s\S]*?<\/timestamp>/gi, "")
    .replace(/<message_address>[\s\S]*?<\/message_address>/gi, "")
    .trim();
  return { query, ...(timestamp !== undefined ? { timestamp } : {}) };
}

function extractPathHintFromToolInput(input: unknown): string | undefined {
  const rec = asRecord(input);
  if (!rec) return undefined;
  for (const key of ["path", "file_path", "target_file", "directory", "cwd", "workdir"]) {
    const value = rec[key];
    if (typeof value === "string" && value.startsWith("/")) {
      return value;
    }
  }
  return undefined;
}

function summarizeToolInput(input: unknown, name: string): string {
  const rec = asRecord(input);
  if (!rec) return name;
  for (const key of ["command", "path", "file_path", "pattern", "query", "description"]) {
    const value = rec[key];
    if (typeof value === "string" && value.trim()) {
      return clip(value.trim(), 500);
    }
  }
  try {
    return clip(JSON.stringify(rec), 500);
  } catch {
    return name;
  }
}

function decodeCursorProjectDir(projectsRoot: string, filePath: string): string | undefined {
  const rel = path.relative(projectsRoot, filePath);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return undefined;
  const projectSlug = rel.split(path.sep)[0];
  if (!projectSlug) return undefined;
  // Cursor encodes `/Users/foo/bar` as `Users-foo-bar` (skip ephemeral /var/folders temp dirs).
  if (projectSlug.startsWith("var-folders-")) return undefined;
  if (projectSlug.startsWith("Users-") || projectSlug.startsWith("home-")) {
    return `/${projectSlug.replace(/-/g, "/")}`;
  }
  return undefined;
}

function parseCursorTranscriptLine(
  line: string,
  sessionId: string,
  lineIndex: number,
  fallbackTimestamp: number,
): {
  items: ActivityItem[];
  title?: string;
  workspaceHint?: string;
  statusHint?: SessionStatus;
  timestamp?: number;
} {
  let entry: Record<string, unknown>;
  try {
    const parsed = JSON.parse(line) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { items: [] };
    entry = parsed as Record<string, unknown>;
  } catch {
    return { items: [] };
  }

  const idPrefix = `cursor-transcript:${sessionId}:${lineIndex}`;

  if (entry.type === "turn_ended") {
    const isError = entry.status === "error";
    const errText = typeof entry.error === "string" && entry.error.trim() ? entry.error.trim() : undefined;
    return {
      statusHint: isError ? "error" : "completed",
      timestamp: fallbackTimestamp,
      items:
        isError && errText
          ? [
              {
                id: `${idPrefix}:turn-error`,
                kind: "note",
                source: "system",
                title: "Error",
                body: clip(errText),
                tone: "error",
                timestamp: fallbackTimestamp,
              },
            ]
          : [],
    };
  }

  const role = entry.role;
  const message = asRecord(entry.message);
  const content = Array.isArray(message?.content) ? message.content : [];
  const items: ActivityItem[] = [];
  let title: string | undefined;
  let workspaceHint: string | undefined;
  let timestamp = fallbackTimestamp;
  let statusHint: SessionStatus | undefined;

  if (role === "user") {
    const textParts: string[] = [];
    for (const block of content) {
      const rec = asRecord(block);
      if (rec?.type === "text" && typeof rec.text === "string" && rec.text.trim()) {
        textParts.push(rec.text);
      }
    }
    const raw = textParts.join("\n").trim();
    if (raw) {
      const extracted = extractUserQuery(raw);
      if (extracted.timestamp !== undefined) timestamp = extracted.timestamp;
      if (extracted.query) {
        title = extracted.query.split(/\r?\n/)[0]?.trim().slice(0, 160);
        items.push({
          id: `${idPrefix}:user`,
          kind: "message",
          source: "user",
          title: "User",
          body: clip(extracted.query),
          timestamp,
        });
        statusHint = "running";
      }
    }
  } else if (role === "assistant") {
    let hasToolUse = false;
    content.forEach((block, blockIndex) => {
      const rec = asRecord(block);
      if (!rec) return;
      if (rec.type === "text" && typeof rec.text === "string" && rec.text.trim()) {
        items.push({
          id: `${idPrefix}:text:${blockIndex}`,
          kind: "message",
          source: "assistant",
          title: "Assistant",
          body: clip(rec.text.trim()),
          timestamp,
        });
      } else if (rec.type === "tool_use") {
        hasToolUse = true;
        const name = typeof rec.name === "string" && rec.name.trim() ? rec.name.trim() : "Tool";
        workspaceHint ??= extractPathHintFromToolInput(rec.input);
        items.push({
          id: `${idPrefix}:tool:${blockIndex}`,
          kind: "tool",
          source: "tool",
          title: name,
          toolName: name,
          toolPhase: "call",
          body: summarizeToolInput(rec.input, name),
          timestamp,
          meta: { callId: `${idPrefix}:${blockIndex}` },
        });
      }
    });
    if (items.length > 0) {
      statusHint = hasToolUse ? "running" : "completed";
    }
  }

  return { items, title, workspaceHint, statusHint, timestamp };
}

function isCursorTranscriptFile(filePath: string): boolean {
  const normalized = filePath.split(path.sep);
  return normalized.includes("agent-transcripts") && filePath.endsWith(".jsonl");
}

/**
 * Passive, read-only watcher for Cursor's local agent transcripts under
 * `~/.cursor/projects/<workspace>/agent-transcripts/<sessionId>/<sessionId>.jsonl`.
 * Enables zero-config auto-discovery of Cursor sessions without requiring hooks.
 */
export function createCursorSessionWatcher(options: CursorSessionWatcherOptions) {
  const now = options.now ?? Date.now;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const initialBootstrapLookbackMs =
    options.initialBootstrapLookbackMs ?? ACTIVE_SESSION_STALENESS_MS;
  const cursors = new Map<string, FileCursor>();

  async function processFile(file: SessionFile, currentNow: number): Promise<boolean> {
    if (!isCursorTranscriptFile(file.filePath)) return false;
    const sessionId = path.basename(file.filePath, ".jsonl").trim();
    if (!sessionId) return false;
    if (currentNow - file.stat.mtimeMs > initialBootstrapLookbackMs && !cursors.has(file.filePath)) {
      cursors.set(file.filePath, {
        offset: file.stat.size,
        inode: file.stat.ino,
        lineIndex: 0,
      });
      return false;
    }

    const existing = cursors.get(file.filePath);
    const resetCursor = !existing || existing.inode !== file.stat.ino || file.stat.size < existing.offset;
    const startOffset = resetCursor ? 0 : existing.offset;
    if (!resetCursor && file.stat.size === startOffset) return false;

    let lineIndex = resetCursor ? 0 : existing.lineIndex;
    let nextOffset = startOffset;
    let title = existing?.title;
    let workspacePath = existing?.workspacePath;
    let latestTimestamp = file.stat.mtimeMs;
    let lastStatusHint: SessionStatus | undefined;
    const allItems: ActivityItem[] = [];

    for await (const { line: rawLine, nextOffset: offsetAfterLine } of readSessionLogLines(
      file.filePath,
      startOffset,
      file.stat.size,
    )) {
      nextOffset = offsetAfterLine;
      const trimmed = rawLine.trim();
      const idx = lineIndex;
      lineIndex += 1;
      if (!trimmed) continue;
      const parsed = parseCursorTranscriptLine(trimmed, sessionId, idx, file.stat.mtimeMs);
      if (parsed.title && !title) title = parsed.title;
      if (parsed.workspaceHint && !workspacePath) {
        const resolved = resolveProjectAttribution({ workspacePath: parsed.workspaceHint });
        if (resolved) workspacePath = resolved.projectPath;
      }
      if (parsed.timestamp !== undefined) latestTimestamp = Math.max(latestTimestamp, parsed.timestamp);
      if (parsed.statusHint) lastStatusHint = parsed.statusHint;
      for (const item of parsed.items) {
        allItems.push(item);
      }
    }

    if (!workspacePath) {
      const decoded = decodeCursorProjectDir(options.projectsRoot, file.filePath);
      const resolved = decoded ? resolveProjectAttribution({ workspacePath: decoded }) : null;
      if (resolved) workspacePath = resolved.projectPath;
    }

    cursors.set(file.filePath, {
      offset: nextOffset,
      inode: file.stat.ino,
      lineIndex,
      title,
      workspacePath,
    });

    if (allItems.length === 0 && !lastStatusHint) {
      return false;
    }

    const isFresh = currentNow - file.stat.mtimeMs <= RUNNING_WINDOW_MS;
    const status: SessionStatus =
      lastStatusHint === "error"
        ? "error"
        : lastStatusHint === "running" && isFresh
          ? "running"
          : "completed";

    options.onEvent({
      sessionId,
      tool: "cursor",
      status,
      ...(title ? { title } : {}),
      timestamp: latestTimestamp,
      activityItems: allItems,
      meta: {
        source: "cursor-transcript",
        ...(workspacePath ? { workspacePath } : {}),
      },
    });
    return true;
  }

  async function pollOnce(): Promise<boolean> {
    const currentNow = now();
    const files = await listRecentSessionFiles(
      options.projectsRoot,
      40,
      (filePath) => isCursorTranscriptFile(filePath),
    );
    let hadActivity = false;
    for (const file of files) {
      if (await processFile(file, currentNow)) {
        hadActivity = true;
      }
    }
    return hadActivity;
  }

  const scheduler = createAdaptivePollScheduler({
    poll: pollOnce,
    fastIntervalMs: pollIntervalMs,
    maxIntervalMs: Math.max(pollIntervalMs * 4, MAX_POLL_INTERVAL_MS),
    onError: (error) => {
      console.warn(
        "[CodePal Cursor] transcript watcher poll failed:",
        error instanceof Error ? error.message : String(error),
      );
    },
  });

  return {
    pollOnce,
    start() {
      scheduler.start();
    },
    stop() {
      scheduler.stop();
    },
  };
}
