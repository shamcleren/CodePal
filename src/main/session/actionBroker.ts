import type { JumpTargetAgent, SessionJumpTarget, SessionRecord } from "../../shared/sessionTypes";
import type { SessionActionType } from "../../shared/capabilityTypes";
import {
  extractCodexThreadId,
  isLiveCliJumpableSession,
  resolveDesktopAgentAppName,
  resolveSessionWorkspacePath,
} from "../../shared/capabilityResolver";
import { appNameForOpen } from "../hook/terminalMeta";
import type { SessionJumpService } from "../jump/sessionJumpService";
import type { TerminalTextSender } from "../terminal/terminalTextSender";

export type ActionResult = {
  ok: boolean;
  action: SessionActionType;
  sessionId: string;
  error?: string;
};

export type ActionBrokerSessionStore = {
  getSession(sessionId: string): SessionRecord | null;
};

export type ActionBrokerDeps = {
  sessionStore: ActionBrokerSessionStore;
  jumpService: SessionJumpService;
  terminalTextSender: TerminalTextSender;
  openPath: (path: string) => Promise<string>;
};

export function createActionBroker(deps: ActionBrokerDeps) {
  async function executeAction(
    sessionId: string,
    action: SessionActionType,
    payload?: { text?: string },
  ): Promise<ActionResult> {
    const session = deps.sessionStore.getSession(sessionId);
    if (!session) {
      return { ok: false, action, sessionId, error: "Session not found" };
    }

    switch (action) {
      case "jump":
        return handleJump(session);
      case "sendMessage":
        return handleSendMessage(session, payload?.text);
      case "openRepo":
        return handleOpenRepo(session);
      default:
        return { ok: false, action, sessionId, error: `Unknown action: ${action}` };
    }
  }

  async function handleJump(session: SessionRecord): Promise<ActionResult> {
    const rawTarget =
      session.externalApproval?.jumpTarget ??
      buildJumpTargetFromTerminalContext(session) ??
      buildDesktopAgentJumpTarget(session) ??
      buildLiveCliJumpTarget(session);
    if (!rawTarget) {
      return { ok: false, action: "jump", sessionId: session.id, error: "No jump target available" };
    }
    const codexThreadId = extractCodexThreadId(session);
    const workspacePath = resolveSessionWorkspacePath(session);
    const normalizedAppName =
      appNameForOpen(rawTarget.appName) ??
      resolveDesktopAgentAppName(session.tool, session.meta);
    const target: SessionJumpTarget = {
      ...rawTarget,
      ...(normalizedAppName ? { appName: normalizedAppName } : {}),
      ...(workspacePath && !rawTarget.workspacePath ? { workspacePath } : {}),
      sessionId: rawTarget.sessionId ?? session.id,
      ...(codexThreadId && !rawTarget.conversationId
        ? { conversationId: codexThreadId }
        : {}),
    };
    const result = await deps.jumpService.jumpTo(target);
    return result.ok
      ? { ok: true, action: "jump", sessionId: session.id }
      : { ok: false, action: "jump", sessionId: session.id, error: result.error };
  }

  async function handleSendMessage(
    session: SessionRecord,
    text?: string,
  ): Promise<ActionResult> {
    if (!text?.trim()) {
      return { ok: false, action: "sendMessage", sessionId: session.id, error: "No message text" };
    }
    const result = await deps.terminalTextSender.send(session, text);
    return result.ok
      ? { ok: true, action: "sendMessage", sessionId: session.id }
      : { ok: false, action: "sendMessage", sessionId: session.id, error: result.error };
  }

  async function handleOpenRepo(session: SessionRecord): Promise<ActionResult> {
    const targetPath = resolveSessionWorkspacePath(session);
    if (!targetPath) {
      return { ok: false, action: "openRepo", sessionId: session.id, error: "No repository path available" };
    }
    try {
      const openError = await deps.openPath(targetPath);
      if (typeof openError === "string" && openError.trim()) {
        return {
          ok: false,
          action: "openRepo",
          sessionId: session.id,
          error: openError.trim(),
        };
      }
      return { ok: true, action: "openRepo", sessionId: session.id };
    } catch (err) {
      return {
        ok: false,
        action: "openRepo",
        sessionId: session.id,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return { executeAction };
}

function buildJumpTargetFromTerminalContext(
  session: SessionRecord,
): SessionJumpTarget | null {
  const ctx = session.terminalContext;
  if (!ctx) return null;
  const appName =
    appNameForOpen(ctx.app) ?? resolveDesktopAgentAppName(session.tool, session.meta);
  const workspacePath = resolveSessionWorkspacePath(session);
  return {
    agent: session.tool as JumpTargetAgent,
    ...(appName ? { appName } : {}),
    ...(workspacePath ? { workspacePath } : {}),
    tty: ctx.tty,
    terminalSessionId: ctx.terminalSessionId,
    tmuxPane: ctx.tmuxPane,
    tmuxSocket: ctx.tmuxSocket,
    weztermPane: ctx.weztermPane,
    kittyWindow: ctx.kittyWindow,
    ...(ctx.windowTitle ? { windowHint: ctx.windowTitle } : {}),
    fallbackBehavior: "activate_app",
  };
}

function buildDesktopAgentJumpTarget(
  session: SessionRecord,
): SessionJumpTarget | null {
  const appName = resolveDesktopAgentAppName(session.tool, session.meta);
  if (!appName) return null;
  const workspacePath = resolveSessionWorkspacePath(session);
  return {
    agent: session.tool as JumpTargetAgent,
    appName,
    ...(workspacePath ? { workspacePath } : {}),
    fallbackBehavior: "activate_app",
  };
}

function buildLiveCliJumpTarget(
  session: SessionRecord,
): SessionJumpTarget | null {
  if (!isLiveCliJumpableSession(session)) return null;
  const workspacePath = resolveSessionWorkspacePath(session);
  if (!workspacePath) return null;
  return {
    agent: session.tool as JumpTargetAgent,
    workspacePath,
    sessionId: session.id,
    fallbackBehavior: "activate_app",
  };
}
