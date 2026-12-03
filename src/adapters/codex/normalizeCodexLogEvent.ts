import path from "node:path";
import type { StatusChangeUpstreamEvent } from "../shared/eventEnvelope";
import type { ActivityItem } from "../../shared/sessionTypes";
import { normalizeToolInvocationText } from "../shared/toolInvocationText";

function parseLine(line: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(line) as Record<string, unknown>;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function firstLine(text: string | undefined, fallback?: string): string | undefined {
  if (typeof text !== "string") return fallback;
  const trimmed = text.trim();
  if (!trimmed) return fallback;
  return trimmed.split(/\r?\n/, 1)[0]?.trim() || fallback;
}

function fullText(text: string | undefined, fallback?: string): string | undefined {
  if (typeof text !== "string") return fallback;
  const trimmed = text.trim();
  return trimmed || fallback;
}

function firstContentText(content: unknown, depth = 0): string | undefined {
  if (depth > 5 || content === null || content === undefined) return undefined;

  const direct = fullText(typeof content === "string" ? content : undefined);
  if (direct) {
    return direct;
  }

  if (Array.isArray(content)) {
    for (const item of content) {
      const nested = firstContentText(item, depth + 1);
      if (nested) {
        return nested;
      }
    }
    return undefined;
  }

  if (typeof content !== "object") {
    return undefined;
  }

  const record = content as Record<string, unknown>;
  return firstContentText(record.text, depth + 1) ?? firstContentText(record.content, depth + 1);
}

function stringifyValue(value: unknown): string | undefined {
  const direct = fullText(typeof value === "string" ? value : undefined);
  if (direct) {
    return direct;
  }

  const nested = firstContentText(value);
  if (nested) {
    return nested;
  }

  if (typeof value === "object" && value !== null) {
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return undefined;
    }
  }

  return undefined;
}

function responseItemMessageText(payload: Record<string, unknown>): string | undefined {
  return (
    fullText(typeof payload.text === "string" ? payload.text : undefined) ??
    fullText(typeof payload.message === "string" ? payload.message : undefined) ??
    firstContentText(payload.content)
  );
}

function parseTimestamp(raw: unknown): number {
  if (typeof raw === "string") {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw;
  }
  return Date.now();
}

function sessionIdFromPath(sourcePath: string): string | null {
  const basename = path.basename(sourcePath);
  const match = basename.match(/([0-9a-f]{8,}(?:-[0-9a-f]{4,}){3,})\.jsonl$/i);
  return match?.[1] ?? null;
}

function pickSessionId(entry: Record<string, unknown>, sourcePath: string): string | null {
  const payload =
    entry.payload && typeof entry.payload === "object"
      ? (entry.payload as Record<string, unknown>)
      : undefined;

  if (entry.type === "session_meta") {
    const raw = payload?.id;
    if (typeof raw === "string" && raw.trim()) {
      return raw.trim();
    }
  }
  return sessionIdFromPath(sourcePath);
}

function taskFromSessionMeta(payload: Record<string, unknown>): string {
  const cwd = typeof payload.cwd === "string" ? payload.cwd.trim() : "";
  const cwdBase = cwd ? path.basename(cwd) : "";
  return cwdBase ? `Codex session: ${cwdBase}` : "Codex session";
}

