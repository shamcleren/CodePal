import path from "node:path";
import type { SessionEvent } from "../../main/session/sessionStore";
import type { ActivityItem, SessionStatus } from "../../shared/sessionTypes";
import type { TokenUsageWrite, UsageSnapshot } from "../../shared/usageTypes";

export type OpenCodeSessionDoc = {
  id: string;
  projectID?: string;
  directory?: string;
  title?: string;
  parentID?: string;
  time?: {
    created?: number;
    updated?: number;
  };
};

export type OpenCodeMessageDoc = {
  id: string;
  sessionID?: string;
  role?: "user" | "assistant" | string;
  modelID?: string;
  providerID?: string;
  cost?: number;
  time?: {
    created?: number;
    completed?: number;
  };
  tokens?: {
    input?: number;
    output?: number;
    reasoning?: number;
    cache?: {
      read?: number;
      write?: number;
    };
  };
  summary?: {
    title?: string;
  };
  error?: {
    name?: string;
    message?: string;
    data?: { message?: string };
  };
};

export type OpenCodePartDoc = {
  id: string;
  messageID?: string;
  sessionID?: string;
  type?: string;
  text?: string;
  tool?: string;
  callID?: string;
  state?: {
    status?: string;
    title?: string;
    input?: unknown;
    output?: string;
    error?: string;
    time?: {
      start?: number;
      end?: number;
    };
  };
};

export type OpenCodeNormalizedResult = {
  event: SessionEvent;
  usageSnapshot?: UsageSnapshot;
  tokenWrites: TokenUsageWrite[];
};

