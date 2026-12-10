import { useEffect, useMemo, useState } from "react";
import { QUOTA_PROVIDER_NAMES, type QuotaMenuDisplay } from "../../shared/accountQuotaTypes";
import { defaultAppSettings, type AppSettings } from "../../shared/appSettings";
import {
  computeRunningHeartbeat,
  countSessionSubagents,
  POPOVER_RECENT_COMPLETED_WINDOW_MS,
  selectRecentCompletedSessions,
} from "../../shared/sessionObservation";
import { formatSessionDuration } from "../../shared/sessionTiming";
import type { UsageOverview } from "../../shared/usageTypes";
import { toolDisplay } from "../agentDisplay";
import { resolveAppTheme } from "../App";
import { createI18nValue, I18nProvider, resolveLocale } from "../i18n";
import type { MonitorSessionRow } from "../monitorSession";
import { quotaProviderIcons } from "../quotaProviderIcons";
import { hydrateRowsIfEmpty, reconcileRows } from "../sessionBootstrap";
import { buildSessionDashboard } from "../sessionDashboard";
import "./TrayPopover.css";

function systemPrefersLightTheme(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: light)").matches
  );
}

export function TrayPopover() {
  const [rows, setRows] = useState<MonitorSessionRow[]>([]);
  const [usageOverview, setUsageOverview] = useState<UsageOverview | null>(null);
  const [quotaDisplay, setQuotaDisplay] = useState<QuotaMenuDisplay | null>(null);
  const [appSettings, setAppSettings] = useState<AppSettings>(defaultAppSettings);
  const [systemPrefersLight, setSystemPrefersLight] = useState(systemPrefersLightTheme);
  const [busySessionId, setBusySessionId] = useState<string | null>(null);

  const resolvedLocale = resolveLocale(
    appSettings.locale,
    typeof navigator !== "undefined" ? navigator.language : undefined,
  );
  const i18n = createI18nValue(resolvedLocale);
  const zh = resolvedLocale.startsWith("zh");
  const resolvedTheme = resolveAppTheme(appSettings.display.theme, systemPrefersLight);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const update = () => setSystemPrefersLight(mq.matches);
    update();
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, []);

  useEffect(() => {
    let active = true;
    void window.codepal.getAppSettings().then((settings) => {
      if (active) setAppSettings(settings);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    const unsub = window.codepal.onSessions((sessions) => {
      setRows((current) => reconcileRows(current, sessions, resolvedLocale));
    });
    void window.codepal.getSessions().then((sessions) => {
      if (active) setRows((current) => hydrateRowsIfEmpty(current, sessions, resolvedLocale));
    }).catch(() => {});
    return () => { active = false; unsub(); };
  }, [resolvedLocale]);

  useEffect(() => {
    let active = true;
    const unsub = window.codepal.onUsageOverview((overview) => setUsageOverview(overview));
    void window.codepal.getUsageOverview().then((overview) => {
      if (active) setUsageOverview(overview);
    }).catch(() => {});
    return () => { active = false; unsub(); };
  }, []);

  useEffect(() => {
    const api = window.codepal;
    if (!api?.getQuotaMenuDisplay || !api.onQuotaMenuDisplay) return undefined;
    let active = true;
    const unsub = api.onQuotaMenuDisplay((display) => setQuotaDisplay(display));
    void api.getQuotaMenuDisplay().then((display) => {
      if (active) setQuotaDisplay(display);
    }).catch(() => {});
    return () => { active = false; unsub(); };
  }, []);

  const dashboard = useMemo(
    () => buildSessionDashboard(rows, Date.now(), usageOverview),
    [rows, usageOverview],
  );
  const contextBySession = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of usageOverview?.sessions ?? []) {
      const pct = entry.context?.percent;
      if (typeof pct === "number" && Number.isFinite(pct)) {
        map.set(entry.sessionId, Math.max(0, Math.min(100, Math.round(pct))));
      }
    }
    return map;
  }, [usageOverview]);

  async function jumpToAgent(sessionId: string) {
    setBusySessionId(sessionId);
    try {
      const result = await window.codepal.executeSessionAction(sessionId, "jump");
      if (result.ok) {
        return;
      }
    } catch {
      // ignore and fall through to opening workspace only if jump is unsupported
    } finally {
      setBusySessionId(null);
    }
    void window.codepal.openMainWorkspace?.({ view: "sessions", sessionId });
  }

  const now = Date.now();
  const attentionList = dashboard.attention.slice(0, 5);
  const attentionIds = new Set(attentionList.map((row) => row.id));
  const runningList = dashboard.running.filter((row) => !attentionIds.has(row.id)).slice(0, 5);
  const recentDoneList = selectRecentCompletedSessions(rows, now, {
    windowMs: POPOVER_RECENT_COMPLETED_WINDOW_MS,
    limit: 4,
    excludeIds: attentionIds,
  });

  return (
    <I18nProvider locale={resolvedLocale}>
      <div className="tray-popover" data-theme={resolvedTheme}>
        <header className="tray-popover__header">
          <div className="tray-popover__brand">
            <strong>CodePal</strong>
            <span className="tray-popover__counts">
              {dashboard.running.length > 0
                ? zh
                  ? `${dashboard.running.length} 运行中`
                  : `${dashboard.running.length} running`
                : zh
                  ? "空闲"
                  : "Idle"}
              {dashboard.attention.length > 0
                ? zh
                  ? ` · ${dashboard.attention.length} 待关注`
                  : ` · ${dashboard.attention.length} attention`
                : ""}
            </span>
          </div>
          <button
            type="button"
            className="tray-popover__open-btn"
            onClick={() => void window.codepal.openMainWorkspace?.({ view: "sessions" })}
          >
            {zh ? "打开工作台" : "Workspace"}
          </button>
        </header>

        <div className="tray-popover__body">
          {attentionList.length > 0 ? (
            <section className="tray-popover__section">
              <h3 className="tray-popover__section-title tray-popover__section-title--warn">
                {zh ? `待关注 (${dashboard.attention.length})` : `Needs attention (${dashboard.attention.length})`}
              </h3>
              <ul className="tray-popover__list">
                {attentionList.map((session) => {
                  const meta = toolDisplay(session.tool);
                  const item = dashboard.attentionById.get(session.id);
                  return (
                    <li key={session.id} className="tray-popover__row tray-popover__row--warn">
                      <button
                        type="button"
                        className="tray-popover__row-main"
                        disabled={busySessionId === session.id}
                        title={zh ? `跳转到 ${meta.label}` : `Open in ${meta.label}`}
                        onClick={() => void jumpToAgent(session.id)}
                      >
                        <span className="tray-popover__row-title">{session.titleLabel}</span>
                        <span className="tray-popover__row-meta">
                          {meta.label}
                          {session.projectName ? ` · ${session.projectName}` : ""}
                          {item?.nextAction ? ` · ${item.nextAction}` : ""}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="tray-popover__jump"
                        disabled={busySessionId === session.id}
                        onClick={() => void jumpToAgent(session.id)}
                      >
                        {zh ? "跳转" : "Jump"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          {runningList.length > 0 ? (
            <section className="tray-popover__section">
              <h3 className="tray-popover__section-title">
                {zh ? `运行中 (${runningList.length})` : `Running (${runningList.length})`}
              </h3>
              <ul className="tray-popover__list">
                {runningList.map((session) => {
                  const meta = toolDisplay(session.tool);
                  const ctx = contextBySession.get(session.id);
                  const subagents = countSessionSubagents(session.activityItems);
                  const heartbeat = computeRunningHeartbeat(session, now);
                  return (
                    <li key={session.id} className="tray-popover__row">
                      <button
                        type="button"
                        className="tray-popover__row-main"
                        disabled={busySessionId === session.id}
                        title={zh ? `跳转到 ${meta.label}` : `Open in ${meta.label}`}
                        onClick={() => void jumpToAgent(session.id)}
                      >
                        <span className="tray-popover__row-title">{session.titleLabel}</span>
                        <span className="tray-popover__row-meta">
                          {meta.label}
                          {session.projectName ? ` · ${session.projectName}` : ""}
                          {subagents > 0 ? ` · ${i18n.t("session.observe.subagents", { count: subagents })}` : ""}
                          {heartbeat?.isStalled
                            ? ` · ${i18n.t("session.observe.quietStall", { duration: formatSessionDuration(heartbeat.quietMs, resolvedLocale) })}`
                            : ""}
                          {ctx !== undefined ? ` · ${zh ? "上下文" : "Ctx"} ${ctx}%` : ""}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="tray-popover__jump"
                        disabled={busySessionId === session.id}
                        onClick={() => void jumpToAgent(session.id)}
                      >
                        {zh ? "跳转" : "Jump"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          {recentDoneList.length > 0 ? (
            <section className="tray-popover__section">
              <h3 className="tray-popover__section-title">
                {zh ? `最近完成 (${recentDoneList.length})` : `Just finished (${recentDoneList.length})`}
              </h3>
              <ul className="tray-popover__list">
                {recentDoneList.map((session) => {
                  const meta = toolDisplay(session.tool);
                  const subagents = countSessionSubagents(session.activityItems);
                  return (
                    <li key={session.id} className="tray-popover__row">
                      <button
                        type="button"
                        className="tray-popover__row-main"
                        disabled={busySessionId === session.id}
                        title={zh ? `跳转到 ${meta.label}` : `Open in ${meta.label}`}
                        onClick={() => void jumpToAgent(session.id)}
                      >
                        <span className="tray-popover__row-title">{session.titleLabel}</span>
                        <span className="tray-popover__row-meta">
                          {meta.label}
                          {session.projectName ? ` · ${session.projectName}` : ""}
                          {subagents > 0 ? ` · ${i18n.t("session.observe.subagents", { count: subagents })}` : ""}
                          {session.updatedLabel ? ` · ${session.updatedLabel}` : ""}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="tray-popover__jump"
                        disabled={busySessionId === session.id}
                        onClick={() => void jumpToAgent(session.id)}
                      >
                        {zh ? "跳转" : "Jump"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          {attentionList.length === 0 && runningList.length === 0 && recentDoneList.length === 0 ? (
            <div className="tray-popover__empty">
              <strong>{zh ? "当前没有活跃中的 Agent 会话" : "No active agent sessions right now"}</strong>
              <p>
                {zh
                  ? `共记录 ${rows.length} 个最近会话。启动 Claude / Codex / Cursor / Antigravity 后会自动出现。`
                  : `${rows.length} recent sessions tracked. Active agents will appear here automatically.`}
              </p>
            </div>
          ) : null}

          {quotaDisplay && quotaDisplay.groups.length > 0 ? (
            <section className="tray-popover__section">
              <div className="tray-popover__section-head">
                <h3 className="tray-popover__section-title">{zh ? "已固定订阅额度" : "Pinned quotas"}</h3>
                <button
                  type="button"
                  className="tray-popover__link"
                  onClick={() => void window.codepal.openMainWorkspace?.({ view: "quotas" })}
                >
                  {zh ? "详情 →" : "Details →"}
                </button>
              </div>
              <div className="tray-popover__quotas">
                {quotaDisplay.groups.map(({ provider }) => (
                  <button
                    key={provider}
                    type="button"
                    className="tray-popover__quota-card"
                    title={quotaDisplay.providerDetails[provider]}
                    onClick={() => void window.codepal.openMainWorkspace?.({ view: "quotas" })}
                  >
                    <img src={quotaProviderIcons[provider]} alt="" className="tray-popover__quota-icon" />
                    <span className="tray-popover__quota-name">{QUOTA_PROVIDER_NAMES[provider]}</span>
                    <span className="tray-popover__quota-vals">
                      {(quotaDisplay.providerWindows[provider] ?? []).map((win) => (
                        <strong key={win.id}>{win.value}</strong>
                      ))}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ) : null}
        </div>

        <footer className="tray-popover__footer">
          <button
            type="button"
            onClick={() => void window.codepal.openMainWorkspace?.({ view: "review" })}
          >
            {i18n.t("nav.workReview")}
          </button>
          <button
            type="button"
            onClick={() => void window.codepal.openMainWorkspace?.({ view: "analytics" })}
          >
            {i18n.t("nav.analytics")}
          </button>
          <button
            type="button"
            onClick={() => void window.codepal.openMainWorkspace?.({ openSettings: true })}
          >
            {i18n.t("app.settings")}
          </button>
        </footer>
      </div>
    </I18nProvider>
  );
}
