import { useEffect, useMemo, useRef, useState } from "react";
import {
  ACCOUNT_QUOTA_PROVIDERS, formatQuotaResetDay, MAX_QUOTA_MENU_ITEMS, QUOTA_PROVIDER_NAMES,
  QUOTA_REFRESH_OPTIONS, QUOTA_SAMPLE_RETENTION_MS,
  type AccountQuotaHistory, type AccountQuotaMenuItem, type AccountQuotaOverview,
  type AccountQuotaProvider, type AccountQuotaReading,
} from "../../shared/accountQuotaTypes";
import { computeWindowPacing, formatShortDuration, type QuotaWindowPacing } from "../../shared/quotaPacing";
import { useI18n } from "../i18n";
import { quotaProviderIcons } from "../quotaProviderIcons";
import { AccountQuotaTrend, describeQuotaWindow } from "./AccountQuotaTrend";
import "./AccountQuotaDashboard.css";

const DAY_MS = 24 * 60 * 60_000;

function quotaForecast(pacing: QuotaWindowPacing, zh: boolean) {
  if (pacing.status === "depleted") return zh ? "已用完" : "Depleted";
  if (pacing.shortfallMs === null || pacing.projectedExhaustionMs === null) return null;
  const remaining = formatShortDuration(pacing.projectedExhaustionMs, zh);
  const gap = formatShortDuration(pacing.shortfallMs, zh);
  return zh ? `预计 ${remaining}后用完，比重置早 ${gap}` : `~${remaining} left · ${gap} before reset`;
}

export function quotaNotice(provider: AccountQuotaProvider, reading: AccountQuotaReading, zh: boolean) {
  if (reading.windows.length) return null;
  if (provider === "cursor") {
    if (reading.status === "install") return zh ? "安装 Cursor CLI 后刷新。" : "Install the Cursor CLI, then refresh.";
    if (reading.status === "sign-in") return zh ? "运行 cursor-agent login 后刷新。" : "Run cursor-agent login, then refresh.";
    if (reading.status === "upgrade") return zh ? "更新 Cursor CLI 后刷新。" : "Update the Cursor CLI, then refresh.";
    if (reading.status === "official-dashboard") return zh ? "请查看官方用量。" : "See official usage.";
  }
  if (provider === "antigravity") {
    if (reading.status === "sign-in") return zh ? "运行 agy 登录后刷新。" : "Sign in with agy, then refresh.";
    if (reading.status === "install" || reading.status === "upgrade") {
      return zh ? "安装或更新 agy CLI 后刷新。" : "Install or update the agy CLI, then refresh.";
    }
  }
  if (provider === "claude") {
    if (reading.status === "awaiting-sync") {
      return zh
        ? "已接入 Claude Code。请在新会话中完成一轮对话以同步订阅额度。"
        : "Claude Code is connected. Run a turn in a new session to sync subscription quotas.";
    }
    return zh ? "在「集成」中启用 Claude Code，完成一轮对话后同步。" : "Enable Claude Code in Integrations and run a turn to sync.";
  }
  if (provider === "codex" && reading.status === "install") {
    return zh ? "安装 Codex CLI 后刷新。" : "Install the Codex CLI, then refresh.";
  }
  return zh ? "暂时未读到额度。" : "Quota is currently unavailable.";
}

export function visibleAccountQuotaProviders(
  data: Partial<AccountQuotaOverview>,
  loading: boolean,
): AccountQuotaProvider[] {
  if (!ACCOUNT_QUOTA_PROVIDERS.some((id) => data[id]?.windows.length)) return [...ACCOUNT_QUOTA_PROVIDERS];
  return ACCOUNT_QUOTA_PROVIDERS.filter((id) => {
    const reading = data[id];
    return reading ? reading.status !== "unavailable" || reading.windows.length > 0 : loading;
  });
}