function finiteNum(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function cleanText(value: unknown, maxLen = 280): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (!trimmed) return undefined;
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 1)}…` : trimmed;
}

export function normalizeOpenCodeSession(input: {
  session: OpenCodeSessionDoc;
  messages: OpenCodeMessageDoc[];
  partsByMessageId?: Map<string, OpenCodePartDoc[]>;
  nowMs?: number;
}): OpenCodeNormalizedResult | null {
  const { session } = input;
  const sessionId = typeof session.id === "string" ? session.id.trim() : "";
  if (!sessionId) return null;

  const nowMs = input.nowMs ?? Date.now();
  const sortedMessages = [...input.messages].sort(
    (a, b) => (a.time?.created ?? 0) - (b.time?.created ?? 0) || a.id.localeCompare(b.id),
  );
  const partsMap = input.partsByMessageId ?? new Map<string, OpenCodePartDoc[]>();

  const projectPath = typeof session.directory === "string" && session.directory.trim()
    ? session.directory.trim()
    : undefined;
  const projectName = projectPath ? path.basename(projectPath) : undefined;

  const activityItems: ActivityItem[] = [];
  const tokenWrites: TokenUsageWrite[] = [];
  let latestModel: string | undefined;
  let totalInput = 0;
  let totalOutput = 0;
  let totalCacheRead = 0;
  let totalCost = 0;
  let hasUsage = false;
  let hasRunningTool = false;
  let latestTask = cleanText(session.title, 140);

  for (const msg of sortedMessages) {
    const msgTime = msg.time?.completed ?? msg.time?.created ?? session.time?.updated ?? nowMs;
    const msgParts = partsMap.get(msg.id) ?? [];

    if (msg.modelID) {
      latestModel = msg.providerID ? `${msg.providerID}/${msg.modelID}` : msg.modelID;
    }

    const textParts = msgParts
      .filter((p) => p.type === "text" && typeof p.text === "string" && p.text.trim())
      .map((p) => p.text!.trim());
    const combinedText = cleanText(textParts.join(" "), 320);

    if (msg.role === "user") {
      const userText = combinedText ?? cleanText(msg.summary?.title, 200);
      if (userText) {
        if (!latestTask) latestTask = cleanText(userText, 140);
        activityItems.push({
          id: `opencode:msg:${msg.id}`,
          kind: "message",
          source: "user",
          title: userText.slice(0, 80),
          body: userText,
          timestamp: msg.time?.created ?? msgTime,
          tone: "running",
        });
      }
    } else if (msg.role === "assistant") {
      if (combinedText) {
        activityItems.push({
          id: `opencode:msg:${msg.id}`,
          kind: "message",
          source: "assistant",
          title: combinedText.slice(0, 80),
          body: combinedText,
          timestamp: msgTime,
          tone: msg.error ? "error" : "completed",
        });
      }
      if (msg.error) {
        const errText = cleanText(msg.error.data?.message ?? msg.error.message ?? msg.error.name, 200) ?? "OpenCode error";
        activityItems.push({
          id: `opencode:err:${msg.id}`,
          kind: "note",
          source: "system",
          title: errText,
          body: errText,
          timestamp: msgTime,
          tone: "error",
        });
      }

      if (msg.tokens) {
        const inputTok = finiteNum(msg.tokens.input) ?? 0;
        const outputTok = (finiteNum(msg.tokens.output) ?? 0) + (finiteNum(msg.tokens.reasoning) ?? 0);
        const cacheRead = finiteNum(msg.tokens.cache?.read) ?? 0;
        const cacheWrite = finiteNum(msg.tokens.cache?.write) ?? 0;
        const cost = finiteNum(msg.cost) ?? 0;
        if (inputTok > 0 || outputTok > 0 || cacheRead > 0 || cacheWrite > 0) {
          hasUsage = true;
          totalInput += inputTok;
          totalOutput += outputTok;
          totalCacheRead += cacheRead;
          totalCost += cost;
          tokenWrites.push({
            sessionId,
            agent: "opencode",
            model: msg.modelID,
            timestamp: msgTime,
            inputTokens: inputTok,
            outputTokens: outputTok,
            cacheReadTokens: cacheRead,
            cacheCreationTokens: cacheWrite,
            sourceKind: "opencode-json",
            sourceKey: `opencode:${sessionId}:${msg.id}`,
            ...(projectPath ? { projectPath, projectName } : {}),
          });
        }
      }
    }

    for (const part of msgParts) {
      if (part.type !== "tool" || !part.tool) continue;
      const toolName = part.tool.trim();
      const callStart = part.state?.time?.start ?? msg.time?.created ?? msgTime;
      const callEnd = part.state?.time?.end;
      const callStatus = part.state?.status;
      if (callStatus === "running" || callStatus === "pending") {
        hasRunningTool = true;
      }
      activityItems.push({
        id: `opencode:tool:call:${part.id}`,
        kind: "tool",
        source: "tool",
        toolName,
        toolPhase: "call",
        title: part.state?.title ? `${toolName}: ${part.state.title}` : toolName,
        body: part.state?.title ?? "",
        timestamp: callStart,
        tone: callStatus === "error" ? "error" : callStatus === "completed" ? "completed" : "running",
        meta: part.callID ? { callId: part.callID } : undefined,
      });
      if (callStatus === "completed" || callStatus === "error") {
        activityItems.push({
          id: `opencode:tool:res:${part.id}`,
          kind: "tool",
          source: "tool",
          toolName,
          toolPhase: "result",
          title: toolName,
          body: cleanText(part.state?.error ?? part.state?.output, 220) ?? "",
          timestamp: callEnd ?? callStart,
          tone: callStatus === "error" ? "error" : "completed",
          meta: {
            ...(part.callID ? { callId: part.callID } : {}),
            ...(callEnd !== undefined && callEnd >= callStart ? { durationMs: callEnd - callStart } : {}),
          },
        });
      }
    }
  }

  const lastMessage = sortedMessages[sortedMessages.length - 1];
  const updatedAt = Math.max(
    session.time?.updated ?? 0,
    lastMessage?.time?.completed ?? lastMessage?.time?.created ?? 0,
    session.time?.created ?? 0,
  ) || nowMs;

  let status: SessionStatus = "idle";
  if (lastMessage?.error) {
    status = "error";
  } else if (hasRunningTool) {
    status = "running";
  } else if (lastMessage?.role === "assistant" && !lastMessage.time?.completed && nowMs - updatedAt < 45_000) {
    status = "running";
  } else if (lastMessage?.role === "user" && nowMs - updatedAt < 60_000) {
    status = "running";
  } else if (lastMessage?.role === "assistant" && lastMessage.time?.completed) {
    status = "completed";
  }

  const event: SessionEvent = {
    type: "opencode_session_update",
    sessionId,
    tool: "opencode",
    status,
    task: latestTask ?? projectName ?? "OpenCode session",
    timestamp: updatedAt,
    meta: {
      ...(projectPath ? { cwd: projectPath, projectPath, projectName } : {}),
      ...(latestModel ? { model: latestModel } : {}),
      ...(session.parentID ? { parentSessionId: session.parentID } : {}),
    },
    ...(activityItems.length > 0 ? { activityItems: activityItems.slice(-80) } : {}),
  };

  const usageSnapshot: UsageSnapshot | undefined = hasUsage
    ? {
        agent: "opencode",
        sessionId,
        source: "session-derived",
        updatedAt,
        ...(latestModel ? { title: latestModel } : {}),
        tokens: {
          input: totalInput,
          output: totalOutput,
          cachedInput: totalCacheRead,
          total: totalInput + totalOutput + totalCacheRead,
        },
        ...(totalCost > 0 ? { cost: { reported: totalCost, currency: "USD" } } : {}),
        ...(latestModel ? { meta: { model: latestModel } } : {}),
      }
    : undefined;

  return { event, usageSnapshot, tokenWrites };
}
