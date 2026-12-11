import { useEffect, useMemo, useState } from "react";
import { QUOTA_PROVIDER_NAMES, type QuotaMenuDisplay } from "../../shared/accountQuotaTypes";
import { defaultAppSettings, type AppSettings } from "../../shared/appSettings";
import {
  computeRunningHeartbeat,
  countSessionSubagents,
} from "../../shared/sessionObservation";
import { formatSessionDuration } from "../../shared/sessionTiming";
import type { SessionRecord } from "../../shared/sessionTypes";
import type { TrayAttentionReason, TraySessionSnapshot } from "../../shared/traySessions";
import type { AppUpdateState } from "../../shared/updateTypes";
import { toolDisplay } from "../agentDisplay";
import { resolveAppTheme } from "../App";
import { createI18nValue, I18nProvider, resolveLocale } from "../i18n";
import { quotaProviderIcons } from "../quotaProviderIcons";
import { sessionRecordToRow } from "../sessionRows";
import { formatUsageCost } from "../usageFormat";
import { MainUpdateButton } from "./MainUpdateButton";
import "./TrayPopover.css";

function systemPrefersLightTheme(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: light)").matches
  );
}

function describeAttention(
  reason: TrayAttentionReason,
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
  }
}

export function TrayPopover() {
  const [snapshot, setSnapshot] = useState<TraySessionSnapshot | null>(null);
  const [quotaDisplay, setQuotaDisplay] = useState<QuotaMenuDisplay | null>(null);
  const [appSettings, setAppSettings] = useState<AppSettings>(defaultAppSettings);
  const [systemPrefersLight, setSystemPrefersLight] = useState(systemPrefersLightTheme);
  const [busySessionId, setBusySessionId] = useState<string | null>(null);
  const [updateState, setUpdateState] = useState<AppUpdateState | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);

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
    let receivedUpdate = false;
    const unsub = window.codepal.onTraySessions((nextSnapshot) => {
      receivedUpdate = true;
      setSnapshot(nextSnapshot);
    });
    void window.codepal.getTraySessions().then((initialSnapshot) => {
      if (active && !receivedUpdate) setSnapshot(initialSnapshot);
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

  useEffect(() => {
    let active = true;
    let receivedUpdate = false;
    const unsub = window.codepal.onUpdateState((state) => {
      receivedUpdate = true;
      setUpdateState(state);
    });
    void window.codepal.getUpdateState().then((state) => {
      if (active && !receivedUpdate) setUpdateState(state);
    }).catch(() => {});
    return () => { active = false; unsub(); };
  }, []);

  const { attentionList, runningList, recentDoneList } = useMemo(() => ({
    attentionList: (snapshot?.attention ?? []).map(({ session, reasons }) => ({
      session: sessionRecordToRow(session, resolvedLocale), reasons,
    })),
    runningList: (snapshot?.running ?? []).map(({ session, contextPercent }) => ({
      session: sessionRecordToRow(session, resolvedLocale), contextPercent,
    })),
    recentDoneList: (snapshot?.recentDone ?? []).map((session) => sessionRecordToRow(session, resolvedLocale)),
  }), [snapshot, resolvedLocale]);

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

  async function runUpdateAction(action: () => Promise<AppUpdateState>) {
    setUpdateBusy(true);
    try {
      await action();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      setUpdateState((current) => current && { ...current, phase: "error", errorMessage });
    } finally {
      setUpdateBusy(false);
    }
  }

  const now = Date.now();
  const runningCount = snapshot?.runningCount ?? 0;
  const attentionCount = attentionList.length;
  const sessionCount = snapshot?.sessionCount ?? 0;
  const attentionTitleCounts = new Map<string, number>();
  for (const { session } of attentionList) {
    attentionTitleCounts.set(session.titleLabel, (attentionTitleCounts.get(session.titleLabel) ?? 0) + 1);
  }

  return (
    <I18nProvider locale={resolvedLocale}>
      <div className="tray-popover" data-theme={resolvedTheme}>
        <header className="tray-popover__header">
          <div className="tray-popover__brand">
            <strong>CodePal</strong>
            <span className="tray-popover__counts">
              {runningCount > 0
                ? zh
                  ? `${runningCount} 运行中`
                  : `${runningCount} running`
                : zh
                  ? "空闲"
                  : "Idle"}
              {attentionCount > 0
                ? zh
                  ? ` · ${attentionCount} 待关注`
                  : ` · ${attentionCount} need attention`
                : ""}
            </span>
          </div>
          <div className="tray-popover__header-actions">
            <MainUpdateButton
              state={updateState}
              busy={updateBusy}
              onDownload={() => void runUpdateAction(() => window.codepal.downloadUpdate())}
              onInstall={() => void runUpdateAction(() => window.codepal.installUpdate())}
            />
            <button
              type="button"
              className="tray-popover__open-btn"
              onClick={() => void window.codepal.openMainWorkspace?.({ view: "sessions" })}
            >
              {zh ? "打开工作台" : "Workspace"}
            </button>
          </div>
        </header>

        <div className="tray-popover__body">
          {attentionList.length > 0 ? (
            <section className="tray-popover__section">
              <h3 className="tray-popover__section-title tray-popover__section-title--warn">
                {zh ? `待关注 (${attentionCount})` : `Needs attention (${attentionCount})`}
              </h3>
              <ul className="tray-popover__list">
                {attentionList.map(({ session, reasons }) => {
                  const meta = toolDisplay(session.tool);
                  const repeatedTitle = (attentionTitleCounts.get(session.titleLabel) ?? 0) > 1;
                  return (
                    <li key={session.id} className="tray-popover__row tray-popover__row--warn">
                      <div className="tray-popover__attention-head">
                        <button
                          type="button"
                          className="tray-popover__row-main"
                          disabled={busySessionId === session.id}
                          title={repeatedTitle ? `${session.titleLabel} · ${session.id}` : session.titleLabel}
                          onClick={() => void jumpToAgent(session.id)}
                        >
                          <span className="tray-popover__row-title">{session.titleLabel}</span>
                          <span className="tray-popover__row-meta">
                            {meta.label}
                            {session.projectName ? ` · ${session.projectName}` : ""}
                            {repeatedTitle ? ` · #${session.shortId}` : ""}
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
                      </div>
                      <ul className="tray-popover__attention-reasons">
                        {reasons.map((signal) => {
                          const { reason, action } = describeAttention(signal, session, i18n, now);
                          return <li key={signal.kind}><strong>{reason}</strong><p>{action}</p></li>;
                        })}
                      </ul>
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
                {runningList.map(({ session, contextPercent: ctx }) => {
                  const meta = toolDisplay(session.tool);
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
                  ? `共记录 ${sessionCount} 个最近会话。启动 Claude / Codex / Cursor / Antigravity 后会自动出现。`
                  : `${sessionCount} recent sessions tracked. Active agents will appear here automatically.`}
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
