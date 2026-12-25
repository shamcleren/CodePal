import type {
  IntegrationAgentDiagnostics,
  IntegrationAgentId,
  IntegrationDiagnostics,
  IntegrationAgentCheck,
} from "../../shared/integrationTypes";
import { useI18n } from "../i18n";

type IntegrationPanelProps = {
  diagnostics: IntegrationDiagnostics | null;
  loading: boolean;
  installingAgentId: IntegrationAgentId | null;
  feedbackMessage: string | null;
  errorMessage: string | null;
  onRefresh: () => void;
  onInstall: (agentId: IntegrationAgentId) => void;
  onRestore: (agentId: IntegrationAgentId) => void;
  showHeader?: boolean;
};

function listenerLabel(diagnostics: IntegrationDiagnostics | null, t: ReturnType<typeof useI18n>["t"]): string {
  if (!diagnostics) return t("integration.listener.loading");
  const { listener } = diagnostics;
  if (listener.mode === "tcp") {
    return t("integration.listener.tcp", { port: listener.port });
  }
  if (listener.mode === "socket") {
    return t("integration.listener.socket", { socketPath: listener.socketPath });
  }
  return listener.message ?? t("integration.listener.unavailable");
}

function lastEventLabel(
  agent: IntegrationAgentDiagnostics,
  i18n: ReturnType<typeof useI18n>,
): string {
  if (!agent.lastEventAt || !agent.lastEventStatus) {
    return i18n.t("integration.lastEvent.none");
  }
  return i18n.t("integration.lastEvent.value", { status: agent.lastEventStatus, time: i18n.formatDateTime(agent.lastEventAt, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }) });
}

function hookBadgeClass(agent: IntegrationAgentDiagnostics): string {
  switch (agent.health) {
    case "legacy_path":
      return "hook-badge hook-badge--legacy";
    case "active":
      return "hook-badge hook-badge--active";
    case "repair_needed":
      return "hook-badge hook-badge--repair";
    default:
      return "hook-badge hook-badge--inactive";
  }
}

function compactPathLabel(pathValue: string): string {
  const segments = pathValue.split("/");
  if (segments.length <= 3) {
    return pathValue;
  }
  return `…/${segments.slice(-2).join("/")}`;
}

function checkBadgeClass(check: IntegrationAgentCheck): string {
  return check.ok ? "hook-badge hook-badge--active" : "hook-badge hook-badge--repair";
}

function localizedExecutableLabel(
  runtime: IntegrationDiagnostics["runtime"],
  locale: string,
): string {
  if (locale.startsWith("zh")) {
    return runtime.executableLabel;
  }
  if (runtime.executableLabel === "CodePal 开发构建") {
    return "CodePal Dev Build";
  }
  const packagedPrefix = "CodePal 已打包构建 · ";
  if (runtime.executableLabel.startsWith(packagedPrefix)) {
    return `CodePal Packaged Build · ${runtime.executableLabel.slice(packagedPrefix.length)}`;
  }
  return runtime.executableLabel;
}

function shouldShowAction(agent: IntegrationAgentDiagnostics): boolean {
  return agent.supported && agent.health !== "active";
}

export function needsIntegrationRepair(agent: IntegrationAgentDiagnostics): boolean {
  return agent.supported && (agent.health === "legacy_path" || agent.health === "repair_needed");
}

function integrationCardClass(agent: IntegrationAgentDiagnostics): string {
  return [
    "integration-card",
    `integration-card--${agent.health}`,
    agent.checks?.length ? "integration-card--with-checks" : "",
    shouldShowAction(agent) ? "integration-card--actionable" : "",
  ].filter(Boolean).join(" ");
}