function metaForEntry(
  entryType: string,
  payload: Record<string, unknown>,
  sourcePath: string,
): Record<string, unknown> {
  const meta: Record<string, unknown> = {
    event_type: entryType,
    source_path: sourcePath,
  };

  if (entryType === "session_meta" || entryType === "turn_context") {
    if (typeof payload.cwd === "string" && payload.cwd.trim()) meta.cwd = payload.cwd.trim();
    if (typeof payload.model === "string" && payload.model.trim()) {
      meta.model = payload.model.trim();
    }
    if (typeof payload.model_provider === "string" && payload.model_provider.trim()) {
      meta.model_provider = payload.model_provider.trim();
    }
    if (entryType === "session_meta" && Array.isArray(payload.runtime_workspace_roots) &&
        payload.runtime_workspace_roots.length === 1 && typeof payload.runtime_workspace_roots[0] === "string") {
      meta.workspacePath = payload.runtime_workspace_roots[0];
    }
    if (entryType === "session_meta" && typeof payload.thread_source === "string" && payload.thread_source.trim()) {
      meta.codex_thread_source = payload.thread_source.trim();
    }
    if (entryType === "session_meta" && payload.thread_source === "subagent" &&
        typeof payload.parent_thread_id === "string" && payload.parent_thread_id.trim() &&
        payload.parent_thread_id.trim() !== payload.id) {
      meta.codex_parent_session_id = payload.parent_thread_id.trim();
    }
    if (entryType === "session_meta" && typeof payload.source === "string" && payload.source.trim()) {
      meta.source = payload.source.trim();
    } else if (entryType === "session_meta" && payload.source && typeof payload.source === "object") {
      const src = payload.source as Record<string, unknown>;
      const subagent = src.subagent as Record<string, unknown> | undefined;
      if (subagent && typeof subagent.other === "string" && subagent.other.trim()) {
        const subagentKind = subagent.other.trim();
        meta.codex_subagent_kind = subagentKind;
        meta.source = `subagent:${subagentKind}`;
      }
    }
    return meta;
  }

  if (entryType === "event_msg") {
    if (typeof payload.type === "string" && payload.type.trim()) {
      meta.codex_event_type = payload.type.trim();
    }
    if (typeof payload.phase === "string" && payload.phase.trim()) {
      meta.phase = payload.phase.trim();
    }
    return meta;
  }

  if (entryType === "response_item") {
    if (typeof payload.type === "string" && payload.type.trim()) {
      meta.item_type = payload.type.trim();
    }
    if (typeof payload.role === "string" && payload.role.trim()) {
      meta.role = payload.role.trim();
    }
    return meta;
  }

  return meta;
}

