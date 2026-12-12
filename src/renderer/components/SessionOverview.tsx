import type { ReactNode } from "react";
import { useI18n } from "../i18n";
import type { SessionDashboard, SessionFilter } from "../sessionDashboard";

const icons: Record<SessionFilter, ReactNode> = {
  all: <><rect x="3" y="4" width="14" height="11" rx="2" /><path d="M7 19h12a2 2 0 0 0 2-2V9" /></>,
  running: <path d="M2 12h5l3-7 4 14 3-7h5" />,
  attention: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5v5m0 3h.01" /></>,
};

export function SessionOverview({ dashboard, filter, onFilter }: {
  dashboard: SessionDashboard;
  filter: SessionFilter;
  onFilter: (filter: SessionFilter) => void;
}) {
  const { t } = useI18n();
  const { counts, projectCount, runningAgentCount } = dashboard;
  const reasons = (["failed", "waiting", "needs_follow_up", "diagnostic"] as const)
    .filter((state) => counts[state] > 0)
    .map((state) => t(`dashboard.count.${state}`, { count: counts[state] }));
  const details = {
    all: projectCount ? t(projectCount === 1 ? "dashboard.oneProject" : "dashboard.projects", { count: projectCount })
      : t("sessionList.scope.grouped"),
    running: runningAgentCount ? t(runningAgentCount === 1 ? "dashboard.oneAgent" : "dashboard.agents", { count: runningAgentCount })
      : t("dashboard.noActiveAgents"),
    attention: reasons.join(" · ") || t("dashboard.queueClear"),
  };

  return (
    <div className="session-overview" role="group" aria-label={t("dashboard.filters")}>
      {(["all", "running", "attention"] as const).map((key) => (
        <button type="button" key={key} className={`session-overview__metric session-overview__metric--${key}`}
          data-empty={dashboard[key].length === 0} aria-pressed={key === filter} onClick={() => onFilter(key)}>
          <span className="session-overview__icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icons[key]}</svg>
          </span>
          <span className="session-overview__label">{t(`dashboard.filter.${key}`)}</span>
          <strong className="session-overview__value">{dashboard[key].length}</strong>
          <span className="session-overview__detail" title={details[key]}>{details[key]}</span>
        </button>
      ))}
    </div>
  );
}
