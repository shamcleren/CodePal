import { useCallback, useEffect, useState } from "react";
import type { SessionCapabilityManifest } from "../../shared/capabilityTypes";
import { useI18n } from "../i18n";

type SessionActionBarProps = {
  sessionId: string;
  toolLabel?: string;
  capabilities: SessionCapabilityManifest | null;
};

type ActionFeedback = {
  action: string;
  status: "loading" | "success" | "error";
  message?: string;
};

export function SessionActionBar({
  sessionId,
  toolLabel,
  capabilities,
}: SessionActionBarProps) {
  const i18n = useI18n();
  const [feedback, setFeedback] = useState<ActionFeedback | null>(null);
  const [fallback, setFallback] = useState<SessionCapabilityManifest | null>(null);
  const caps = capabilities ?? fallback;

  useEffect(() => {
    if (capabilities) return;
    let active = true;
    void window.codepal.getSessionCapabilities(sessionId).then((manifest) => {
      if (active) setFallback(manifest);
    }).catch(() => { /* Leave actions unavailable if the tool went away. */ });
    return () => { active = false; };
  }, [sessionId, capabilities]);

  const executeAction = useCallback(
    async (action: string) => {
      setFeedback({ action, status: "loading" });
      try {
        const result = await window.codepal.executeSessionAction(
          sessionId,
          action as import("../../shared/capabilityTypes").SessionActionType,
        );
        if (result.ok) {
          setFeedback({ action, status: "success" });
        } else {
          setFeedback({ action, status: "error", message: result.error });
        }
      } catch (err) {
        setFeedback({
          action,
          status: "error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
      setTimeout(() => setFeedback(null), 2000);
    },
    [sessionId],
  );

  if (!caps) return null;

  const canJump = caps.jump.support === "supported" || caps.jump.support === "best_effort";
  const canOpenRepo = caps.openRepo.support === "supported";

  if (!canJump && !canOpenRepo) return null;

  return (
    <div className="session-action-bar">
      {canOpenRepo ? (
        <button
          type="button"
          className="session-action-bar__btn"
          title={i18n.t("actionBar.openRepo")}
          onClick={() => void executeAction("openRepo")}
          disabled={feedback?.action === "openRepo" && feedback.status === "loading"}
        >
          <span className="session-action-bar__icon" aria-hidden="true">
            <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.4">
              <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.4 1.5h5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" />
            </svg>
          </span>
          <span className="session-action-bar__label">{i18n.t("actionBar.openRepo")}</span>
        </button>
      ) : null}

      {canJump ? (
        <button
          type="button"
          className="session-action-bar__btn"
          title={toolLabel
            ? i18n.t(caps.jump.support === "best_effort" ? "session.observe.tryJump" : "session.observe.quickJump", { tool: toolLabel })
            : i18n.t("actionBar.jump")}
          onClick={() => void executeAction("jump")}
          disabled={feedback?.action === "jump" && feedback.status === "loading"}
        >
          <span className="session-action-bar__icon" aria-hidden="true">↗</span>
          <span className="session-action-bar__label">
            {caps.jump.support === "best_effort"
              ? i18n.t("actionBar.openTool", { tool: toolLabel ?? i18n.t("actionBar.originalTool") })
              : toolLabel ? `${i18n.t("actionBar.jump")} ${toolLabel}` : i18n.t("actionBar.jump")}
          </span>
        </button>
      ) : null}

      {feedback?.status === "error" ? (
        <span className="session-action-bar__feedback session-action-bar__feedback--error">
          {feedback.message ?? i18n.t("actionBar.error")}
        </span>
      ) : null}
      {feedback?.status === "success" ? (
        <span className="session-action-bar__feedback session-action-bar__feedback--success">
          ✓
        </span>
      ) : null}
    </div>
  );
}
