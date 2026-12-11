import { useEffect, useMemo, useState } from "react";
import {
  DEFAULT_QUOTA_REFRESH_MINUTES, formatQuotaResetDay, MAX_QUOTA_MENU_ITEMS, QUOTA_PROVIDER_NAMES, QUOTA_REFRESH_OPTIONS,
  type AccountQuotaMenuItem, type AccountQuotaOverview, type AccountQuotaProvider, type AccountQuotaSample,
} from "../../shared/accountQuotaTypes";
import {
  computeWindowPacing, formatShortDuration, recommendQuotaProvider,
  type QuotaWindowPacing,
} from "../../shared/quotaPacing";
import { useI18n } from "../i18n";
import { quotaProviderIcons } from "../quotaProviderIcons";
import { AccountQuotaTrend, describeQuotaWindow } from "./AccountQuotaTrend";
import "./AccountQuotaDashboard.css";

const providers: Array<[AccountQuotaProvider, string, string, string]> = [
  ["claude", "Claude", "Claude Code statusLine", "Claude Code statusLine"],
  ["codex", "Codex", "官方 App Server", "Official app-server"],
  ["cursor", "Cursor", "官方 CLI · /usage", "Official CLI · /usage"],
  ["antigravity", "Antigravity", "Google 官方 CLI", "Official Google CLI"],
];

function formatRate(rate: number): string {
  if (rate >= 10) return `${Math.round(rate)}%/h`;
  return `${Number(rate.toFixed(1))}%/h`;
}

function formatWindowTitle(provider: AccountQuotaProvider, windowId: string, label: string, zh: boolean): string {
  const desc = describeQuotaWindow(provider, windowId, label, zh);
  const providerName = QUOTA_PROVIDER_NAMES[provider];
  if (desc.group === providerName && desc.periodLabel) {
    return `${providerName} · ${desc.periodLabel}`;
  }
  return desc.periodLabel ? `${desc.group} · ${desc.periodLabel}` : desc.group;
}

function pacingBadge(pacing: QuotaWindowPacing, zh: boolean): string | null {
  if (pacing.status === "depleted") return zh ? "已耗尽" : "Depleted";
  if (pacing.willExhaustBeforeReset) return zh ? "撑不到重置" : "Won't last";
  if (pacing.status === "critical") return zh ? "余量紧张" : "Low";
  if (pacing.status === "safe") return zh ? "可撑到重置" : "On track";
  return null;
}

function pacingDetails(pacing: QuotaWindowPacing, zh: boolean): { primary: string; secondary?: string } | null {
  if (pacing.status === "depleted") {
    return {
      primary: pacing.timeToResetMs
        ? (zh ? `距重置还有 ${formatShortDuration(pacing.timeToResetMs, true)}` : `Resets in ${formatShortDuration(pacing.timeToResetMs, false)}`)
        : (zh ? "当前窗口额度已用完" : "Window allowance exhausted"),
    };
  }
  if (pacing.burnPerHour !== null && pacing.projectedExhaustionMs !== null) {
    const rate = formatRate(pacing.burnPerHour);
    const tte = formatShortDuration(pacing.projectedExhaustionMs, zh);
    if (pacing.willExhaustBeforeReset) {
      const shortfall = pacing.shortfallMs ? formatShortDuration(pacing.shortfallMs, zh) : null;
      const overage =
        pacing.projectedOveragePercent !== null
          ? `${Math.max(1, Math.round(pacing.projectedOveragePercent))}%`
          : null;
      const safeRate = pacing.safeBurnPerHour !== null ? formatRate(pacing.safeBurnPerHour) : null;
      const primary = zh
        ? `约 ${tte} 耗尽${shortfall ? ` · 提前 ${shortfall}` : ""}${overage ? `（缺口 ${overage}）` : ""}`
        : `~${tte} left${shortfall ? ` · ${shortfall} short` : ""}${overage ? ` (-${overage})` : ""}`;
      const secondary = safeRate
        ? (zh ? `当前 ${rate} · 安全线 ≤ ${safeRate}` : `Burning ${rate} · safe ≤ ${safeRate}`)
        : (zh ? `当前燃速 ${rate}` : `Burn rate ${rate}`);
      return { primary, secondary };
    }
    const projectedRem =
      pacing.projectedRemainingAtReset !== null
        ? Math.max(0, Math.round(pacing.projectedRemainingAtReset))
        : null;
    const primary =
      projectedRem !== null
        ? (zh ? `预计重置时余 ${projectedRem}%（当前 ${rate}）` : `~${projectedRem}% left at reset (${rate})`)
        : (zh ? `当前 ${rate} · 进度安全` : `${rate} burn · on track`);
    return { primary };
  }
  if (pacing.status === "critical") {
    return { primary: zh ? "剩余不足 15%，注意控制用量" : "Below 15% remaining" };
  }
  return null;
}

