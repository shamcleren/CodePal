import { useEffect, useState } from "react";
import { MAX_QUOTA_MENU_ITEMS, QUOTA_PROVIDER_NAMES, type AccountQuotaMenuItem, type AccountQuotaOverview, type AccountQuotaProvider } from "../../shared/accountQuotaTypes";
import { useI18n } from "../i18n";
import "./AccountQuotaDashboard.css";

const providers: Array<[AccountQuotaProvider, string, string, string]> = [
  ["codex", "Codex", "官方 App Server", "Official app-server"],
  ["cursor", "Cursor", "Cursor 原生额度接口", "Cursor native quota endpoint"],
  ["antigravity", "Antigravity", "Google 官方 CLI", "Official Google CLI"],
];

export function AccountQuotaDashboard({ standalone = false }: { standalone?: boolean }) {
  const { locale, formatDateTime } = useI18n();
  const zh = locale.startsWith("zh");
  const api = typeof window !== "undefined" ? window.codepal : undefined;
  const [data, setData] = useState<AccountQuotaOverview | null>(null);
  const [pins, setPins] = useState<AccountQuotaMenuItem[]>([]);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState(false);
  const [cursorAllowed, setCursorAllowed] = useState(false);
  const [cursorBusy, setCursorBusy] = useState(false);
  const canPin = typeof navigator !== "undefined" && /Macintosh|Mac OS X/.test(navigator.userAgent) && Boolean(api?.setQuotaMenuPins);
  const [request, setRequest] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!api?.getAccountQuotas) return;
    const getQuotas = api.getAccountQuotas;
    let active = true;
    async function read() {
      setLoading(true);
      setFailed(false);
      try {
        const result = await getQuotas(request > 0);
        if (active) setData(result);
      } catch {
        if (active) {
          setData(null);
          setFailed(true);
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void read();
    return () => { active = false; };
  }, [api, request]);

  useEffect(() => {
    if (!canPin || !api?.getQuotaMenuPins) return;
    let active = true;
    void api.getQuotaMenuPins().then((items) => { if (active) setPins(items); })
      .catch(() => { if (active) setPinError(true); });
    return () => { active = false; };
  }, [api, canPin]);

  useEffect(() => {
    if (!api?.getCursorQuotaAccess) return;
    let active = true;
    void api.getCursorQuotaAccess().then((value) => { if (active) setCursorAllowed(value); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [api]);

  function toggleCursorQuota() {
    if (!api?.setCursorQuotaAccess || cursorBusy) return;
    setCursorBusy(true);
    void api.setCursorQuotaAccess(!cursorAllowed)
      .then((value) => { setCursorAllowed(value); setRequest((count) => count + 1); })
      .catch(() => setFailed(true)).finally(() => setCursorBusy(false));
  }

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
    else if (pins.length < MAX_QUOTA_MENU_ITEMS) savePins([...pins, item]);
  }

  function moveProvider(index: number, offset: -1 | 1) {
    const order = [...pinnedProviders];
    const target = index + offset;
    if (target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target], order[index]];
    savePins(order.flatMap((provider) => pins.filter((pin) => pin.provider === provider)));
  }

  // Existing renderer tests and browser-only previews may supply a reduced bridge.
  if (!api?.getAccountQuotas) return null;

  const Heading = standalone ? "h2" : "h3";
  return (
    <section className="account-quotas" aria-labelledby="account-quotas-title" aria-busy={loading}>
      <div className="account-quotas__header">
        <div>
          {standalone ? <p className="workspace-kicker">{zh ? "账号用量" : "Account allowances"}</p> : null}
          <Heading id="account-quotas-title">{zh ? "订阅额度" : "Subscription quotas"}</Heading>
          <p>{zh ? "比较各账号剩余额度和重置时间；不会发起模型请求。" : "Compare remaining allowances and reset times without sending model requests."}</p>
        </div>
        <button type="button" className="analytics-page__range-btn" disabled={loading} onClick={() => setRequest((value) => value + 1)}>
          {loading ? (zh ? "查询中…" : "Checking…") : (zh ? "刷新额度" : "Refresh quotas")}
        </button>
      </div>
      {failed ? <p role="status">{zh ? "暂时无法读取额度。" : "Quota lookup is currently unavailable."}</p> : null}
      {canPin ? (
        <div className="account-quotas__pin-settings" aria-label={zh ? "菜单栏显示" : "Menu bar display"}>
          <strong>{zh ? "菜单栏显示" : "Menu bar display"}</strong>
          <small>{zh ? `固定最多 ${MAX_QUOTA_MENU_ITEMS} 项。会话页和菜单栏共用从左到右的顺序。用箭头调整；5 小时在上、7 天在下。` : `Pin up to ${MAX_QUOTA_MENU_ITEMS} windows in Sessions and the menu bar. Use the arrows to reorder both displays. The 5-hour limit is above the 7-day limit.`}</small>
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
          {pinError ? <small role="status">{zh ? "未能保存菜单栏显示配置。" : "Could not save menu bar preferences."}</small> : null}
        </div>
      ) : null}
      <div className="account-quotas__grid">
        {providers.map(([id, name, sourceZh, sourceEn]) => {
          const reading = data?.[id];
          return (
            <article key={id} className="account-quotas__card">
              <h4>{name}</h4>
              <p>{zh ? sourceZh : sourceEn}</p>
              {id === "cursor" && api.setCursorQuotaAccess ? (
                <>
                  <small>{zh ? "复用 Cursor CLI 登录，只查额度。接口未公开，Chrome 登录不会被读取。"
                    : "Uses the Cursor CLI sign-in for quota only. The endpoint is undocumented; browser credentials are not read."}</small>
                  <button type="button" aria-pressed={cursorAllowed} disabled={cursorBusy}
                    className="analytics-page__range-btn" onClick={toggleCursorQuota}>
                    {cursorAllowed ? (zh ? "停止读取 Cursor" : "Stop Cursor quota access") : (zh ? "允许读取 Cursor 额度" : "Allow Cursor quota access")}
                  </button>
                </>
              ) : null}
              {reading?.windows.map((row) => {
                const pinned = pins.some((pin) => pin.provider === id && pin.windowId === row.id);
                const expired = row.resetAt !== undefined && row.resetAt <= Date.now();
                const remaining = `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(row.remainingPercent)}%`;
                return (
                  <div key={row.id} className="account-quotas__window">
                    <div className="account-quotas__window-label">
                      <span>{row.label}</span>
                      {canPin ? <button type="button" className="account-quotas__pin" aria-pressed={pinned}
                        aria-label={`${zh ? "固定到菜单栏" : "Pin to menu bar"}: ${row.label}`}
                        disabled={pinBusy || (!pinned && pins.length >= MAX_QUOTA_MENU_ITEMS)}
                        onClick={() => setPin({ provider: id, windowId: row.id, label: row.label })}>
                        {pinned ? (zh ? "已固定" : "Pinned") : (zh ? "固定" : "Pin")}
                      </button> : null}
                    </div>
                    {expired ? <strong>{zh ? "已到重置时间，请刷新" : "Reset time passed; refresh"}</strong> : (
                      <>
                        <strong>{zh ? `剩余 ${remaining}` : `${remaining} left`}</strong>
                        <div className="quota-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={row.remainingPercent} aria-label={row.label} data-low={row.remainingPercent < 20}>
                          <span style={{ width: `${row.remainingPercent}%` }} />
                        </div>
                      </>
                    )}
                    {row.resetAt && !expired ? (
                      <small>{zh ? "重置：" : "Resets: "}{formatDateTime(row.resetAt, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</small>
                    ) : null}
                  </div>
                );
              })}
              {reading?.checkedAt ? <small>{zh ? "查询于 " : "Checked "}{formatDateTime(reading.checkedAt, { hour: "2-digit", minute: "2-digit" })}</small> : null}
              {(reading?.status === "official-dashboard" || reading?.status === "cursor-auth-required") && id === "cursor" ? (
                <>
                  {reading.status === "cursor-auth-required" ? <p>{zh ? "请确认 Cursor CLI 已登录，并在 macOS 提示时授权钥匙串访问。"
                    : "Sign in to the Cursor CLI and grant access if macOS asks."}</p> : null}
                  <button type="button" className="analytics-page__range-btn" onClick={() => {
                    void api.openCursorUsageDashboard().catch(() => setFailed(true));
                  }}>{zh ? "打开 Cursor 官方用量" : "Open official Cursor Usage"}</button>
                </>
              ) : null}
              {id === "cursor" && reading?.status === "ready" ? (
                <button type="button" className="analytics-page__range-btn" onClick={() => {
                  void api.openCursorUsageDashboard().catch(() => setFailed(true));
                }}>{zh ? "到官网核对" : "Check official dashboard"}</button>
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
              {id === "codex" && (reading?.status === "unavailable" || reading?.status === "install") ? (
                <p>{zh ? "未读到实时额度。请确认官方 Codex CLI 已安装并登录。" : "No live quota. Check that the official Codex CLI is installed and signed in."}</p>
              ) : null}
              {id !== "codex" && reading?.status === "unavailable" ? (
                <p>{zh ? "未读到额度，请到官方用量面板确认。" : "No quota returned. Check the provider's usage panel."}</p>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}
