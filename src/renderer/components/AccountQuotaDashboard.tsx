import { useEffect, useState } from "react";
import type { AccountQuotaOverview, AccountQuotaProvider } from "../../shared/accountQuotaTypes";
import { useI18n } from "../i18n";
import "./AccountQuotaDashboard.css";

const providers: Array<[AccountQuotaProvider, string, string, string]> = [
  ["codex", "Codex", "官方 App Server", "Official app-server"],
  ["cursor", "Cursor", "Cursor 官网用量", "Cursor web usage"],
  ["antigravity", "Antigravity", "Google 官方 CLI", "Official Google CLI"],
];

export function AccountQuotaDashboard({ standalone = false }: { standalone?: boolean }) {
  const { locale, formatDateTime } = useI18n();
  const zh = locale.startsWith("zh");
  const api = typeof window !== "undefined" ? window.codepal : undefined;
  const [data, setData] = useState<AccountQuotaOverview | null>(null);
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
      <div className="account-quotas__grid">
        {providers.map(([id, name, sourceZh, sourceEn]) => {
          const reading = data?.[id];
          return (
            <article key={id} className="account-quotas__card">
              <h4>{name}</h4>
              <p>{zh ? sourceZh : sourceEn}</p>
              {reading?.windows.map((row) => {
                const expired = row.resetAt !== undefined && row.resetAt <= Date.now();
                const remaining = `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(row.remainingPercent)}%`;
                return (
                  <div key={row.id} className="account-quotas__window">
                    <span>{row.label}</span>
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
              {reading?.status === "sign-in" && id === "cursor" ? (
                <button type="button" className="analytics-page__range-btn" onClick={() => {
                  void api.openCursorQuotaLogin().catch(() => setFailed(true));
                }}>{zh ? "登录 Cursor，关闭窗口后刷新" : "Sign in to Cursor, then close and refresh"}</button>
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