export function AccountQuotaDashboard({ standalone = false }: { standalone?: boolean }) {
  const { locale, formatDateTime } = useI18n();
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
  const [request, setRequest] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [recentSamples, setRecentSamples] = useState<AccountQuotaSample[]>([]);

  useEffect(() => {
    if (!api?.getAccountQuota) return;
    let active = true;
    setLoading(true);
    setFailed(false);
    const reads = providers.map(async ([provider]) => {
      try {
        const reading = await api.getAccountQuota(provider, request > 0);
        if (active) setData((previous) => ({ ...previous, [provider]: reading }));
      } catch {
        if (active) {
          setData((previous) => ({ ...previous, [provider]: { status: "unavailable", windows: [] } }));
          setFailed(true);
        }
      }
    });
    void Promise.all(reads).then(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [api, request]);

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
    if (!api?.getQuotaRefreshInterval) return;
    let active = true;
    void api.getQuotaRefreshInterval().then((saved) => { if (active) setIntervalMinutes(saved); })
      .catch(() => { if (active) setIntervalError(true); });
    return () => { active = false; };
  }, [api]);

  function saveInterval(minutes: number) {
    if (!api?.setQuotaRefreshInterval || intervalBusy) return;
    setIntervalBusy(true);
    setIntervalError(false);
    void api.setQuotaRefreshInterval(minutes).then(setIntervalMinutes)
      .catch(() => setIntervalError(true)).finally(() => setIntervalBusy(false));
  }

  const atPinLimit = pins.length >= MAX_QUOTA_MENU_ITEMS;
  const trendRefreshKey = providers.map(([id]) => data[id]?.checkedAt ?? 0).join(":");
  useEffect(() => {
    if (!api?.getAccountQuotaHistory) return;
    let active = true;
    const now = Date.now();
    void api.getAccountQuotaHistory(now - 24 * 60 * 60_000, now)
      .then((history) => { if (active) setRecentSamples(history.samples); })
      .catch(() => { if (active) setRecentSamples([]); });
    return () => { active = false; };
  }, [api, trendRefreshKey]);

  const { pacingByKey, headroom } = useMemo(() => {
    const now = Date.now();
    const map = new Map<string, QuotaWindowPacing>();
    for (const [id] of providers) {
      const reading = data[id];
      if (!reading || (reading.status !== "ready" && reading.status !== "stale")) continue;
      for (const row of reading.windows) {
        if (row.resetAt !== undefined && row.resetAt <= now) continue;
        map.set(`${id}:${row.id}`, computeWindowPacing(id, row, recentSamples, now));
      }
    }
    return { pacingByKey: map, headroom: recommendQuotaProvider(data, map, now) };
  }, [data, recentSamples]);

  // Hide unconnected providers (especially Claude when Claude Code statusLine is not configured)
  // as long as at least one provider has live/stale quota data.
  const visibleProviders = useMemo(() => {
    const anyConnected = providers.some(([id]) => {
      const reading = data[id];
      return Boolean(reading && (reading.status === "ready" || reading.status === "stale") && reading.windows.length > 0);
    });
    if (!anyConnected) return providers;
    return providers.filter(([id]) => {
      const reading = data[id];
      if (!reading) return loading;
      if (reading.windows.length > 0) return true;
      if (id === "claude" && reading.status === "unavailable") return false;
      return reading.status !== "unavailable";
    });
  }, [data, loading]);

  const visibleProviderIds = useMemo(
    () => visibleProviders.map(([id]) => id),
    [visibleProviders],
  );

  const trendWindowOrder = useMemo(
    () => Object.fromEntries(providers.map(([id]) => [id, (data[id]?.windows ?? []).map((row) => row.id)])),
    [data],
  );
  const pinLimitMessage = zh ? `最多固定 ${MAX_QUOTA_MENU_ITEMS} 项。先取消一项，再添加新额度。`
    : `Up to ${MAX_QUOTA_MENU_ITEMS} pins. Unpin one before adding another.`;
  const pinnedProviders = [...new Set(pins.map(({ provider }) => provider))];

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

  // Existing renderer tests and browser-only previews may supply a reduced bridge.
  if (!api?.getAccountQuota) return null;

  const Heading = standalone ? "h2" : "h3";
  const showNavigator =
    headroom.ranked.length >= 2 ||
    headroom.atRiskWindows.length > 0 ||
    headroom.depletedWindows.length > 0;

  return (
    <section className="account-quotas" aria-labelledby="account-quotas-title">
      <div className="account-quotas__header">
        <div>
          <Heading id="account-quotas-title">{zh ? "订阅额度" : "Subscription quotas"}</Heading>
          <p>{zh ? "通过官方 CLI 查看当前账号的剩余额度和重置时间。" : "Remaining allowances and reset times from each provider’s official CLI."}</p>
        </div>
        <button type="button" className="analytics-page__range-btn" disabled={loading} onClick={() => setRequest((value) => value + 1)}>
          {loading ? (zh ? "查询中…" : "Checking…") : (zh ? "刷新额度" : "Refresh quotas")}
        </button>
      </div>
      {failed ? <p role="status">{zh ? "暂时无法读取额度。" : "Quota lookup is currently unavailable."}</p> : null}
      {canPin ? (
        <details className="account-quotas__pin-settings">
          <summary><strong>{zh ? "菜单栏固定项" : "Menu bar pins"}</strong>
            <span>{pins.length} / {MAX_QUOTA_MENU_ITEMS}</span>
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m5 6 3 3 3-3" /></svg>
          </summary>
          <small>{zh ? "在下方固定额度。用箭头调整会话页和菜单栏的显示顺序。" : "Pin an allowance below. Use the arrows to reorder it in Sessions and the menu bar."}</small>
          {pinnedProviders.length ? <div className="account-quotas__pins">
            {pinnedProviders.map((provider, index) => {
              const name = QUOTA_PROVIDER_NAMES[provider];
              return (
                <div key={provider} className="account-quotas__pin-group" role="group" aria-label={name}>
                  <strong>{name}</strong>
                  <button type="button" disabled={pinBusy || index === 0} onClick={() => moveProvider(index, -1)}
                    aria-label={zh ? `左移 ${name}` : `Move ${name} left`}>←</button>
                  <button type="button" disabled={pinBusy || index === pinnedProviders.length - 1} onClick={() => moveProvider(index, 1)}
                    aria-label={zh ? `右移 ${name}` : `Move ${name} right`}>→</button>
                  {pins.filter((pin) => pin.provider === provider).map((pin) => (
                    <button key={pin.windowId} type="button" disabled={pinBusy} onClick={() => setPin(pin)}
                      aria-label={`${zh ? "取消固定" : "Unpin"} ${pin.label}`}>{pin.label} ×</button>
                  ))}
                </div>
              );
            })}
          </div> : null}
        </details>
      ) : null}
      {canPin && atPinLimit && <small role="status">{pinLimitMessage}</small>}
      {pinError && <small role="status">{zh ? "未能保存菜单栏显示配置。" : "Could not save menu bar preferences."}</small>}
      {interval !== undefined && api.setQuotaRefreshInterval ? (
        <label className="account-quotas__refresh-settings">
          <span>{zh ? "自动刷新间隔" : "Auto-refresh interval"}</span>
          <select value={interval} disabled={intervalBusy}
            aria-label={zh ? "自动刷新间隔" : "Auto-refresh interval"}
            onChange={(event) => saveInterval(Number(event.currentTarget.value))}>
            {QUOTA_REFRESH_OPTIONS.map((minutes) => (
              <option key={minutes} value={minutes}>{zh ? `${minutes} 分钟` : `${minutes} min`}</option>
            ))}
          </select>
          <small>{zh ? "仅后台刷新已固定额度。" : "Only pinned quotas refresh in the background."}</small>
        </label>
      ) : null}
      {intervalError && <small role="status">{zh ? "未能读取或保存刷新间隔。" : "Could not load or save refresh intervals."}</small>}
      {showNavigator ? (
        <div className="account-quotas__navigator" role="region" aria-label={zh ? "额度领航建议" : "Quota pacing navigator"}>
          {headroom.healthiest ? (
            <div className="account-quotas__nav-item account-quotas__nav-item--safe">
              <span>{zh ? "当前最宽裕" : "Most headroom"}</span>
              <strong>
                {QUOTA_PROVIDER_NAMES[headroom.healthiest.provider]} · {Math.round(headroom.healthiest.headroomPercent)}%
              </strong>
            </div>
          ) : null}
          {headroom.atRiskWindows.length > 0 ? (
            <div className="account-quotas__nav-item account-quotas__nav-item--warn">
              <span>{zh ? "按当前速率撑不到重置" : "Won't last to reset"}</span>
              <strong>
                {headroom.atRiskWindows
                  .map(({ provider, windowId, label, pacing }) => {
                    const winName = formatWindowTitle(provider, windowId, label, zh);
                    const prefix = winName.startsWith(QUOTA_PROVIDER_NAMES[provider])
                      ? winName
                      : `${QUOTA_PROVIDER_NAMES[provider]} ${winName}`;
                    if (pacing.shortfallMs) {
                      const gap = formatShortDuration(pacing.shortfallMs, zh);
                      const overage =
                        pacing.projectedOveragePercent !== null
                          ? (zh ? `，缺口 ${Math.max(1, Math.round(pacing.projectedOveragePercent))}%` : `, -${Math.max(1, Math.round(pacing.projectedOveragePercent))}%`)
                          : "";
                      return zh ? `${prefix}（提前 ${gap}耗尽${overage}）` : `${prefix} (${gap} short${overage})`;
                    }
                    return `${prefix} (${Math.round(pacing.remainingPercent)}%)`;
                  })
                  .join(" · ")}
              </strong>
            </div>
          ) : null}
          {headroom.depletedWindows.length > 0 ? (
            <div className="account-quotas__nav-item account-quotas__nav-item--depleted">
              <span>{zh ? "已耗尽" : "Depleted"}</span>
              <strong>
                {headroom.depletedWindows
                  .map(({ provider, windowId, label }) => {
                    const winName = formatWindowTitle(provider, windowId, label, zh);
                    return winName.startsWith(QUOTA_PROVIDER_NAMES[provider])
                      ? winName
                      : `${QUOTA_PROVIDER_NAMES[provider]} ${winName}`;
                  })
                  .join(" · ")}
              </strong>
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="account-quotas__grid">
        {visibleProviders.map(([id, name, sourceZh, sourceEn]) => {
          const reading = data[id];
          return (
            <article key={id} className="account-quotas__card" aria-busy={loading && !reading}>
              <header className="account-quotas__provider">
                <img src={quotaProviderIcons[id]} alt="" />
                <div><h4>{name}</h4><p>{zh ? sourceZh : sourceEn}{reading?.plan && " · " + reading.plan}</p></div>
              </header>
              {reading?.status === "stale" && <small role="status">{zh ? "本次刷新失败，显示上次读数。" : "Refresh failed, showing the previous reading."}</small>}
              {loading && !reading && <small>{zh ? "正在读取…" : "Checking…"}</small>}
              {reading?.windows.map((row) => {
                const pinned = pins.some((pin) => pin.provider === id && pin.windowId === row.id);
                const expired = row.resetAt !== undefined && row.resetAt <= Date.now();
                const remaining = `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(row.remainingPercent)}%`;
                const displayTitle = formatWindowTitle(id, row.id, row.label, zh);
                const pacing = !expired ? pacingByKey.get(`${id}:${row.id}`) : undefined;
                const badge = pacing ? pacingBadge(pacing, zh) : null;
                const details = pacing ? pacingDetails(pacing, zh) : null;
                return (
                  <div key={row.id} className="account-quotas__window">
                    <div className="account-quotas__window-label">
                      <span title={row.label}>{displayTitle}</span>
                      {canPin ? <button type="button" className="account-quotas__pin" aria-pressed={pinned}
                        aria-label={`${zh ? "固定到菜单栏" : "Pin to menu bar"}: ${row.label}`}
                        disabled={pinBusy || (!pinned && atPinLimit)}
                        onClick={() => setPin({ provider: id, windowId: row.id, label: row.label })}>
                        {pinned ? (zh ? "已固定" : "Pinned") : (zh ? "固定" : "Pin")}
                      </button> : null}
                    </div>
                    {expired ? <strong>{zh ? "已到重置时间，请刷新" : "Reset time passed; refresh"}</strong> : (
                      <>
                        <div className="account-quotas__value-row">
                          <strong>{zh ? `剩余 ${remaining}` : `${remaining} left`}</strong>
                          {badge ? (
                            <span className="account-quotas__badge" data-status={pacing?.status}>
                              {badge}
                            </span>
                          ) : null}
                        </div>
                        <div className="quota-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={row.remainingPercent} aria-label={displayTitle} data-low={row.remainingPercent < 20}>
                          <span style={{ width: `${row.remainingPercent}%` }} />
                        </div>
                      </>
                    )}
                    {details ? (
                      <small className="account-quotas__pacing" data-status={pacing?.status}>
                        {details.primary}
                        {details.secondary ? <span className="account-quotas__pacing-sub">{details.secondary}</span> : null}
                      </small>
                    ) : null}
                    {(row.resetAt || row.resetDay) && !expired ? (
                      <small>{zh ? "重置 " : "Resets "}{row.resetAt
                        ? formatDateTime(row.resetAt, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
                        : formatQuotaResetDay(row.resetDay!, locale)}</small>
                    ) : null}
                  </div>
                );
              })}
              {reading?.checkedAt ? <small className="account-quotas__checked">{zh ? "查询于 " : "Checked "}{formatDateTime(reading.checkedAt, { hour: "2-digit", minute: "2-digit" })}
                {id === "cursor" && reading.status === "ready" && (zh
                  ? ` · 缓存 ${interval ?? DEFAULT_QUOTA_REFRESH_MINUTES} 分钟`
                  : ` · Cached for ${interval ?? DEFAULT_QUOTA_REFRESH_MINUTES} min`)}</small> : null}
              {id === "cursor" ? (
                <>
                  {reading?.status === "install" && <p>{zh ? "安装官方 Cursor CLI 可在这里查看额度。" : "Install the Cursor CLI to see your quota here."}</p>}
                  {reading?.status === "sign-in" && <p>{zh ? "在终端运行 cursor-agent login，登录后刷新。" : "Run cursor-agent login in a terminal, then refresh."}</p>}
                  {reading?.status === "upgrade" && <p>{zh ? "当前 CLI 的 /usage 无法提供套餐额度，请更新 Cursor CLI。" : "Update the Cursor CLI to a version with plan usage in /usage."}</p>}
                  {reading?.status === "unavailable" && <p>{zh ? "本次未读到额度。十秒后可点「刷新额度」重试，也可在 Cursor CLI 输入 /usage 核对。" : "Try Refresh quotas again after ten seconds, or check /usage in the Cursor CLI."}</p>}
                  <button type="button" className="analytics-page__range-btn" onClick={() => {
                    void api.openCursorUsageDashboard().catch(() => setFailed(true));
                  }}>{zh ? "打开 Cursor 官方用量" : "Open official Cursor Usage"}</button>
                </>
              ) : null}
              {id === "antigravity" && (reading?.status === "install" || reading?.status === "upgrade" || reading?.status === "sign-in") ? (
                <>
                  <p>{reading.status === "sign-in"
                    ? (zh ? "先在终端运行 agy，登录同一个 Google 账号。" : "Run agy and sign in with the same Google account.")
                    : (zh ? "需要新版官方 agy CLI，仅安装桌面 App 不够。" : "A recent official agy CLI is required; the desktop app alone is not enough.")}</p>
                  <button type="button" className="analytics-page__range-btn" onClick={() => {
                    void api.openAntigravityCliDocs().catch(() => setFailed(true));
                  }}>{zh ? "官方安装说明" : "Official setup guide"}</button>
                </>
              ) : null}
              {id === "claude" && reading?.status === "unavailable" ? (
                <p>{zh ? "尚未收到 Claude Code statusLine 额度快照。请先在「集成」中启用 Claude Code，并完成一轮对话后自动同步。" : "No Claude Code statusLine quota yet. Enable Claude integration and run a turn to sync automatically."}</p>
              ) : null}
              {id === "codex" && (reading?.status === "unavailable" || reading?.status === "install") ? (
                <p>{zh ? "未读到实时额度。请在终端确认 codex --version 能运行，再检查 Codex 的登录状态。" : "No live quota. Run codex --version in a terminal, then check that Codex is signed in."}</p>
              ) : null}
              {id === "antigravity" && reading?.status === "unavailable" ? (
                <p>{zh ? "未读到额度，请到官方用量面板确认。" : "No quota returned. Check the provider's usage panel."}</p>
              ) : null}
            </article>
          );
        })}
      </div>
      <AccountQuotaTrend
        refreshKey={trendRefreshKey}
        windowOrder={trendWindowOrder}
        visibleProviders={visibleProviderIds}
      />
    </section>
  );
}
