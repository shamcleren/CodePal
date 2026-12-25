import fs from "node:fs";
import path from "node:path";
import type { ActivityItem } from "../../shared/sessionTypes";
import { antigravityDataRoots, readAntigravityConversationMeta, type ConversationMeta } from "./antigravityUsage";
import type { createHistoryStore } from "../history/historyStore";
import { resolveProjectAttribution } from "../history/projectAttribution";

/**
 * Antigravity's hooks only report state, but each conversation also keeps a readable log at
 * `brain/<conversation>/.system_generated/logs/transcript.jsonl`. CodePal turns it into the same
 * activity items other agents produce: user prompts, assistant replies, tool calls and results.
 */
const MAX_BODY_LENGTH = 4_000;
export const ANTIGRAVITY_TRANSCRIPT_OFFSET_KEY_PREFIX = "antigravity-transcript-offset:";

type PendingCall = { callId: string; name: string };

export type AntigravityTranscriptEventType =
  | "USER_INPUT"
  | "PLANNER_RESPONSE"
  | "GENERIC"
  | "ERROR_MESSAGE";

export type AntigravityTranscriptRead = {
  items: ActivityItem[];
  /** Byte offset that is safe to resume from: every tool call before it already has its result. */
  nextOffset: number;
  firstPrompt?: string;
  model?: string;
  firstTimestamp?: number;
  lastTimestamp?: number;
  lastEventType?: AntigravityTranscriptEventType;
  pendingToolCalls?: number;
  isSubagent?: boolean;
};

function clipSummary(value: string | undefined, max = 360): string | undefined {
  if (!value) return undefined;
  const compact = value.replace(/\s+/g, " ").trim();
  if (!compact) return undefined;
  return compact.length > max ? `${compact.slice(0, max - 1)}…` : compact;
}

function extractSendMessageContent(body: string): string | undefined {
  const trimmed = body.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const message = typeof parsed.Message === "string"
        ? parsed.Message
        : typeof parsed.message === "string"
          ? parsed.message
          : undefined;
      if (message?.trim()) return message.trim();
    } catch {
      // fall through
    }
  }
  return trimmed;
}

export function buildAntigravitySubagentDelegationItem(options: {
  subagentId: string;
  rootParentId: string;
  read: AntigravityTranscriptRead;
  meta?: ConversationMeta;
}): ActivityItem | null {
  const { subagentId, read, meta } = options;
  if (read.items.length === 0) return null;

  const role = (meta?.agentName?.trim() || "subagent").replace(/^\[|\]$/g, "");
  let prompt = clipSummary(read.firstPrompt, 280);
  if (!prompt) {
    const firstUser = read.items.find((item) => item.kind === "message" && item.source === "user" && item.body.trim());
    prompt = clipSummary(firstUser?.body, 280);
  }

  let result: string | undefined;
  let hasError = false;
  let toolCalls = 0;
  for (let i = read.items.length - 1; i >= 0; i -= 1) {
    const item = read.items[i];
    if (item.kind === "tool" && item.toolPhase === "call") {
      toolCalls += 1;
      if (!result && item.toolName === "send_message") {
        result = clipSummary(extractSendMessageContent(item.body), 420);
      }
    } else if (item.kind === "message" && item.source === "assistant" && !result && item.body.trim()) {
      result = clipSummary(item.body, 420);
    } else if (item.tone === "error") {
      hasError = true;
      if (!result && item.body.trim()) {
        result = clipSummary(item.body, 320);
      }
    }
  }

  const startedAt = read.firstTimestamp ?? read.items[0]?.timestamp;
  const completedAt = read.lastTimestamp ?? read.items[read.items.length - 1]?.timestamp ?? Date.now();
  const status = hasError && !result ? "error" : "completed";
  const body = result || prompt || `${role} subagent finished`;

  return {
    id: `antigravity-subagent:${subagentId}`,
    kind: "note",
    source: "system",
    title: `[Subagent:${role}]`,
    body,
    timestamp: completedAt,
    ...(status === "error" ? { tone: "error" as const } : {}),
    meta: {
      subagent: {
        id: subagentId,
        parentId: options.rootParentId,
        role,
        ...(meta?.agentName ? { agentName: meta.agentName } : {}),
        ...(read.model ? { model: read.model } : {}),
        ...(prompt ? { prompt } : {}),
        ...(result ? { result } : {}),
        ...(startedAt !== undefined ? { startedAt } : {}),
        completedAt,
        status,
        toolCalls,
      },
    },
  };
}

