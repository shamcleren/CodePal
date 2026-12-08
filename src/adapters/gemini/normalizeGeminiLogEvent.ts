import path from "node:path";
import type { SessionEvent } from "../../main/session/sessionStore";
import type { ActivityItem, SessionStatus } from "../../shared/sessionTypes";
import type { TokenUsageWrite, UsageSnapshot } from "../../shared/usageTypes";

export type GeminiToolCall = {
  id?: string;
  name?: string;
  displayName?: string;
  status?: string;
  args?: Record<string, unknown>;
  resultDisplay?: string;
  timestamp?: string;
};

export type GeminiChatMessage = {
  id?: string;
  timestamp?: string;
  type?: "user" | "gemini" | "info" | "error" | string;
  content?: string | Array<{ text?: string }>;
  model?: string;
  tokens?: {
    input?: number;
    output?: number;
    cached?: number;
    thoughts?: number;
    tool?: number;
    total?: number;
  };
  toolCalls?: GeminiToolCall[];
};

export type GeminiSessionDoc = {
  sessionId?: string;
  projectHash?: string;
  cwd?: string;
  projectPath?: string;
  startTime?: string;
  lastUpdated?: string;
  messages?: GeminiChatMessage[];
};

export type GeminiNormalizedResult = {
  event: SessionEvent;
  usageSnapshot?: UsageSnapshot;
  tokenWrites: TokenUsageWrite[];
};

