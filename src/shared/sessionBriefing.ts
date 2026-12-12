import type { ActivityItem, SessionRecord } from "./sessionTypes";

export type SubagentInteraction = {
  id: string;
  agentLabel: string;
  model?: string;
  status: "running" | "completed" | "error";
  question?: string;
  result?: string;
  startedAt?: number;
  completedAt?: number;
  durationMs?: number;
  toolCallCount?: number;
};

export type SessionToolSummary = {
  callCount: number;
  resultCount: number;
  errorCount: number;
  uniqueTools: number;
  recentTools: string[];
};

export type SessionBriefing = {
  objective?: string;
  latestOutcome?: string;
  latestOutcomeTone: "normal" | "error" | "waiting";
  subagentTimeline: SubagentInteraction[];
  toolSummary: SessionToolSummary;
  userTurnCount: number;
  assistantTurnCount: number;
};

type StructuredSubagentMeta = {
  id?: unknown;
  role?: unknown;
  agentName?: unknown;
  model?: unknown;
  prompt?: unknown;
  result?: unknown;
  startedAt?: unknown;
  completedAt?: unknown;
  status?: unknown;
  toolCalls?: unknown;
};

const LOW_SIGNAL_TEXT = new Set([
  "working",
  "completed",
  "running",
  "waiting",
  "idle",
  "done",
  "ok",
  "claude session started",
  "claude request finished",
  "claude session ended",
  "codebuddy request started",
  "codebuddy request finished",
  "context compacted",
  "turn aborted",
]);

function cleanText(value: unknown, max = 360): string | undefined {
  if (typeof value !== "string") return undefined;
  const compact = value.replace(/\s+/g, " ").trim();
  if (!compact) return undefined;
  return compact.length > max ? `${compact.slice(0, max - 1)}…` : compact;
}

function isNoisyBriefingText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower || LOW_SIGNAL_TEXT.has(lower)) return true;
  if (
    /^showing lines \d+-\d+ of \d+/i.test(text) ||
    /^partial read \(lines \d+-\d+ of \d+\)/i.test(text) ||
    /^command exited with code \d+/i.test(text) ||
    /^created at:\s+\d{4}-\d{2}-\d{2}/i.test(text) ||
    /^chunk id:\s*\S+/i.test(text) ||
    /^auto-inferred:\s*/i.test(text)
  ) {
    return true;
  }
  return false;
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function extractConversationId(text: string): string | undefined {
  const parsed = parseJsonObject(text);
  if (parsed) {
    const candidate = parsed.conversationId ?? parsed.conversation_id ?? parsed.id;
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  const match = /conversation[_\s-]?id["':\s=]+([0-9a-f]{8}-[0-9a-f-]{27}|[A-Za-z0-9_-]{8,})/i.exec(text);
  return match?.[1]?.trim();
}

function isSubagentInvocationTool(toolName: string | undefined): boolean {
  if (!toolName) return false;
  const lower = toolName.trim().toLowerCase();
  return lower === "invoke_subagent" || lower === "agent" || lower === "task" || lower === "dispatch_agent";
}

function computeDurationMs(startedAt?: number, completedAt?: number): number | undefined {
  if (typeof startedAt !== "number" || typeof completedAt !== "number") return undefined;
  if (!Number.isFinite(startedAt) || !Number.isFinite(completedAt) || completedAt < startedAt) return undefined;
  return completedAt - startedAt;
}

const FOLDED_BADGE_PATTERN = /^\[(Team:[^\]]+|Subagent(?::[^\]]+)?)\]\s*/;

/** History pages arrive newest first. Live events can overlap the last persisted page. */
export function mergeBriefingItems(...sources: readonly ActivityItem[][]): ActivityItem[] {
  const events = new Map<string, ActivityItem>();
  for (const items of sources) {
    for (const item of items) events.set(item.id, item);
  }
  return [...events.values()].sort((a, b) => a.timestamp - b.timestamp);
}

