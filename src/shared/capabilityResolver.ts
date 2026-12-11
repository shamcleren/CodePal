import { SESSION_REPLY_CHANNEL_ENABLED, canUseSessionReply, type SessionRecord } from "./sessionTypes";
import { isUnknownProjectPath } from "./projectAttribution";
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

const LIVE_CLI_AGENTS = new Set([
  "claude",
  "codex",
  "opencode",
  "gemini",
  "qoder",
  "qwen",
  "factory",
  "codebuddy",
]);

const CODEX_THREAD_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeCodexThreadId(rawId: string | undefined): string | undefined {
  if (typeof rawId !== "string") return undefined;
  const trimmed = rawId.trim().replace(/^codex:/i, "");
  return CODEX_THREAD_UUID_RE.test(trimmed) ? trimmed : undefined;
}

export function extractCodexThreadId(
  session: Pick<SessionRecord, "id" | "tool">,
): string | undefined {
  if (session.tool.trim().toLowerCase() !== "codex") return undefined;
  return normalizeCodexThreadId(session.id);
}

function resolveJetBrainsAppNameFromEditorName(editorName: unknown): string | undefined {
  if (typeof editorName !== "string") return undefined;
  const normalized = editorName.trim().toLowerCase();
  if (!normalized) return undefined;
  if (normalized.includes("goland")) return "GoLand";
  if (normalized.includes("pycharm")) return "PyCharm";
  if (normalized.includes("intellij") || normalized.includes("idea")) return "IntelliJ IDEA";
  if (normalized.includes("webstorm")) return "WebStorm";
  if (normalized.includes("clion")) return "CLion";
  if (normalized.includes("rider")) return "Rider";
  if (normalized.includes("phpstorm")) return "PhpStorm";
  if (normalized.includes("rubymine")) return "RubyMine";
  if (normalized.includes("androidstudio") || normalized.includes("android studio")) return "Android Studio";
  if (normalized.includes("fleet")) return "Fleet";
  if (normalized.includes("datagrip")) return "DataGrip";
  return undefined;
}

export function resolveDesktopAgentAppName(
  tool: string,
  meta?: Record<string, unknown>,
): string | undefined {
  const normalized = tool.trim().toLowerCase();
  if (normalized === "jetbrains" || normalized === "goland" || normalized === "pycharm") {
    const fromMeta =
      resolveJetBrainsAppNameFromEditorName(meta?.editorName) ??
      resolveJetBrainsAppNameFromEditorName(meta?.editor_name);
    if (fromMeta) return fromMeta;
  }
  return DESKTOP_AGENT_APP_NAMES[normalized];
}

export function resolveSessionWorkspacePath(
  session: Pick<SessionRecord, "projectPath" | "externalApproval">,
): string | undefined {
  const candidate = (
    session.externalApproval?.jumpTarget?.workspacePath ?? session.projectPath
  )?.trim();
  if (!candidate || isUnknownProjectPath(candidate)) {
    return undefined;
  }
  return candidate;
}

export function isLiveCliJumpableSession(
  session: Pick<SessionRecord, "tool" | "status" | "projectPath" | "externalApproval">,
): boolean {
  const tool = session.tool.trim().toLowerCase();
  if (!LIVE_CLI_AGENTS.has(tool)) return false;
  if (session.status !== "running" && session.status !== "waiting" && session.status !== "idle") {
    return false;
  }
  return Boolean(resolveSessionWorkspacePath(session));
}

function hasPreciseJumpTarget(session: SessionRecord): boolean {
  if (session.externalApproval?.jumpTarget) return true;
  if (extractCodexThreadId(session)) return true;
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
  const appName =
    session.terminalContext?.app?.trim() ||
    resolveDesktopAgentAppName(session.tool, session.meta);
  if (appName) {
    if (appName === "Antigravity") {
      return bestEffort(
        "Activates Antigravity window (desktop app does not expose per-conversation deep links yet)",
      );
    }
    return bestEffort(`Activates ${appName}`);
  }
  if (isLiveCliJumpableSession(session)) {
    return bestEffort(`Locates active ${session.tool} terminal`);
  }
  return unsupported("No terminal context available");
}

export function resolveSessionCapabilities(
  session: SessionRecord,
): SessionCapabilityManifest {
  const workspacePath = resolveSessionWorkspacePath(session);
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