export function IntegrationPanel({
  diagnostics,
  loading,
  installingAgentId,
  feedbackMessage,
  errorMessage,
  onRefresh,
  onInstall,
  onRestore,
  showHeader = true,
}: IntegrationPanelProps) {
  const i18n = useI18n();
  const runtime = diagnostics?.runtime;
  const agents = diagnostics?.agents ?? [];
  const configuredAgents = agents.filter((agent) => agent.health !== "not_configured");
  const unconfiguredAgents = agents.filter((agent) => agent.health === "not_configured");
  const needsRepair = configuredAgents.filter(needsIntegrationRepair).length;
  const ready = configuredAgents.filter((agent) => agent.health === "active").length;
  const firstRun = diagnostics !== null && agents.length > 0 && !configuredAgents.length;
  const allHealthy = diagnostics !== null && diagnostics.listener.mode !== "unavailable"
    && ready > 0 && !needsRepair;

  return (
    <section className="integration-panel" aria-label={i18n.t("integration.section")}>
      <div className="integration-panel__header">
        <div>
          {showHeader ? (
            <>
              <div className="integration-panel__title">{i18n.t("integration.title")}</div>
              <div className="integration-panel__subtitle">
                {i18n.t("integration.subtitle")}
              </div>
            </>
          ) : null}
          <div className="integration-panel__summary">
            {firstRun ? i18n.t("integration.firstRun") : allHealthy ? i18n.t("integration.allHealthy") : i18n.t("integration.title")}
          </div>
        </div>
        <button
          type="button"
          className="integration-panel__refresh"
          onClick={onRefresh}
          disabled={loading}
        >
          {loading ? i18n.t("integration.refreshing") : i18n.t("integration.refresh")}
        </button>
      </div>

      {runtime && !allHealthy && !firstRun ? (
        <div className="integration-panel__runtime">
          <span title={runtime.executablePath}>{localizedExecutableLabel(runtime, i18n.locale)}</span>
          <span>{runtime.packaged ? i18n.t("integration.runtime.packaged") : i18n.t("integration.runtime.dev")}</span>
        </div>
      ) : null}

      {feedbackMessage ? <p className="integration-panel__feedback">{feedbackMessage}</p> : null}
      {errorMessage ? <p className="integration-panel__error">{errorMessage}</p> : null}

      <div className="integration-panel__status-grid">
        <div className="display-panel__card integration-panel__metric-card integration-panel__metric-card--listener">
          <div className="display-panel__title">{i18n.t("integration.listener.title")}</div>
          <div className="integration-panel__metric-value integration-panel__metric-value--text">
            {listenerLabel(diagnostics, i18n.t)}
          </div>
        </div>
        <div className="display-panel__card integration-panel__metric-card">
          <div className="display-panel__title">{i18n.t("integration.status.ready")}</div>
          <div className="integration-panel__metric-value">{diagnostics ? ready : "—"}</div>
        </div>
        <div className="display-panel__card integration-panel__metric-card">
          <div className="display-panel__title">{i18n.t("integration.status.attention")}</div>
          <div className="integration-panel__metric-value">{diagnostics ? needsRepair : "—"}</div>
        </div>
      </div>

      {allHealthy ? <div className="integration-panel__feedback">{i18n.t("integration.noActionNeeded")}</div> : null}

      {needsRepair > 0 ? (
        <div className="integration-panel__feedback integration-panel__notice">
          {i18n.t("integration.repairNotice")}
        </div>
      ) : null}

      <details className="integration-panel__details" open={needsRepair > 0 || (firstRun && !allHealthy)}>
        <summary>{i18n.t("integration.details")}</summary>
        {configuredAgents.length > 0 ? (
          <div className="integration-grid">
            {configuredAgents.map((agent) => {
              const isInstalling = installingAgentId === agent.id;
              return (
                <article key={agent.id} className={integrationCardClass(agent)} aria-label={agent.label}>
                  <div className="integration-card__header">
                    <div>
                      <div className="integration-card__name">{agent.label}</div>
                      <div className="integration-card__message">
                        {i18n.translateMessage(agent.statusMessage, agent.statusMessageKey, agent.statusMessageParams)}
                      </div>
                    </div>
                    <span className={hookBadgeClass(agent)}>{i18n.translateMessage(agent.healthLabel, agent.healthLabelKey)}</span>
                  </div>
                  <div className="integration-card__path" title={agent.configPath}>
                    {compactPathLabel(agent.configPath)}
                  </div>
                  {agent.checks?.length ? (
                    <div className="integration-card__checks">
                      {agent.checks.map((check) => (
                        <div key={check.id} className="integration-card__check">
                          <span className="integration-card__check-label">
                            {i18n.translateMessage(check.label, check.labelKey)}
                          </span>
                          <span className={checkBadgeClass(check)}>
                            {i18n.translateMessage(check.statusLabel, check.statusLabelKey)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {agent.lastEventAt || agent.lastEventStatus ? (
                    <div className="integration-card__meta">{lastEventLabel(agent, i18n)}</div>
                  ) : null}
                  {shouldShowAction(agent) ? (
                    <div className="integration-card__actions">
                      <button
                        type="button"
                        className="integration-card__action"
                        disabled={isInstalling}
                        onClick={() => onInstall(agent.id)}
                      >
                        {isInstalling
                          ? i18n.t("integration.action.applying")
                          : i18n.translateMessage(agent.actionLabel, agent.actionLabelKey)}
                      </button>
                      {agent.canRestore ? (
                        <button
                          type="button"
                          className="integration-card__action integration-card__action--secondary"
                          disabled={isInstalling}
                          onClick={() => onRestore(agent.id)}
                        >
                          {isInstalling ? i18n.t("integration.action.applying") : i18n.t("integration.action.restore")}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  {!shouldShowAction(agent) && agent.canRestore ? (
                    <button
                      type="button"
                      className="integration-card__action integration-card__action--secondary"
                      disabled={isInstalling}
                      onClick={() => onRestore(agent.id)}
                    >
                      {isInstalling ? i18n.t("integration.action.applying") : i18n.t("integration.action.restore")}
                    </button>
                  ) : null}
                </article>
              );
            })}
          </div>
        ) : null}
        {unconfiguredAgents.length > 0 ? (
          <details className="integration-panel__unconfigured">
            <summary>{i18n.t("integration.unconfigured", { count: String(unconfiguredAgents.length) })}</summary>
            <div className="integration-grid">
              {unconfiguredAgents.map((agent) => {
                const isInstalling = installingAgentId === agent.id;
                return (
                  <article key={agent.id} className={integrationCardClass(agent)} aria-label={agent.label}>
                    <div className="integration-card__header">
                      <div>
                        <div className="integration-card__name">{agent.label}</div>
                        <div className="integration-card__message">
                          {i18n.translateMessage(agent.statusMessage, agent.statusMessageKey, agent.statusMessageParams)}
                        </div>
                      </div>
                      <span className={hookBadgeClass(agent)}>{i18n.translateMessage(agent.healthLabel, agent.healthLabelKey)}</span>
                    </div>
                    <div className="integration-card__path" title={agent.configPath}>
                      {compactPathLabel(agent.configPath)}
                    </div>
                    {shouldShowAction(agent) ? (
                      <div className="integration-card__actions">
                        <button
                          type="button"
                          className="integration-card__action"
                          disabled={isInstalling}
                          onClick={() => onInstall(agent.id)}
                        >
                          {isInstalling
                            ? i18n.t("integration.action.applying")
                            : i18n.translateMessage(agent.actionLabel, agent.actionLabelKey)}
                        </button>
                        {agent.canRestore ? (
                          <button
                            type="button"
                            className="integration-card__action integration-card__action--secondary"
                            disabled={isInstalling}
                            onClick={() => onRestore(agent.id)}
                          >
                            {isInstalling ? i18n.t("integration.action.applying") : i18n.t("integration.action.restore")}
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          </details>
        ) : null}
      </details>
    </section>
  );
}