export function normalizeCodexLogEvent(
  line: string,
  sourcePath: string,
): StatusChangeUpstreamEvent | null {
  const entry = parseLine(line);
  if (!entry) return null;

  const entryType = typeof entry.type === "string" ? entry.type : "";
  const payload =
    entry.payload && typeof entry.payload === "object"
      ? (entry.payload as Record<string, unknown>)
      : {};
  const sessionId = pickSessionId(entry, sourcePath);
  if (!sessionId) return null;

  let status: string | null = null;
  let task: string | undefined;
  let activityItems: ActivityItem[] | undefined;
  const timestamp = parseTimestamp(entry.timestamp);

  if (entryType === "session_meta" || entryType === "turn_context") {
    status = "running";
    task = taskFromSessionMeta(payload);
  } else if (entryType === "event_msg") {
    const eventType = typeof payload.type === "string" ? payload.type : "";
    const phase = typeof payload.phase === "string" ? payload.phase : "";
    switch (eventType) {
      case "user_message": {
        status = "running";
        task = firstLine(typeof payload.message === "string" ? payload.message : undefined);
        const fullMessage = fullText(typeof payload.message === "string" ? payload.message : undefined);
        if (fullMessage) {
          activityItems = [
            {
              id: `codex:${timestamp}:user-message`,
              kind: "message",
              source: "user",
              title: "User",
              body: fullMessage,
              timestamp,
            },
          ];
        }
        break;
      }
      case "task_started":
        status = "running";
        task = "Working";
        activityItems = [
          {
            id: `codex:${timestamp}:task-started`,
            kind: "note",
            source: "system",
            title: "Running",
            body: "Working",
            timestamp,
            tone: "running",
          },
        ];
        break;
      case "task_complete": {
        status = "completed";
        const fullLastAgentMessage = fullText(
          typeof payload.last_agent_message === "string" ? payload.last_agent_message : undefined,
        );
        task = firstLine(fullLastAgentMessage);
        activityItems = [];
        if (fullLastAgentMessage) {
          activityItems = [
            {
              id: `codex:${timestamp}:task-complete`,
              kind: "message",
              source: "assistant",
              title: "Assistant",
              body: fullLastAgentMessage,
              timestamp,
            },
          ];
        }
        break;
      }
      case "turn_aborted":
        status = "idle";
        task = "Turn aborted";
        activityItems = [
          {
            id: `codex:${timestamp}:turn-aborted`,
            kind: "system",
            source: "system",
            title: "Turn aborted",
            body: "Turn aborted",
            timestamp,
            tone: "idle",
          },
        ];
        break;
      case "context_compacted":
        status = "idle";
        task = "Context compacted";
        activityItems = [
          {
            id: `codex:${timestamp}:context-compacted`,
            kind: "system",
            source: "system",
            title: "Context compacted",
            body: "Context compacted",
            timestamp,
            tone: "idle",
          },
        ];
        break;
      case "item_completed": {
        const rawItem = payload.item;
        if (!rawItem || typeof rawItem !== "object") return null;
        const item = rawItem as Record<string, unknown>;
        const isUser = item.type === "UserMessage";
        const isFinalAnswer = item.type === "AgentMessage" && item.phase === "final_answer";
        if (!isUser && !isFinalAnswer) return null;
        const body = responseItemMessageText(item);
        if (!body?.trim()) return null;
        const source = isUser ? "user" : "assistant";
        status = isUser ? "running" : "completed";
        task = firstLine(body);
        activityItems = [{
          id: typeof item.id === "string" && item.id
            ? `codex:${source}-item:${item.id}`
            : `codex:${timestamp}:${source}-message`,
          kind: "message",
          source,
          title: isUser ? "User" : "Assistant",
          body,
          timestamp,
        }];
        break;
      }
      case "agent_message": {
        if (phase !== "final_answer") return null;
        status = "completed";
        task = firstLine(typeof payload.message === "string" ? payload.message : undefined);
        const fullAgentMessage = fullText(typeof payload.message === "string" ? payload.message : undefined);
        if (fullAgentMessage) {
          activityItems = [
            {
              id: `codex:${timestamp}:final-answer`,
              kind: "message",
              source: "assistant",
              title: "Assistant",
              body: fullAgentMessage,
              timestamp,
            },
          ];
        }
        break;
      }
      default:
        return null;
    }
  } else if (entryType === "response_item") {
    const itemType = typeof payload.type === "string" ? payload.type : "";
    switch (itemType) {
      case "message": {
        if (payload.role !== "assistant") return null;
        const messageText = responseItemMessageText(payload);
        if (!messageText) return null;
        status = "running";
        task = firstLine(messageText);
        activityItems = [
          {
            id: `codex:${timestamp}:response-message`,
            kind: "message",
            source: "assistant",
            title: "Assistant",
            body: messageText,
            timestamp,
          },
        ];
        break;
      }
      case "function_call": {
        const rawToolName =
          (typeof payload.name === "string" && payload.name.trim()) ||
          (typeof payload.tool_name === "string" && payload.tool_name.trim()) ||
          "Tool";
        const callId =
          (typeof payload.call_id === "string" && payload.call_id.trim()) ||
          (typeof payload.callId === "string" && payload.callId.trim()) ||
          undefined;
        const rawArgumentsText =
          stringifyValue(payload.arguments) ?? stringifyValue(payload.input) ?? rawToolName;
        const { toolName, body: argumentsText } = normalizeToolInvocationText(
          rawToolName,
          rawArgumentsText,
        );
        status = "running";
        task = toolName;
        activityItems = [
          {
            id: `codex:${timestamp}:function-call:${toolName}`,
            kind: "tool",
            source: "tool",
            title: toolName,
            body: argumentsText,
            timestamp,
            toolName,
            toolPhase: "call",
            ...(callId ? { meta: { callId } } : {}),
          },
        ];
        break;
      }
      case "function_call_output": {
        const outputText =
          stringifyValue(payload.output) ??
          stringifyValue(payload.content) ??
          stringifyValue(payload.text);
        if (!outputText) return null;
        const toolName =
          (typeof payload.name === "string" && payload.name.trim()) ||
          (typeof payload.tool_name === "string" && payload.tool_name.trim()) ||
          "Tool";
        const callId =
          (typeof payload.call_id === "string" && payload.call_id.trim()) ||
          (typeof payload.callId === "string" && payload.callId.trim()) ||
          undefined;
        status = "running";
        task = firstLine(outputText);
        activityItems = [
          {
            id: `codex:${timestamp}:function-output:${toolName}`,
            kind: "tool",
            source: "tool",
            title: toolName,
            body: outputText,
            timestamp,
            toolName,
            toolPhase: "result",
            ...(callId ? { meta: { callId } } : {}),
          },
        ];
        break;
      }
      default:
        return null;
    }
  } else {
    return null;
  }

  if (!status) return null;

  return {
    type: "status_change",
    sessionId,
    tool: "codex",
    status,
    ...(task ? { task } : {}),
    timestamp,
    meta: metaForEntry(entryType, payload, sourcePath),
    ...(activityItems ? { activityItems } : {}),
  };
}
