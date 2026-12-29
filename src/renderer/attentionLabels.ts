import type { SessionAttentionReason } from "../shared/sessionAttention";
import type { SessionRecord } from "../shared/sessionTypes";
import { formatSessionDuration } from "../shared/sessionTiming";
import type { createI18nValue } from "./i18n";
import { formatUsageCost, formatUsageTokens } from "./usageFormat";

export function describeAttention(
  reason: SessionAttentionReason,
  session: SessionRecord,
  { t, locale }: ReturnType<typeof createI18nValue>,
  now: number,
): { reason: string; action: string } {
  switch (reason.kind) {
    case "waiting": {
      const request = session.pendingActions?.[0];
      const approval = session.externalApproval || request?.type === "approval";
      const message = t(approval ? "dashboard.reason.approval" : request ? "dashboard.reason.pending" : "dashboard.reason.waiting");
      const title = (session.externalApproval?.title ?? request?.title)?.trim();
      return {
        reason: title ? `${message} · ${title}` : message,
        action: t(approval ? "tray.attention.action.approval" : "tray.attention.action.waiting"),
      };
    }
    case "failed":
      return { reason: t("dashboard.reason.failed"), action: t("tray.attention.action.failed") };
    case "needs_follow_up": {
      const duration = formatSessionDuration(Math.max(0, now - session.updatedAt), locale);
      return { reason: t("dashboard.reason.quiet", { duration }), action: t("tray.attention.action.quiet") };
    }
    case "workspace_collision":
      return {
        reason: t("tray.attention.reason.collision", { count: reason.peerCount ?? 2 }),
        action: t("tray.attention.action.collision"),
      };
    case "tool_thrash":
      return {
        reason: t("tray.attention.reason.tool", { tool: reason.toolName ?? t("stream.tools"), count: reason.errorCount ?? 3 }),
        action: t("tray.attention.action.tool"),
      };
    case "context_cliff":
      return {
        reason: t("tray.attention.reason.context", { percent: reason.percent }),
        action: t("tray.attention.action.context"),
      };
    case "cost_spike":
      return {
        reason: t("diag.costSpike", { cost: formatUsageCost(reason.costUsd ?? 0, { currency: "USD", locale }) }),
        action: t("tray.attention.action.cost"),
      };
    case "session_bloat":
      return {
        reason: t("tray.attention.reason.sessionBloat", {
          tokens: formatUsageTokens(reason.cachedInputTokens ?? 0, locale),
        }),
        action: t("tray.attention.action.sessionBloat"),
      };
  }
}