export function AccountQuotaDashboard({ standalone = false }: { standalone?: boolean }) {
  const { locale } = useI18n();
  const zh = locale.startsWith("zh");
  const api = typeof window !== "undefined" ? window.codepal : undefined;
  const [data, setData] = useState<Partial<AccountQuotaOverview>>({});
  const [pins, setPins] = useState<AccountQuotaMenuItem[]>([]);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState(false);
  const [interval, setIntervalMinutes] = useState<number>();
  const [intervalBusy, setIntervalBusy] = useState(false);
  const [intervalError, setIntervalError] = useState(false);
  const canPin = typeof navigator !== "undefined" && /Macintosh|Mac OS X/.test(navigator.userAgent) && Boolean(api?.setQuotaMenuPins);
  const canSetInterval = Boolean(api?.getQuotaRefreshInterval && api.setQuotaRefreshInterval);
  const canReadHistory = typeof api?.getAccountQuotaHistory === "function";
  const [request, setRequest] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [linkFailed, setLinkFailed] = useState(false);
  const [readingRevision, setReadingRevision] = useState("");
  const [history, setHistory] = useState<{ data: AccountQuotaHistory; through: number }>();
  const [historyFailed, setHistoryFailed] = useState(false);
  const lastClaudePushAt = useRef(0);
  const number = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }), [locale]);
  const resetTime = useMemo(() => new Intl.DateTimeFormat(locale, {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  }), [locale]);
  const checkedTime = useMemo(() => new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }), [locale]);

  useEffect(() => {
    if (!api?.getAccountQuota) return;
    let active = true;
    setLoading(true);
    setFailed(false);
    const reads = ACCOUNT_QUOTA_PROVIDERS.map(async (provider) => {
      try {
        const reading = await api.getAccountQuota(provider, request > 0);
        if (active) setData((previous) => ({ ...previous, [provider]: reading }));
        return reading.checkedAt ?? 0;
      } catch {
        if (active) {
          setData((previous) => ({ ...previous, [provider]: { status: "unavailable", windows: [] } }));
          setFailed(true);
        }
        return 0;
      }
    });
    void Promise.all(reads).then((checks) => {
      if (!active) return;
      if (checks.some(Boolean)) setReadingRevision(checks.join(":"));
      setLoading(false);
    });
    return () => { active = false; };
  }, [api, request]);

  useEffect(() => {
    if (!api?.onUsageOverview || !api?.getAccountQuota) return;
    let active = true;
    const unsubscribe = api.onUsageOverview((overview) => {
      const latestClaudeAt = overview.sessions
        .filter((session) => session.agent === "claude" && session.rateLimit)
        .reduce((max, session) => Math.max(max, session.updatedAt), 0);
      if (!latestClaudeAt || latestClaudeAt <= lastClaudePushAt.current) return;
      lastClaudePushAt.current = latestClaudeAt;
      void api.getAccountQuota("claude", true).then((reading) => {
        if (!active) return;
        setData((previous) => ({ ...previous, claude: reading }));
        if (reading.checkedAt) {
          setReadingRevision((previous) => `${previous}:claude:${reading.checkedAt}`);
        }
      }).catch(() => {});
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [api]);

  const cursor = data.cursor;
  useEffect(() => {
    if (cursor?.status !== "stale" || cursor.staleUntil === undefined) return;
    const timer = window.setTimeout(() => {
      setData((previous) => previous.cursor === cursor
        ? { ...previous, cursor: { status: "unavailable", windows: [] } } : previous);
    }, Math.max(0, cursor.staleUntil - Date.now()));
    return () => window.clearTimeout(timer);
  }, [cursor]);

  useEffect(() => {
    if (!canPin || !api?.getQuotaMenuPins) return;
    let active = true;
    void api.getQuotaMenuPins().then((items) => { if (active) setPins(items); })
      .catch(() => { if (active) setPinError(true); });
    return () => { active = false; };
  }, [api, canPin]);

  useEffect(() => {
    if (!canSetInterval || !api) return;
    let active = true;
    void api.getQuotaRefreshInterval().then((saved) => { if (active) setIntervalMinutes(saved); })
      .catch(() => { if (active) setIntervalError(true); });
    return () => { active = false; };
  }, [api, canSetInterval]);

  useEffect(() => {
    if (!api?.getAccountQuotaHistory) return;
    let active = true;
    const through = Date.now();
    void api.getAccountQuotaHistory(through - QUOTA_SAMPLE_RETENTION_MS, through)
      .then((data) => {
        if (!active) return;
        setHistory({ data, through });
        setHistoryFailed(false);
      })
      .catch(() => { if (active) setHistoryFailed(true); });
    return () => { active = false; };
  }, [api, readingRevision]);

  const pacingByKey = useMemo(() => {
    const now = Date.now();
    const samples = history?.data.samples.filter((sample) => sample.sampledAt >= now - DAY_MS) ?? [];
    const map = new Map<string, QuotaWindowPacing>();
    for (const id of ACCOUNT_QUOTA_PROVIDERS) {
      const reading = data[id];
      if (!reading || (reading.status !== "ready" && reading.status !== "stale")) continue;
      for (const row of reading.windows) {
        if (row.resetAt !== undefined && row.resetAt <= now) continue;
        map.set(`${id}:${row.id}`, computeWindowPacing(id, row, samples, now));
      }
    }
    return map;
  }, [data, history]);

  const visibleProviderIds = useMemo(
    () => visibleAccountQuotaProviders(data, loading),
    [data, loading],
  );

  const trendWindowOrder = useMemo(
    () => Object.fromEntries(ACCOUNT_QUOTA_PROVIDERS.map((id) => [id, (data[id]?.windows ?? []).map((row) => row.id)])),
    [data],
  );
  const atPinLimit = pins.length >= MAX_QUOTA_MENU_ITEMS;
  const pinnedProviders = [...new Set(pins.map(({ provider }) => provider))];

  function saveInterval(minutes: number) {
    if (!api?.setQuotaRefreshInterval || intervalBusy) return;
    setIntervalBusy(true);
    setIntervalError(false);
    void api.setQuotaRefreshInterval(minutes).then(setIntervalMinutes)
      .catch(() => setIntervalError(true)).finally(() => setIntervalBusy(false));
  }

  function savePins(next: AccountQuotaMenuItem[]) {
    if (!api || pinBusy) return;
    setPinBusy(true);
    setPinError(false);
    void api.setQuotaMenuPins(next).then(setPins).catch(() => setPinError(true)).finally(() => setPinBusy(false));
  }

  function setPin(item: AccountQuotaMenuItem) {
    const same = (pin: AccountQuotaMenuItem) => pin.provider === item.provider && pin.windowId === item.windowId;
    if (pins.some(same)) savePins(pins.filter((pin) => !same(pin)));
    else if (!atPinLimit) savePins([...pins, item]);
  }

  function moveProvider(index: number, offset: -1 | 1) {
    const order = [...pinnedProviders];
    const target = index + offset;
    if (target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target], order[index]];
    savePins(order.flatMap((provider) => pins.filter((pin) => pin.provider === provider)));
  }

  function openProviderPage(open: () => Promise<unknown>) {
    setLinkFailed(false);
    void open().catch(() => setLinkFailed(true));
  }

  if (!api?.getAccountQuota) return null;

  const Heading = standalone ? "h2" : "h3";
  const columnCount = canPin ? 4 : 3;
  const now = Date.now();
  return (
    <section className="account-quotas" aria-labelledby="account-quotas-title">
      <div className="account-quotas__header">
        <Heading id="account-quotas-title">{zh ? "订阅额度" : "Subscription quotas"}</Heading>
        <button type="button" className="analytics-page__range-btn" disabled={loading} onClick={() => setRequest((value) => value + 1)}>
          {loading ? (zh ? "查询中…" : "Checking…") : (zh ? "刷新额度" : "Refresh quotas")}
        </button>
      </div>
      {failed ? <p role="status">{zh ? "部分额度暂时无法读取。" : "Some quotas are currently unavailable."}</p> : null}
      {linkFailed ? <p role="status">{zh ? "未能打开官方页面。" : "Could not open the official page."}</p> : null}
      <div className="account-quotas__table-panel">
        <table className="account-quotas__table" aria-labelledby="account-quotas-title" aria-busy={loading}>
          <colgroup>
            <col />
            <col className="account-quotas__remaining-col" />
            <col className="account-quotas__reset-col" />
            {canPin ? <col className="account-quotas__pin-col" /> : null}
          </colgroup>
          <thead>
            <tr>
              <th scope="col">{zh ? "额度" : "Allowance"}</th>
              <th scope="col">{zh ? "剩余" : "Remaining"}</th>
              <th scope="col">{zh ? "重置时间" : "Reset time"}</th>
              {canPin ? <th scope="col" className="account-quotas__pin-cell">{zh ? "菜单栏" : "Menu bar"}</th> : null}
            </tr>
          </thead>
          {visibleProviderIds.map((id) => {
            const name = QUOTA_PROVIDER_NAMES[id];
            const reading = data[id];
            const notice = reading ? quotaNotice(id, reading, zh) : (zh ? "正在读取…" : "Checking…");
            const staleTime = reading?.status === "stale" && reading.checkedAt
              ? checkedTime.format(reading.checkedAt) : null;
            const showSetup = id === "antigravity" &&
              (reading?.status === "install" || reading?.status === "upgrade" || reading?.status === "sign-in");
            return (
              <tbody key={id}>
                <tr>
                  <th scope="rowgroup" colSpan={columnCount}>
                    <div className="account-quotas__provider">
                      <img src={quotaProviderIcons[id]} alt="" />
                      <strong>{name}</strong>
                      {reading?.status === "stale" ? <small role="status">
                        {zh ? "上次读数" : "Last reading"}{staleTime ? " · " + staleTime : ""}
                      </small> : null}
                      {id === "cursor" && api.openCursorUsageDashboard ? (
                        <button type="button" className="account-quotas__provider-link"
                          aria-label={zh ? "打开 Cursor 官方用量" : "Open official Cursor Usage"}
                          onClick={() => openProviderPage(api.openCursorUsageDashboard)}>
                          {zh ? "官方用量" : "Official usage"} <span aria-hidden="true">↗</span>
                        </button>
                      ) : null}
                      {showSetup && api.openAntigravityCliDocs ? (
                        <button type="button" className="account-quotas__provider-link"
                          onClick={() => openProviderPage(api.openAntigravityCliDocs)}>
                          {zh ? "安装说明" : "Setup guide"} <span aria-hidden="true">↗</span>
                        </button>
                      ) : null}
                    </div>
                  </th>
                </tr>
                {notice ? <tr><td colSpan={columnCount} className="account-quotas__notice">{notice}</td></tr> : null}
                {reading?.windows.map((row) => {
                  const pinned = pins.some((pin) => pin.provider === id && pin.windowId === row.id);
                  const expired = row.resetAt !== undefined && row.resetAt <= now;
                  const { group, periodLabel } = describeQuotaWindow(id, row.id, row.label, zh);
                  const label = periodLabel ? (group === name ? periodLabel : group + " · " + periodLabel) : group;
                  const pacing = expired ? undefined : pacingByKey.get(`${id}:${row.id}`);
                  const estimate = reading.status === "ready" && pacing ? quotaForecast(pacing, zh) : null;
                  const reset = row.resetAt
                    ? resetTime.format(row.resetAt)
                    : row.resetDay ? formatQuotaResetDay(row.resetDay, locale) : "—";
                  return (
                    <tr key={row.id} className="account-quotas__window" data-pacing={pacing?.status}>
                      <th scope="row">{label}</th>
                      <td>
                        {expired ? "—" : (
                          <div className="account-quotas__meter">
                            <strong className="account-quotas__remaining">{number.format(row.remainingPercent)}%</strong>
                            <div className="quota-bar" role="meter" aria-valuemin={0} aria-valuemax={100}
                              aria-valuenow={row.remainingPercent} aria-label={name + " · " + label}>
                              <span style={{ width: row.remainingPercent + "%" }} />
                            </div>
                            {estimate ? (
                              <small className="account-quotas__estimate">{estimate}</small>
                            ) : null}
                          </div>
                        )}
                      </td>
                      <td className="account-quotas__reset">{expired ? (zh ? "待刷新" : "Refresh needed") : reset}</td>
                      {canPin ? <td className="account-quotas__pin-cell">
                        <button type="button" className="account-quotas__pin" aria-pressed={pinned}
                          aria-label={(zh ? "固定到菜单栏" : "Pin to menu bar") + ": " + row.label}
                          disabled={pinBusy || (!pinned && atPinLimit)}
                          onClick={() => setPin({ provider: id, windowId: row.id, label: row.label })}>
                          {pinned ? (zh ? "已固定" : "Pinned") : (zh ? "固定" : "Pin")}
                        </button>
                      </td> : null}
                    </tr>
                  );
                })}
              </tbody>
            );
          })}
        </table>
      </div>
      {canPin || canSetInterval ? (
        <details className="account-quotas__pin-settings">
          <summary>
            <strong>{zh ? (canPin ? "菜单栏固定项" : "刷新设置") : (canPin ? "Menu bar pins" : "Refresh settings")}</strong>
            {canPin ? <span>{pins.length} / {MAX_QUOTA_MENU_ITEMS}</span> : null}
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m5 6 3 3 3-3" /></svg>
          </summary>
          {interval !== undefined ? (
            <label className="account-quotas__refresh-settings">
              <span>{zh ? "已固定额度刷新间隔" : "Pinned quota refresh interval"}</span>
              <select value={interval} disabled={intervalBusy}
                onChange={(event) => saveInterval(Number(event.currentTarget.value))}>
                {QUOTA_REFRESH_OPTIONS.map((minutes) => (
                  <option key={minutes} value={minutes}>{zh ? minutes + " 分钟" : minutes + " min"}</option>
                ))}
              </select>
            </label>
          ) : null}
          {pinnedProviders.length ? <div className="account-quotas__pins">
            {pinnedProviders.map((provider, index) => {
              const name = QUOTA_PROVIDER_NAMES[provider];
              return (
                <div key={provider} className="account-quotas__pin-group" role="group" aria-label={name}>
                  <strong>{name}</strong>
                  <button type="button" disabled={pinBusy || index === 0} onClick={() => moveProvider(index, -1)}
                    aria-label={zh ? "左移 " + name : "Move " + name + " left"}>←</button>
                  <button type="button" disabled={pinBusy || index === pinnedProviders.length - 1} onClick={() => moveProvider(index, 1)}
                    aria-label={zh ? "右移 " + name : "Move " + name + " right"}>→</button>
                  {pins.filter((pin) => pin.provider === provider).map((pin) => (
                    <button key={pin.windowId} type="button" disabled={pinBusy} onClick={() => setPin(pin)}
                      aria-label={(zh ? "取消固定 " : "Unpin ") + pin.label}>{pin.label} ×</button>
                  ))}
                </div>
              );
            })}
          </div> : null}
        </details>
      ) : null}
      {atPinLimit ? <small role="status">{zh ? "已达到固定上限。取消一项后可继续添加。" : "Pin limit reached. Unpin one to add another."}</small> : null}
      {pinError ? <small role="status">{zh ? "未能保存菜单栏配置。" : "Could not save menu bar preferences."}</small> : null}
      {intervalError ? <small role="status">{zh ? "未能读取或保存刷新间隔。" : "Could not load or save the refresh interval."}</small> : null}
      {canReadHistory ? (
        <AccountQuotaTrend
          history={history?.data}
          nowMs={history?.through ?? now}
          failed={historyFailed}
          windowOrder={trendWindowOrder}
          visibleProviders={visibleProviderIds}
        />
      ) : null}
    </section>
  );
}
