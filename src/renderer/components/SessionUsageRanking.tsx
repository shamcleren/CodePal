import { useEffect, useState } from "react";
import { SESSION_RANK_PAGE_SIZE, type RankedUsageSession, type SessionRankOrder, type SessionRankPage } from "../../shared/sessionAnalysisTypes";
import { useI18n } from "../i18n";
import { sessionAnalysisTitle } from "../sessionRows";
import { toolDisplay } from "../agentDisplay";
import { formatUsageTokens } from "../usageFormat";
import { SessionAnalysisDialog, type AnalysisTarget } from "./SessionAnalysisDialog";

type RankingProps = {
  start: number; end: number; refreshKey: number; order: SessionRankOrder;
  onOrderChange: (order: SessionRankOrder) => void;
  onBusyChange: (busy: boolean) => void;
};

export function SessionUsageRanking({ start, end, refreshKey, order, onOrderChange, onBusyChange }: RankingProps) {
  const { t, locale } = useI18n();
  const [page, setPage] = useState(0);
  const [data, setData] = useState<(SessionRankPage & { order: SessionRankOrder; page: number }) | null>(null);
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState<AnalysisTarget | null>(null);
  useEffect(() => {
    let active = true;
    onBusyChange(true);
    setError(false);
    void window.codepal.getRankedUsageSessions(start, end, order, page).then((result) => {
      if (!active) return;
      if (page && !result.rows.length) setPage(0);
      else setData({ ...result, order, page });
    }).catch(() => { if (active) setError(true); })
      .finally(() => { if (active) onBusyChange(false); });
    return () => { active = false; };
  }, [start, end, order, page, refreshKey, onBusyChange]);

  function changeOrder(next: SessionRankOrder) {
    if (next === order) return;
    setPage(0);
    onOrderChange(next);
  }
  const title = (row: RankedUsageSession) => sessionAnalysisTitle(row.title, `${toolDisplay(row.agent).label} · ${row.sessionId.slice(-8)}`);
  return <section className="session-ranking" aria-label={t("insight.ranking")}>
    <div className="session-insight__section-head">
      <div><h3>{data ? t("insight.sessionCount", { n: data.count }) : t("insight.ranking")}</h3>
        {data && <p className="session-ranking__caption">{data.order === "tokens"
          ? t("insight.periodTokens", { n: formatUsageTokens(data.metricTotal, locale) })
          : t("insight.periodRequests", { n: data.metricTotal.toLocaleString(locale) })}</p>}</div>
      <div className="insight-switch" role="group" aria-label={t("insight.rankOrder")}>
        {(["tokens", "requests"] as const).map((key) => <button key={key} type="button" aria-pressed={order === key}
          onClick={() => changeOrder(key)}>{t(key === "tokens" ? "insight.byTokens" : "insight.byRequests")}</button>)}
      </div>
    </div>
    {error && <p role="status" className="session-insight__empty">{t("insight.readError")}</p>}
    {!data ? !error && <p role="status" className="session-insight__empty">{t("insight.loading")}</p>
      : data.rows.length === 0 ? <p className="session-insight__empty">{t("insight.noRanking")}</p>
      : <div className="session-ranking__table">
        <div className="session-ranking__columns" aria-hidden="true">
          <span>{t("insight.session")}</span><span>{data.order === "tokens" ? "Token" : t("tokenStats.requests")}</span>
          <span>{t("insight.shareLabel")}</span>
        </div>
        <ol className="session-ranking__list" start={data.page * SESSION_RANK_PAGE_SIZE + 1}>
        {data.rows.map((row, index) => {
          const value = data.order === "tokens" ? row.totalTokens : row.requestCount;
          const share = data.metricTotal > 0 ? value / data.metricTotal : 0;
          return <li key={row.sessionId}><button type="button" aria-haspopup="dialog"
            onClick={() => setSelected({ ...row, title: title(row) })}>
            <span className="session-ranking__number" aria-hidden="true">{data.page * SESSION_RANK_PAGE_SIZE + index + 1}</span>
            <span className="session-ranking__name"><b>{title(row)}</b><small>{[toolDisplay(row.agent).label, row.projectName].filter(Boolean).join(" · ")}</small></span>
            <span className="session-ranking__value"><strong>{data.order === "tokens" ? formatUsageTokens(value, locale) : value.toLocaleString(locale)}</strong>
              <small className="sr-only">{data.order === "tokens" ? "Token" : t("tokenStats.requests")}</small></span>
            <span className="session-ranking__share" title={t("insight.share")}><span>{new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(share)}</span>
              <i aria-hidden="true"><i style={{ width: `${100 * share}%` }} /></i></span>
            <span className="session-ranking__arrow" aria-hidden="true">›</span>
          </button></li>;
        })}
      </ol></div>}
    {data && data.count > SESSION_RANK_PAGE_SIZE && <div className="session-ranking__pages">
      <button type="button" className="insight-text-button" aria-disabled={page === 0} onClick={() => setPage(Math.max(0, page - 1))}>{t("insight.previous")}</button>
      <span aria-live="polite">{data.page + 1} / {Math.ceil(data.count / SESSION_RANK_PAGE_SIZE)}</span>
      <button type="button" className="insight-text-button" aria-disabled={(page + 1) * SESSION_RANK_PAGE_SIZE >= data.count}
        onClick={() => { if ((page + 1) * SESSION_RANK_PAGE_SIZE < data.count) setPage(page + 1); }}>{t("insight.next")}</button>
    </div>}
    {selected && <SessionAnalysisDialog key={selected.sessionId} target={selected} onClose={() => setSelected(null)} />}
  </section>;
}
