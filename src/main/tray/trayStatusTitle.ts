import type { SessionRecord } from "../../shared/sessionTypes";
import { detectWorkspaceCollisions, diagnoseSession } from "../../shared/sessionDiagnostics";
import { deriveWorkItems, isAttentionItem } from "../../shared/workItems";

export type TraySessionSummary = {
  running: number;
  attention: number;
};

export function summarizeTraySessions(
  sessions: readonly SessionRecord[],
  now = Date.now(),
): TraySessionSummary {
  const work = deriveWorkItems([...sessions], now);
  const attentionIds = new Set(work.items.filter(isAttentionItem).map((item) => item.sessionId));
  const collisions = detectWorkspaceCollisions(sessions);

  for (const session of sessions) {
    if (attentionIds.has(session.id)) continue;
    const diags = diagnoseSession(session, undefined, { collision: collisions.get(session.id) });
    if (diags.some((diag) => diag.kind === "tool_thrash" || diag.kind === "workspace_collision")) {
      attentionIds.add(session.id);
    }
  }

  const running = sessions.filter((session) => session.status === "running").length;
  return { running, attention: attentionIds.size };
}

/**
 * Formats a compact monospaced macOS menu bar title placed beside the tray icon/quota pins.
 */
export function formatTraySessionTitle(summary: TraySessionSummary): string {
  const parts: string[] = [];
  if (summary.attention > 0) parts.push(`!${summary.attention}`);
  if (summary.running > 0) parts.push(`●${summary.running}`);
  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
}

export function formatTraySessionTooltipLine(
  summary: TraySessionSummary,
  locale: "zh-CN" | "en",
): string | null {
  if (summary.running === 0 && summary.attention === 0) return null;
  if (locale === "zh-CN") {
    const parts: string[] = [];
    if (summary.running > 0) parts.push(`${summary.running} 个运行中`);
    if (summary.attention > 0) parts.push(`${summary.attention} 个待关注`);
    return `会话：${parts.join(" · ")}`;
  }
  const parts: string[] = [];
  if (summary.running > 0) parts.push(`${summary.running} running`);
  if (summary.attention > 0) parts.push(`${summary.attention} need attention`);
  return `Sessions: ${parts.join(" · ")}`;
}
