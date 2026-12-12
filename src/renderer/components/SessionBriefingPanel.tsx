import { useMemo } from "react";
import { buildSessionBriefing } from "../../shared/sessionBriefing";
import type { SessionAttentionReason } from "../../shared/sessionAttention";
import type { ActivityItem } from "../../shared/sessionTypes";
import { formatSessionDuration } from "../../shared/sessionTiming";
import { describeAttention } from "../attentionLabels";
import { useI18n } from "../i18n";
import type { MonitorSessionRow } from "../monitorSession";

export function SessionBriefingPanel({
  session, items, reasons, loading, logCount, showRawLog, onToggle,
}: {
  session: MonitorSessionRow;
  items: ActivityItem[];
  reasons?: SessionAttentionReason[];
  loading: boolean;
  logCount: number;
  showRawLog: boolean;
  onToggle: () => void;
}) {
  const i18n = useI18n();
  const { status, titleLabel, task } = session;
  const briefing = useMemo(() => buildSessionBriefing(
    { status, title: titleLabel, task }, items,
  ), [status, titleLabel, task, items]);
  const primary = reasons?.[0];
  const signal = primary && describeAttention(primary, session, i18n, Date.now());
  const outcome = showRawLog ? undefined : briefing.latestOutcome;
  const objective = showRawLog ? undefined : briefing.objective;
  const tone = signal && briefing.latestOutcomeTone === "normal" ? "waiting" : briefing.latestOutcomeTone;

  return (
    <div className="session-briefing">
      {(signal || outcome) && (
        <div className={`session-briefing__block session-briefing__block--${tone}`}>
          <div className="session-briefing__label">{signal?.reason ?? i18n.t("session.briefing.latestOutcome")}</div>
          {outcome && <p className="session-briefing__text">{outcome}</p>}
          {signal && <p className="session-briefing__action">{signal.action}</p>}
        </div>
      )}
      {objective && objective !== titleLabel && objective !== outcome && (
        <div className="session-briefing__objective">
          <span className="session-briefing__label">{i18n.t("session.briefing.objective")}</span>
          <p className="session-briefing__text">{objective}</p>
        </div>
      )}
      {briefing.subagentTimeline.length > 0 ? (
        <section className="subagent-timeline" aria-label={i18n.t("session.briefing.multiAgentTitle", { count: briefing.subagentTimeline.length })}>
          <div className="subagent-timeline__header">
            <span className="session-briefing__label">
              {i18n.t("session.briefing.multiAgentTitle", { count: briefing.subagentTimeline.length })}
            </span>
          </div>
          <ol className="subagent-timeline__list">
            {briefing.subagentTimeline.map((entry) => (
              <li key={entry.id} className={`subagent-timeline__item subagent-timeline__item--${entry.status}`}>
                <span className="subagent-timeline__dot" aria-hidden="true" />
                <div className="subagent-timeline__card">
                  <div className="subagent-timeline__meta">
                    <span className="subagent-timeline__role">{entry.agentLabel}</span>
                    {entry.model ? <span className="subagent-timeline__chip">{entry.model}</span> : null}
                    <span className={`subagent-timeline__status subagent-timeline__status--${entry.status}`}>
                      {i18n.t(`session.state.${entry.status}`)}
                    </span>
                    {typeof entry.durationMs === "number" && entry.durationMs >= 1000 ? (
                      <span className="subagent-timeline__stat">
                        {formatSessionDuration(entry.durationMs, i18n.locale)}
                      </span>
                    ) : null}
                    {typeof entry.toolCallCount === "number" && entry.toolCallCount > 0 ? (
                      <span className="subagent-timeline__stat">
                        {i18n.t("session.briefing.subagentTools", { count: entry.toolCallCount })}
                      </span>
                    ) : null}
                  </div>
                  {entry.question ? (
                    <div className="subagent-timeline__pair">
                      <span className="subagent-timeline__tag subagent-timeline__tag--q">{i18n.t("session.briefing.question")}</span>
                      <p className="subagent-timeline__body">{entry.question}</p>
                    </div>
                  ) : null}
                  <div className="subagent-timeline__pair">
                    <span className="subagent-timeline__tag subagent-timeline__tag--a">{i18n.t("session.briefing.result")}</span>
                    <p className="subagent-timeline__body">
                      {entry.result ?? i18n.t("session.briefing.pendingResult")}
                    </p>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {briefing.toolSummary.callCount > 0 ? (
        <div className="session-briefing__tools">
          <span>
            {i18n.t("session.briefing.toolsSummary", {
              calls: briefing.toolSummary.callCount,
              unique: briefing.toolSummary.uniqueTools,
            })}
          </span>
          {briefing.toolSummary.errorCount > 0 ? (
            <span className="session-briefing__tools-err">
              {i18n.t("session.briefing.toolsErrors", { errors: briefing.toolSummary.errorCount })}
            </span>
          ) : null}
          {briefing.toolSummary.recentTools.length > 0 ? (
            <span className="session-briefing__tools-names">
              {briefing.toolSummary.recentTools.join(" · ")}
            </span>
          ) : null}
        </div>
      ) : null}

      {!showRawLog && !signal && !objective && !outcome && !briefing.subagentTimeline.length && !loading && (
        <p className="session-briefing__empty">{i18n.t("session.briefing.empty")}</p>
      )}
      {logCount > 0 && (
        <div className="session-briefing__raw-toggle-row">
          <button type="button" className="session-briefing__raw-toggle" aria-expanded={showRawLog} onClick={onToggle}>
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <path d={showRawLog ? "M2 8l4-4 4 4" : "M4 2l4 4-4 4"} />
            </svg>
            {showRawLog ? i18n.t("session.briefing.hideRawLog") : i18n.t("session.briefing.showRawLog", { count: logCount })}
          </button>
        </div>
      )}
    </div>
  );
}