export function antigravityTranscriptPath(root: string, conversationId: string): string {
  return path.join(root, "brain", conversationId, ".system_generated", "logs", "transcript.jsonl");
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function clip(value: string): string {
  return value.length > MAX_BODY_LENGTH ? `${value.slice(0, MAX_BODY_LENGTH - 1)}…` : value;
}

function userRequest(content: string): string {
  const match = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/.exec(content);
  return (match?.[1] ?? content).trim();
}

/** Tool results start with `Created At:` / `Completed At:` lines; keep the time, drop the noise. */
function toolOutput(content: string): { body: string; completedAt?: number } {
  let completedAt: number | undefined;
  const lines = content.split("\n");
  let index = 0;
  while (index < lines.length && /^(Created|Completed) At: /.test(lines[index])) {
    const match = /^Completed At: (.+)$/.exec(lines[index]);
    const parsed = match ? Date.parse(match[1]) : Number.NaN;
    if (Number.isFinite(parsed)) completedAt = parsed;
    index += 1;
  }
  return { body: lines.slice(index).join("\n").trim(), ...(completedAt !== undefined ? { completedAt } : {}) };
}

/** Antigravity stores each tool argument as a JSON-encoded string; decode them for display. */
function toolArguments(args: unknown): string {
  if (!args || typeof args !== "object" || Array.isArray(args)) return "";
  const decoded: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args as Record<string, unknown>)) {
    if (typeof value !== "string") {
      decoded[key] = value;
      continue;
    }
    try {
      decoded[key] = JSON.parse(value);
    } catch {
      decoded[key] = value;
    }
  }
  const entries = Object.entries(decoded);
  if (entries.length === 1 && typeof entries[0][1] === "string") return entries[0][1];
  return JSON.stringify(decoded, null, 2);
}

export function createAntigravityTranscriptParser(conversationId: string) {
  const sessionPrefix = `antigravity:${conversationId}`;
  const pending: PendingCall[] = [];

  function parse(line: string): {
    items: ActivityItem[];
    prompt?: string;
    model?: string;
    eventType?: AntigravityTranscriptEventType;
  } {
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return { items: [] };
    }
    const step = typeof entry.step_index === "number" ? entry.step_index : undefined;
    const timestamp = typeof entry.created_at === "string" ? Date.parse(entry.created_at) : Number.NaN;
    if (step === undefined || !Number.isFinite(timestamp)) return { items: [] };
    const id = (suffix: string) => `${sessionPrefix}:${step}:${suffix}`;
    const content = text(entry.content);

    switch (entry.type) {
      case "USER_INPUT": {
        const prompt = content ? userRequest(content) : "";
        if (!prompt) return { items: [] };
        return {
          prompt,
          eventType: "USER_INPUT",
          items: [{ id: id("user"), kind: "message", source: "user", title: "User", body: clip(prompt), timestamp }],
        };
      }
      case "PLANNER_RESPONSE": {
        const model = text(entry.model);
        // A new model turn means any call still waiting never produced a result line.
        pending.length = 0;
        const items: ActivityItem[] = [];
        if (content) {
          items.push({
            id: id("assistant"), kind: "message", source: "assistant", title: "Assistant", body: clip(content), timestamp,
            ...(model ? { meta: { model } } : {}),
          });
        }
        const calls = Array.isArray(entry.tool_calls) ? entry.tool_calls : [];
        calls.forEach((call, index) => {
          const record = call && typeof call === "object" ? (call as Record<string, unknown>) : {};
          const name = text(record.name) ?? "Tool";
          const callId = `${sessionPrefix}:${step}:${index}`;
          pending.push({ callId, name });
          items.push({
            id: id(`call:${index}`), kind: "tool", source: "tool", title: name, toolName: name, toolPhase: "call",
            body: clip(toolArguments(record.args) || name), timestamp, meta: { callId },
          });
        });
        return { items, model, eventType: "PLANNER_RESPONSE" };
      }
      case "GENERIC": {
        const call = pending.shift();
        if (!call) return { items: [] };
        const output = toolOutput(content ?? "");
        const failed = entry.status === "ERROR";
        const body = output.body || text(entry.error) || (failed ? "Error" : "OK");
        return {
          eventType: "GENERIC",
          items: [{
            id: id("result"), kind: "tool", source: "tool", title: call.name, toolName: call.name, toolPhase: "result",
            body: clip(body), timestamp: Math.max(timestamp, output.completedAt ?? timestamp), meta: { callId: call.callId },
            ...(failed ? { tone: "error" as const } : {}),
          }],
        };
      }
      case "ERROR_MESSAGE":
        return content
          ? {
              eventType: "ERROR_MESSAGE",
              items: [{ id: id("error"), kind: "note", source: "system", title: "Error", body: clip(content), tone: "error", timestamp }],
            }
          : { items: [] };
      default:
        return { items: [] };
    }
  }

  return { parse, idle: () => pending.length === 0, pendingCount: () => pending.length };
}

