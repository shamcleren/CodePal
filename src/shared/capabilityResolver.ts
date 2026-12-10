import { SESSION_REPLY_CHANNEL_ENABLED, canUseSessionReply, type SessionRecord } from "./sessionTypes";
import type {
  ActionCapability,
  SessionCapabilityManifest,
} from "./capabilityTypes";

function supported(confidence: ActionCapability["confidence"] = "high"): ActionCapability {
  return { support: "supported", confidence };
}

function bestEffort(reason?: string): ActionCapability {
  return { support: "best_effort", confidence: "low", reason };
}

function unsupported(reason?: string): ActionCapability {
  return { support: "unsupported", confidence: "high", reason };
}

const REPLY_DISABLED_REASON =
  "Reply channel disabled until CodePal can avoid affecting the original agent flow";

const DESKTOP_AGENT_APP_NAMES: Record<string, string> = {
  antigravity: "Antigravity",
  cursor: "Cursor",
  codex: "Codex",
  codebuddy: "CodeBuddy",
  goland: "GoLand",
  pycharm: "PyCharm",
  jetbrains: "GoLand",
};

export function resolveDesktopAgentAppName(tool: string): string | undefined {
  return DESKTOP_AGENT_APP_NAMES[tool.trim().toLowerCase()];
}

function hasPreciseJumpTarget(session: SessionRecord): boolean {
  if (session.externalApproval?.jumpTarget) return true;
  const ctx = session.terminalContext;
  if (!ctx) return false;
  return Boolean(
    ctx.tmuxPane || ctx.weztermPane || ctx.kittyWindow || ctx.terminalSessionId || ctx.tty,
  );
}

function resolveJumpCapability(session: SessionRecord): ActionCapability {
  if (hasPreciseJumpTarget(session)) {
    return supported();
  }
  const appName = session.terminalContext?.app?.trim() || resolveDesktopAgentAppName(session.tool);
  if (appName) {
    return bestEffort(`Activates ${appName}`);
  }
  return unsupported("No terminal context available");
}

export function resolveSessionCapabilities(
  session: SessionRecord,
): SessionCapabilityManifest {
  const workspacePath = session.externalApproval?.jumpTarget?.workspacePath ?? session.projectPath;
  return {
    jump: resolveJumpCapability(session),

    sendMessage: SESSION_REPLY_CHANNEL_ENABLED && canUseSessionReply(session)
      ? supported()
      : unsupported(REPLY_DISABLED_REASON),

    openRepo: workspacePath
      ? supported()
      : bestEffort("Workspace path inferred from session metadata"),
  };
}