export function buildSessionBriefing(
  session: Pick<SessionRecord, "status" | "title" | "task">,
  items: ActivityItem[],
): SessionBriefing {
  const toolCounts = new Map<string, number>();
  const toolResultByCallId = new Map<string, ActivityItem>();
  let callCount = 0;
  let resultCount = 0;
  let errorCount = 0;
  let userTurnCount = 0;
  let assistantTurnCount = 0;

  for (const item of items) {
    if (item.kind === "tool") {
      const name = (item.toolName ?? item.title ?? "").trim();
      if (item.toolPhase === "call") {
        callCount += 1;
        if (name) toolCounts.set(name, (toolCounts.get(name) ?? 0) + 1);
      } else if (item.toolPhase === "result") {
        resultCount += 1;
        if (item.tone === "error") errorCount += 1;
        const callId = typeof item.meta?.callId === "string" ? item.meta.callId : undefined;
        if (callId) toolResultByCallId.set(callId, item);
      }
    } else if (item.kind === "message") {
      if (item.source === "user" && !FOLDED_BADGE_PATTERN.test(item.title)) {
        userTurnCount += 1;
      } else if (item.source === "assistant" && !FOLDED_BADGE_PATTERN.test(item.title)) {
        assistantTurnCount += 1;
      }
    }
  }

  const interactionsById = new Map<string, SubagentInteraction>();

  // 1. Structured subagent delegation items (e.g. folded Antigravity subagents)
  for (const item of items) {
    const rawSub = item.meta?.subagent;
    if (!rawSub || typeof rawSub !== "object" || Array.isArray(rawSub)) continue;
    const sub = rawSub as StructuredSubagentMeta;
    const id = typeof sub.id === "string" && sub.id.trim() ? sub.id.trim() : item.id;
    const agentLabel =
      cleanText(sub.role, 48) ??
      cleanText(sub.agentName, 48) ??
      item.title.replace(FOLDED_BADGE_PATTERN, "$1").replace(/^Subagent:/, "") ??
      "subagent";
    const startedAt = typeof sub.startedAt === "number" ? sub.startedAt : undefined;
    const completedAt = typeof sub.completedAt === "number" ? sub.completedAt : item.timestamp;
    const status =
      sub.status === "error" || item.tone === "error"
        ? "error"
        : sub.status === "running"
          ? "running"
          : "completed";
    const prompt = cleanText(sub.prompt, 240);
    const result = cleanText(sub.result, 320) ?? (!prompt ? cleanText(item.body, 320) : undefined);

    const existing = interactionsById.get(id);
    interactionsById.set(id, {
      id,
      agentLabel: existing?.agentLabel && existing.agentLabel !== "subagent" ? existing.agentLabel : agentLabel,
      model: cleanText(sub.model, 64) ?? existing?.model,
      status,
      question: prompt ?? existing?.question,
      result: result ?? existing?.result,
      startedAt: startedAt ?? existing?.startedAt,
      completedAt: completedAt ?? existing?.completedAt,
      durationMs: computeDurationMs(startedAt ?? existing?.startedAt, completedAt ?? existing?.completedAt),
      toolCallCount: typeof sub.toolCalls === "number" ? sub.toolCalls : existing?.toolCallCount,
    });
  }

  // 2. Parent-side subagent tool invocations (`invoke_subagent`, Claude `Agent`/`Task`)
  for (const item of items) {
    if (item.kind !== "tool" || item.toolPhase !== "call" || !isSubagentInvocationTool(item.toolName ?? item.title)) {
      continue;
    }
    const args = parseJsonObject(item.body);
    const callId = typeof item.meta?.callId === "string" ? item.meta.callId : undefined;
    const pairedResult = callId ? toolResultByCallId.get(callId) : undefined;
    const returnedConversationId = pairedResult ? extractConversationId(pairedResult.body) : undefined;
    const id = returnedConversationId ?? callId ?? item.id;

    const role =
      cleanText(args?.Role, 48) ??
      cleanText(args?.role, 48) ??
      cleanText(args?.subagent_type, 48) ??
      cleanText(args?.TypeName, 48) ??
      cleanText(args?.description, 48) ??
      "subagent";
    const prompt =
      cleanText(args?.Prompt, 240) ??
      cleanText(args?.prompt, 240) ??
      cleanText(args?.description, 240) ??
      (!args ? cleanText(item.body, 240) : undefined);

    let directResult: string | undefined;
    if (pairedResult && !returnedConversationId) {
      const cleaned = cleanText(pairedResult.body, 320);
      if (cleaned && !isNoisyBriefingText(cleaned)) {
        directResult = cleaned;
      }
    }

    const existing = interactionsById.get(id);
    const startedAt = existing?.startedAt ? Math.min(existing.startedAt, item.timestamp) : item.timestamp;
    const completedAt = existing?.completedAt ?? pairedResult?.timestamp;
    const status: SubagentInteraction["status"] =
      existing?.status === "error" || pairedResult?.tone === "error"
        ? "error"
        : existing?.status === "completed" || (pairedResult && !returnedConversationId)
          ? "completed"
          : existing?.status ?? "running";

    interactionsById.set(id, {
      id,
      agentLabel: role !== "subagent" ? role : (existing?.agentLabel ?? role),
      model: existing?.model ?? cleanText(args?.Model ?? args?.model, 64),
      status,
      question: prompt ?? existing?.question,
      result: existing?.result ?? directResult,
      startedAt,
      completedAt,
      durationMs: computeDurationMs(startedAt, completedAt),
      toolCallCount: existing?.toolCallCount,
    });
  }

  // 3. Folded text-badged teammates/subagents (Claude Agent Teams `[Team:...]` / Codex `[Subagent:...]`)
  const badgeGroups = new Map<string, ActivityItem[]>();
  for (const item of items) {
    if (item.meta?.subagent) continue;
    const match = FOLDED_BADGE_PATTERN.exec(item.title);
    if (!match) continue;
    const label = match[1].replace(/^Subagent:/, "").replace(/^Team:/, "Team · ");
    const group = badgeGroups.get(label) ?? [];
    group.push(item);
    badgeGroups.set(label, group);
  }
  for (const [label, groupItems] of badgeGroups.entries()) {
    const sorted = [...groupItems].sort((a, b) => a.timestamp - b.timestamp);
    const firstUser = sorted.find((entry) => entry.kind === "message" && entry.source === "user" && !isNoisyBriefingText(entry.body));
    const lastAssistant = [...sorted]
      .reverse()
      .find((entry) => entry.kind === "message" && entry.source === "assistant" && !isNoisyBriefingText(entry.body));
    const lastError = [...sorted].reverse().find((entry) => entry.tone === "error" && !isNoisyBriefingText(entry.body));
    const toolCallsInGroup = sorted.filter((entry) => entry.kind === "tool" && entry.toolPhase === "call").length;
    const startedAt = sorted[0]?.timestamp;
    const completedAt = sorted[sorted.length - 1]?.timestamp;
    const id = `badge:${label}`;
    interactionsById.set(id, {
      id,
      agentLabel: label,
      status: lastError && !lastAssistant ? "error" : "completed",
      question: cleanText(firstUser?.body, 240),
      result: cleanText(lastAssistant?.body ?? lastError?.body, 320),
      startedAt,
      completedAt,
      durationMs: computeDurationMs(startedAt, completedAt),
      ...(toolCallsInGroup > 0 ? { toolCallCount: toolCallsInGroup } : {}),
    });
  }

  const subagentTimeline = Array.from(interactionsById.values()).sort(
    (a, b) => (a.startedAt ?? a.completedAt ?? 0) - (b.startedAt ?? b.completedAt ?? 0),
  );

  // Objective: first real user prompt in the parent session
  const firstUserItem = items.find(
    (item) =>
      item.kind === "message" &&
      item.source === "user" &&
      !item.meta?.subagent &&
      !FOLDED_BADGE_PATTERN.test(item.title) &&
      !isNoisyBriefingText(item.body),
  );
  const objective = cleanText(firstUserItem?.body, 280);

  // Latest outcome: prefer latest meaningful parent assistant reply, or error note if session errored
  let latestOutcome: string | undefined;
  let latestOutcomeTone: SessionBriefing["latestOutcomeTone"] =
    session.status === "waiting" ? "waiting" : session.status === "error" ? "error" : "normal";

  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.meta?.subagent || FOLDED_BADGE_PATTERN.test(item.title)) continue;
    if (session.status === "error" && item.tone === "error" && !isNoisyBriefingText(item.body)) {
      latestOutcome = cleanText(item.body, 360);
      latestOutcomeTone = "error";
      break;
    }
    if (item.kind === "message" && item.source === "assistant" && !isNoisyBriefingText(item.body)) {
      latestOutcome = cleanText(item.body, 360);
      break;
    }
  }

  if (!latestOutcome && session.task && !isNoisyBriefingText(session.task)) {
    const fallback = cleanText(session.task, 320);
    if (fallback && fallback !== objective && fallback !== cleanText(session.title, 320)) {
      latestOutcome = fallback;
    }
  }

  const recentTools = Array.from(toolCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([name]) => name);

  return {
    ...(objective ? { objective } : {}),
    ...(latestOutcome ? { latestOutcome } : {}),
    latestOutcomeTone,
    subagentTimeline,
    toolSummary: {
      callCount,
      resultCount,
      errorCount,
      uniqueTools: toolCounts.size,
      recentTools,
    },
    userTurnCount,
    assistantTurnCount,
  };
}
