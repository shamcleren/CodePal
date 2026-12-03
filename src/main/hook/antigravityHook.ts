import path from "node:path";
import type { StatusChangeUpstreamEvent } from "../../adapters/shared/eventEnvelope";

export const ANTIGRAVITY_HOOK_EVENTS = ["PreInvocation", "Stop"] as const;

export function buildAntigravityEvent(
  input: unknown,
  timestamp = Date.now(),
): StatusChangeUpstreamEvent | null {
  if (!input || typeof input !== "object") return null;
  const payload = input as Record<string, unknown>;
  const conversationId = typeof payload.conversationId === "string" ? payload.conversationId.trim() : "";
  if (!conversationId) return null;

  const hook = payload.hookEventName;
  if (hook !== "PreInvocation" && hook !== "Stop") return null;
  if (hook === "Stop" && payload.fullyIdle !== true) return null;

  const workspacePaths = Array.isArray(payload.workspacePaths)
    ? payload.workspacePaths.filter((value): value is string => typeof value === "string" && path.isAbsolute(value))
    : [];
  const workspacePath = new Set(workspacePaths).size === 1 ? workspacePaths[0] : undefined;
  const cwd = workspacePaths.length > 1 && typeof payload.cwd === "string" && path.isAbsolute(payload.cwd)
    ? payload.cwd
    : undefined;
  const model = typeof payload.modelName === "string" ? payload.modelName.trim() : undefined;
  const reason = payload.terminationReason;
  const status = hook === "PreInvocation"
    ? "running"
    : reason === "USER_CANCELED"
      ? "idle"
      : reason === "ERROR" || (typeof reason === "string" && reason.startsWith("MAX_"))
        ? "error"
        : "completed";

  return {
    type: "status_change",
    sessionId: `antigravity:${conversationId}`,
    tool: "antigravity",
    status,
    timestamp,
    meta: {
      hook_event_name: hook,
      ...(workspacePath ? { workspacePath } : {}),
      ...(cwd ? { cwd } : {}),
      ...(model ? { model } : {}),
    },
  };
}