function finiteNum(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function parseTs(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function extractContentText(content: GeminiChatMessage["content"], maxLen = 280): string | undefined {
  let raw = "";
  if (typeof content === "string") {
    raw = content;
  } else if (Array.isArray(content)) {
    raw = content
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .filter(Boolean)
      .join(" ");
  }
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

export function normalizeGeminiSessionDoc(input: {
  doc: GeminiSessionDoc;
  filePath: string;
  projectPath?: string;
  nowMs?: number;
}): GeminiNormalizedResult | null {
  const { doc, filePath } = input;
  const nowMs = input.nowMs ?? Date.now();
  const sessionId =
    (typeof doc.sessionId === "string" && doc.sessionId.trim()) ||
    path.basename(filePath, ".json");
  if (!sessionId) return null;

  const messages = Array.isArray(doc.messages) ? doc.messages : [];
  const projectPath =
    input.projectPath ??
    (typeof doc.projectPath === "string" && doc.projectPath.trim() ? doc.projectPath.trim() : undefined) ??
    (typeof doc.cwd === "string" && doc.cwd.trim() ? doc.cwd.trim() : undefined);
  const projectName = projectPath ? path.basename(projectPath) : undefined;

  const activityItems: ActivityItem[] = [];
  const tokenWrites: TokenUsageWrite[] = [];

  let latestModel: string | undefined;
  let latestTask: string | undefined;
  let totalInput = 0;
  let totalOutput = 0;
  let totalCached = 0;
  let hasUsage = false;
  let hasRunningTool = false;
  let lastMsgTime = parseTs(doc.lastUpdated ?? doc.startTime, nowMs);

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    const msgId = (typeof msg.id === "string" && msg.id.trim()) || `m${i}`;
    const msgTs = parseTs(msg.timestamp, lastMsgTime);
    if (msgTs > lastMsgTime) lastMsgTime = msgTs;
    if (typeof msg.model === "string" && msg.model.trim()) {
      latestModel = msg.model.trim();
    }

    const text = extractContentText(msg.content);
    if (msg.type === "user" && text) {
      if (!latestTask) latestTask = text.slice(0, 140);
      activityItems.push({
        id: `gemini:msg:${msgId}`,
        kind: "message",
        source: "user",
        title: text.slice(0, 80),
        body: text,
        timestamp: msgTs,
        tone: "running",
      });
    } else if (msg.type === "gemini") {
      if (text) {
        activityItems.push({
          id: `gemini:msg:${msgId}`,
          kind: "message",
          source: "assistant",
          title: text.slice(0, 80),
          body: text,
          timestamp: msgTs,
          tone: "completed",
        });
      }

      if (msg.tokens) {
        const inputTok = finiteNum(msg.tokens.input) ?? 0;
        const outputTok =
          (finiteNum(msg.tokens.output) ?? 0) + (finiteNum(msg.tokens.thoughts) ?? 0);
        const cachedTok = finiteNum(msg.tokens.cached) ?? 0;
        if (inputTok > 0 || outputTok > 0 || cachedTok > 0) {
          hasUsage = true;
          totalInput += inputTok;
          totalOutput += outputTok;
          totalCached += cachedTok;
          tokenWrites.push({
            sessionId,
            agent: "gemini",
            model: msg.model ?? latestModel,
            timestamp: msgTs,
            inputTokens: inputTok,
            outputTokens: outputTok,
            cacheReadTokens: cachedTok,
            cacheCreationTokens: 0,
            sourceKind: "gemini-session",
            sourceKey: `gemini:${sessionId}:${msgId}`,
            ...(projectPath ? { projectPath, projectName } : {}),
          });
        }
      }

      if (Array.isArray(msg.toolCalls)) {
        for (let t = 0; t < msg.toolCalls.length; t++) {
          const tc = msg.toolCalls[t];
          const toolName = (tc.name ?? tc.displayName ?? "tool").trim();
          const callId = tc.id ?? `${msgId}-tc-${t}`;
          const tcTs = parseTs(tc.timestamp, msgTs);
          const tcStatus = (tc.status ?? "").toLowerCase();
          if (tcStatus === "executing" || tcStatus === "scheduled" || tcStatus === "validating" || tcStatus === "running") {
            hasRunningTool = true;
          }
          const isError = tcStatus === "error" || tcStatus === "cancelled";
          const isDone = tcStatus === "success" || tcStatus === "completed" || isError;

          activityItems.push({
            id: `gemini:tool:call:${callId}`,
            kind: "tool",
            source: "tool",
            toolName,
            toolPhase: "call",
            title: toolName,
            body: "",
            timestamp: tcTs,
            tone: isError ? "error" : isDone ? "completed" : "running",
            meta: { callId },
          });
          if (isDone) {
            activityItems.push({
              id: `gemini:tool:res:${callId}`,
              kind: "tool",
              source: "tool",
              toolName,
              toolPhase: "result",
              title: toolName,
              body: typeof tc.resultDisplay === "string" ? tc.resultDisplay.slice(0, 220) : "",
              timestamp: tcTs,
              tone: isError ? "error" : "completed",
              meta: { callId },
            });
          }
        }
      }
    } else if (msg.type === "error" && text) {
      activityItems.push({
        id: `gemini:err:${msgId}`,
        kind: "note",
        source: "system",
        title: text.slice(0, 120),
        body: text,
        timestamp: msgTs,
        tone: "error",
      });
    }
  }

  const lastMessage = messages[messages.length - 1];
  let status: SessionStatus = "idle";
  if (lastMessage?.type === "error") {
    status = "error";
  } else if (hasRunningTool) {
    status = "running";
  } else if (lastMessage?.type === "user" && nowMs - lastMsgTime < 60_000) {
    status = "running";
  } else if (lastMessage?.type === "gemini") {
    status = "completed";
  }

  const event: SessionEvent = {
    type: "gemini_session_update",
    sessionId,
    tool: "gemini",
    status,
    task: latestTask ?? projectName ?? "Gemini CLI session",
    timestamp: lastMsgTime,
    meta: {
      ...(projectPath ? { cwd: projectPath, projectPath, projectName } : {}),
      ...(latestModel ? { model: latestModel } : {}),
    },
    ...(activityItems.length > 0 ? { activityItems: activityItems.slice(-80) } : {}),
  };

  const usageSnapshot: UsageSnapshot | undefined = hasUsage
    ? {
        agent: "gemini",
        sessionId,
        source: "session-derived",
        updatedAt: lastMsgTime,
        ...(latestModel ? { title: latestModel } : {}),
        tokens: {
          input: totalInput,
          output: totalOutput,
          cachedInput: totalCached,
          total: totalInput + totalOutput + totalCached,
        },
        ...(latestModel ? { meta: { model: latestModel } } : {}),
      }
    : undefined;

  return { event, usageSnapshot, tokenWrites };
}
