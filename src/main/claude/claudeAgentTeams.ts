import fs from "node:fs";
import path from "node:path";
import type { SessionEvent } from "../session/sessionStore";

export type ClaudeTeamMemberInfo = {
  teamName: string;
  memberName: string;
  agentId: string;
  agentType?: string;
};

export type ClaudeSubagentContext = {
  isSubagent: boolean;
  foldIntoSessionId?: string;
  subagentId?: string;
  teamName?: string;
  memberName?: string;
};

type TeamConfigDoc = {
  name?: string;
  members?: Array<{
    name?: string;
    agentId?: string;
    agentType?: string;
  }>;
};

const SUBAGENT_PATH_PATTERN = /(?:^|[/\\])([^/\\]+)[/\\]subagents[/\\]agent-([^/\\]+)\.jsonl$/;

export function loadClaudeTeamRegistry(teamsRoot: string): Map<string, ClaudeTeamMemberInfo> {
  const byAgentId = new Map<string, ClaudeTeamMemberInfo>();
  if (!teamsRoot || !fs.existsSync(teamsRoot)) return byAgentId;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(teamsRoot, { withFileTypes: true });
  } catch {
    return byAgentId;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const configPath = path.join(teamsRoot, entry.name, "config.json");
    if (!fs.existsSync(configPath)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, "utf8")) as TeamConfigDoc;
      const teamName = (parsed.name ?? entry.name).trim();
      if (!teamName || !Array.isArray(parsed.members)) continue;
      for (const member of parsed.members) {
        const agentId = typeof member.agentId === "string" ? member.agentId.trim() : "";
        if (!agentId) continue;
        byAgentId.set(agentId, {
          teamName,
          memberName: (member.name ?? agentId).trim(),
          agentId,
          agentType: typeof member.agentType === "string" ? member.agentType.trim() : undefined,
        });
      }
    } catch {
      continue;
    }
  }

  return byAgentId;
}

export function resolveClaudeSubagentContext(
  entry: Record<string, unknown> | null,
  filePath: string,
  teamRegistry: Map<string, ClaudeTeamMemberInfo>,
): ClaudeSubagentContext {
  const pathMatch = SUBAGENT_PATH_PATTERN.exec(filePath);
  const pathParentSessionId = pathMatch?.[1]?.trim();
  const pathSubagentId = pathMatch?.[2]?.trim();

  const entryAgentId =
    typeof entry?.agentId === "string" && entry.agentId.trim()
      ? entry.agentId.trim()
      : pathSubagentId;
  const entryParentSessionId =
    typeof entry?.parentSessionId === "string" && entry.parentSessionId.trim()
      ? entry.parentSessionId.trim()
      : pathParentSessionId;
  const entryTeamName =
    typeof entry?.teamName === "string" && entry.teamName.trim()
      ? entry.teamName.trim()
      : undefined;
  const isSidechain = entry?.isSidechain === true;

  const teamInfo = entryAgentId ? teamRegistry.get(entryAgentId) : undefined;
  const teamName = entryTeamName ?? teamInfo?.teamName;
  const memberName = teamInfo?.memberName ?? entryAgentId;

  const isSubagent = Boolean(pathMatch || isSidechain || entryParentSessionId || teamName);
  if (!isSubagent) {
    return { isSubagent: false };
  }

  const entrySessionId =
    typeof entry?.sessionId === "string" && entry.sessionId.trim()
      ? entry.sessionId.trim()
      : undefined;

  const foldIntoSessionId =
    entryParentSessionId && entryParentSessionId !== entrySessionId
      ? entryParentSessionId
      : pathParentSessionId;

  return {
    isSubagent: true,
    ...(foldIntoSessionId ? { foldIntoSessionId } : {}),
    ...(entryAgentId ? { subagentId: entryAgentId } : {}),
    ...(teamName ? { teamName } : {}),
    ...(memberName ? { memberName } : {}),
  };
}

export function applyClaudeSubagentFolding(
  event: SessionEvent,
  context: ClaudeSubagentContext,
  knownSubagentsByParent?: Map<string, Set<string>>,
): SessionEvent {
  if (!context.isSubagent) return event;

  const badge = context.teamName
    ? context.memberName
      ? `[Team:${context.teamName}/${context.memberName}]`
      : `[Team:${context.teamName}]`
    : context.memberName
      ? `[Subagent:${context.memberName}]`
      : "[Subagent]";

  const targetSessionId = context.foldIntoSessionId ?? event.sessionId;
  let subagentCount: number | undefined;
  if (context.foldIntoSessionId && knownSubagentsByParent) {
    let set = knownSubagentsByParent.get(targetSessionId);
    if (!set) {
      set = new Set<string>();
      knownSubagentsByParent.set(targetSessionId, set);
    }
    set.add(context.memberName ?? context.subagentId ?? event.sessionId);
    subagentCount = set.size;
  }

  const nextMeta: Record<string, unknown> = {
    ...(event.meta ?? {}),
    ...(context.teamName ? { teamName: context.teamName } : {}),
    ...(context.memberName ? { teammateName: context.memberName } : {}),
    ...(subagentCount !== undefined ? { subagentCount } : {}),
  };

  const prefixedItems = event.activityItems?.map((item) => ({
    ...item,
    id: context.foldIntoSessionId ? `${item.id}:sub:${context.subagentId ?? event.sessionId}` : item.id,
    title: item.title.startsWith(badge) ? item.title : `${badge} ${item.title}`,
  }));

  return {
    ...event,
    sessionId: targetSessionId,
    // Folded subagent completion should not override a parent's top-level task summary if parent exists
    task:
      context.foldIntoSessionId && event.task
        ? event.task.startsWith(badge)
          ? event.task
          : `${badge} ${event.task}`
        : event.task,
    meta: nextMeta,
    ...(prefixedItems !== undefined ? { activityItems: prefixedItems } : {}),
  };
}