/** Reads complete lines from `start`. Re-reading the same lines yields the same item ids. */
export function readAntigravityTranscript(filePath: string, conversationId: string, start = 0): AntigravityTranscriptRead {
  const result: AntigravityTranscriptRead = { items: [], nextOffset: start };
  let size: number;
  try {
    size = fs.statSync(filePath).size;
  } catch {
    return result;
  }
  const from = start > size ? 0 : start;
  result.nextOffset = from;
  if (size === from) return result;
  const buffer = Buffer.alloc(size - from);
  const fd = fs.openSync(filePath, "r");
  try {
    fs.readSync(fd, buffer, 0, buffer.length, from);
  } finally {
    fs.closeSync(fd);
  }
  const parser = createAntigravityTranscriptParser(conversationId);
  let offset = from;
  let lineStart = 0;
  for (let index = buffer.indexOf(0x0a); index >= 0; index = buffer.indexOf(0x0a, lineStart)) {
    const line = buffer.subarray(lineStart, index).toString("utf8").trim();
    lineStart = index + 1;
    offset = from + lineStart;
    if (!line) continue;
    const parsed = parser.parse(line);
    for (const item of parsed.items) {
      result.items.push(item);
      result.firstTimestamp = result.firstTimestamp === undefined
        ? item.timestamp
        : Math.min(result.firstTimestamp, item.timestamp);
      result.lastTimestamp = Math.max(result.lastTimestamp ?? item.timestamp, item.timestamp);
    }
    result.firstPrompt ??= parsed.prompt;
    if (parsed.model) result.model = parsed.model;
    if (parsed.eventType) result.lastEventType = parsed.eventType;
    if (parser.idle()) result.nextOffset = offset;
  }
  result.pendingToolCalls = parser.pendingCount();
  return result;
}

function transcriptFiles(homeDir: string, conversationId: string): string[] {
  return antigravityDataRoots(homeDir)
    .map((root) => antigravityTranscriptPath(root, conversationId))
    .filter((file) => fs.existsSync(file));
}

/**
 * Live sync: re-reads a conversation's transcript shortly after its hooks fire and hands the new
 * activity items to `onItems`. Offsets survive restarts through `getOffset` / `setOffset`.
 */
export function createAntigravityTranscriptSync(options: {
  homeDir: string;
  onItems: (sessionId: string, read: AntigravityTranscriptRead) => void;
  getOffset?: (conversationId: string) => number;
  setOffset?: (conversationId: string, offset: number) => void;
  resolveMeta?: (conversationId: string) => ConversationMeta | undefined;
  delayMs?: number;
}) {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const offsets = new Map<string, number>();
  const delayMs = options.delayMs ?? 1_500;

  function syncNow(conversationId: string) {
    const meta = options.resolveMeta?.(conversationId);
    const rootParentId = meta?.rootParentConversationId;
    for (const file of transcriptFiles(options.homeDir, conversationId)) {
      try {
        if (rootParentId) {
          const fullRead = readAntigravityTranscript(file, conversationId, 0);
          const delegation = buildAntigravitySubagentDelegationItem({
            subagentId: conversationId,
            rootParentId,
            read: fullRead,
            meta,
          });
          if (delegation) {
            options.onItems(`antigravity:${rootParentId}`, {
              ...fullRead,
              items: [delegation],
              isSubagent: true,
            });
          }
          offsets.set(file, fullRead.nextOffset);
          options.setOffset?.(conversationId, fullRead.nextOffset);
          continue;
        }
        const start = offsets.get(file) ?? options.getOffset?.(conversationId) ?? 0;
        const read = readAntigravityTranscript(file, conversationId, start);
        if (read.items.length > 0) options.onItems(`antigravity:${conversationId}`, read);
        offsets.set(file, read.nextOffset);
        if (read.nextOffset !== start) options.setOffset?.(conversationId, read.nextOffset);
      } catch (error) {
        console.warn("[CodePal Antigravity] transcript sync failed:", error instanceof Error ? error.message : String(error));
      }
    }
  }

  return {
    syncNow,
    schedule(sessionId: string) {
      const conversationId = sessionId.replace(/^antigravity:/, "");
      if (!/^[A-Za-z0-9-]+$/.test(conversationId)) return;
      const existing = timers.get(conversationId);
      if (existing) clearTimeout(existing);
      timers.set(conversationId, setTimeout(() => {
        timers.delete(conversationId);
        syncNow(conversationId);
      }, delayMs));
    },
    dispose() {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
}

type TranscriptHistoryStore = Pick<ReturnType<typeof createHistoryStore>, "writeSessionEvent"> &
  Partial<Pick<ReturnType<typeof createHistoryStore>, "getHistoryMetaValue" | "setHistoryMetaValue" | "deleteSession">>;

export function antigravityTranscriptOffset(store: Partial<Pick<TranscriptHistoryStore, "getHistoryMetaValue">>, conversationId: string): number {
  const value = Number(store.getHistoryMetaValue?.(`${ANTIGRAVITY_TRANSCRIPT_OFFSET_KEY_PREFIX}${conversationId}`));
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Backfill: imports every Antigravity transcript (from where the last import stopped) into history. */
export function importAntigravityTranscripts(store: TranscriptHistoryStore, roots: string[]): number {
  let imported = 0;
  for (const root of roots) {
    const brain = path.join(root, "brain");
    let conversations: string[];
    try {
      conversations = fs.readdirSync(brain).filter((name) => /^[A-Za-z0-9-]+$/.test(name));
    } catch {
      continue;
    }
    if (conversations.length === 0) continue;
    let meta: Map<string, ConversationMeta> | null = null;
    const getMeta = () => {
      meta ??= readAntigravityConversationMeta(root);
      return meta;
    };
    for (const conversationId of conversations) {
      const file = antigravityTranscriptPath(root, conversationId);
      let size: number;
      try {
        size = fs.statSync(file).size;
      } catch {
        continue;
      }
      const start = antigravityTranscriptOffset(store, conversationId);
      if (size === start && start > 0) continue;

      const info = getMeta().get(conversationId);
      const rootParentId = info?.rootParentConversationId;

      if (rootParentId) {
        // Fold Antigravity subagents into their root parent and purge any legacy orphan subagent session row.
        store.deleteSession?.(`antigravity:${conversationId}`);
        const fullRead = readAntigravityTranscript(file, conversationId, 0);
        if (fullRead.nextOffset !== start && fullRead.lastTimestamp !== undefined) {
          const delegation = buildAntigravitySubagentDelegationItem({
            subagentId: conversationId,
            rootParentId,
            read: fullRead,
            meta: info,
          });
          if (delegation) {
            const parentInfo = getMeta().get(rootParentId);
            const project = resolveProjectAttribution({ workspacePath: parentInfo?.workspacePath ?? info?.workspacePath });
            store.writeSessionEvent({
              session: {
                id: `antigravity:${rootParentId}`,
                tool: "antigravity",
                status: "completed",
                ...(parentInfo?.title?.trim() ? { title: parentInfo.title.trim() } : {}),
                updatedAt: fullRead.lastTimestamp,
                hasPendingActions: false,
                ...(project ? { projectPath: project.projectPath, projectName: project.projectName } : {}),
              },
              activityItems: [delegation],
            });
            imported += 1;
          }
          store.setHistoryMetaValue?.(`${ANTIGRAVITY_TRANSCRIPT_OFFSET_KEY_PREFIX}${conversationId}`, String(fullRead.nextOffset));
        }
        continue;
      }

      const read = readAntigravityTranscript(file, conversationId, start);
      if (read.items.length > 0 && read.lastTimestamp !== undefined) {
        const project = resolveProjectAttribution({ workspacePath: info?.workspacePath });
        const title = info?.title?.trim() || read.firstPrompt?.replace(/\s+/g, " ").slice(0, 160);
        store.writeSessionEvent({
          session: {
            id: `antigravity:${conversationId}`,
            tool: "antigravity",
            status: "completed",
            ...(title ? { title } : {}),
            ...(read.model ? { model: read.model } : {}),
            updatedAt: read.lastTimestamp,
            hasPendingActions: false,
            ...(project ? { projectPath: project.projectPath, projectName: project.projectName } : {}),
          },
          activityItems: read.items,
        });
        imported += read.items.length;
      }
      if (read.nextOffset !== start) {
        store.setHistoryMetaValue?.(`${ANTIGRAVITY_TRANSCRIPT_OFFSET_KEY_PREFIX}${conversationId}`, String(read.nextOffset));
      }
    }
  }
  return imported;
}
