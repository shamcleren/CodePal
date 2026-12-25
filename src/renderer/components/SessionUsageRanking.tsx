import { useEffect, useState } from "react";
import { SESSION_RANK_PAGE_SIZE, type RankedUsageSession, type SessionRankFilters, type SessionRankOrder, type SessionRankPage } from "../../shared/sessionAnalysisTypes";
import { useI18n } from "../i18n";
import { sessionAnalysisTitle } from "../sessionRows";
import { toolDisplay } from "../agentDisplay";
import { formatUsageCost, formatUsageTokens } from "../usageFormat";
import { SessionAnalysisDialog, type AnalysisTarget } from "./SessionAnalysisDialog";

type RankingProps = {
  start: number; end: number; refreshKey: number; order: SessionRankOrder;
  filters?: SessionRankFilters;
  onOrderChange: (order: SessionRankOrder) => void;
  onBusyChange: (busy: boolean) => void;
};

export function SessionUsageRanking({ start, end, refreshKey, order, filters, onOrderChange, onBusyChange }: RankingProps) {
  const { t, locale } = useI18n();
  const [page, setPage] = useState(0);
  const [data, setData] = useState<(SessionRankPage & { order: SessionRankOrder; page: number }) | null>(null);
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState<AnalysisTarget | null>(null);
  const filterKey = `${filters?.agent ?? ""}|${filters?.projectPath ?? ""}|${filters?.model ?? ""}|${filters?.modelPool ?? ""}`;
  useEffect(() => {
    setPage(0);
  }, [filterKey]);
  useEffect(() => {
    let active = true;
    onBusyChange(true);
    setError(false);
    const hasFilter = Boolean(filters?.agent || filters?.projectPath || filters?.model || filters?.modelPool);
    void window.codepal.getRankedUsageSessions(start, end, order, page, hasFilter ? filters : undefined).then((result) => {
      if (!active) return;
      if (page && !result.rows.length) setPage(0);
      else setData({ ...result, order, page });
    }).catch(() => { if (active) setError(true); })
      .finally(() => { if (active) onBusyChange(false); });
    return () => { active = false; };
  }, [start, end, order, page, refreshKey, filterKey, onBusyChange]);

  function changeOrder(next: SessionRankOrder) {
    if (next === order) return;
    setPage(0);
    onOrderChange(next);
  }
  const title = (row: RankedUsageSession) => sessionAnalysisTitle(row.title, `${toolDisplay(row.agent).label} · ${row.sessionId.slice(-8)}`);
  const formatRowMetric = (row: RankedUsageSession, currentOrder: SessionRankOrder) => {
    if (currentOrder === "requests") return row.requestCount.toLocaleString(locale);
    if (currentOrder === "cost") {
      return row.estimatedCost === null || row.estimatedCost === undefined
        ? t("tokenStats.unpriced")
        : formatUsageCost(row.estimatedCost, { currency: "USD", locale });
    }
    return formatUsageTokens(row.totalTokens, locale);
  };
  return <section className="session-ranking" aria-label={t("insight.ranking")}>
    <div className="session-insight__section-head">
      <div><h3>{data ? t("insight.sessionCount", { n: data.count }) : t("insight.ranking")}</h3>
        {data && <p className="session-ranking__caption">{data.order === "tokens"
          ? t("insight.periodTokens", { n: formatUsageTokens(data.metricTotal, locale) })
          : data.order === "cost"
            ? t("insight.periodCost", { n: formatUsageCost(data.metricTotal, { currency: "USD", locale }) })
            : t("insight.periodRequests", { n: data.metricTotal.toLocaleString(locale) })}</p>}</div>
      <div className="insight-switch" role="group" aria-label={t("insight.rankOrder")}>
        {(["tokens", "cost", "requests"] as const).map((key) => <button key={key} type="button" aria-pressed={order === key}
          onClick={() => changeOrder(key)}>{t(key === "tokens" ? "insight.byTokens" : key === "cost" ? "insight.byCost" : "insight.byRequests")}</button>)}
      </div>
    </div>
    {error && <p role="status" className="session-insight__empty">{t("insight.readError")}</p>}
    {!data ? !error && <p role="status" className="session-insight__empty">{t("insight.loading")}</p>
      : data.rows.length === 0 ? <p className="session-insight__empty">{t("insight.noRanking")}</p>
      : <div className="session-ranking__table">
        <div className="session-ranking__columns" aria-hidden="true">
          <span>{t("insight.session")}</span>
          <span>{data.order === "tokens" ? "Token" : data.order === "cost" ? t("tokenStats.estimatedCost") : t("tokenStats.requests")}</span>
          <span>{data.order === "cost" ? "Token" : t("tokenStats.estimatedCost")}</span>
          <span>{t("insight.shareLabel")}</span>
        </div>
        <ol className="session-ranking__list" start={data.page * SESSION_RANK_PAGE_SIZE + 1}>
        {data.rows.map((row, index) => {
          const value = data.order === "tokens"
            ? row.totalTokens
            : data.order === "cost"
              ? (row.estimatedCost ?? 0)
              : row.requestCount;
          const share = data.metricTotal > 0 ? value / data.metricTotal : 0;
          const secondaryValue = data.order === "cost"
            ? formatUsageTokens(row.totalTokens, locale)
            : row.estimatedCost === null || row.estimatedCost === undefined
              ? t("tokenStats.unpriced")
              : formatUsageCost(row.estimatedCost, { currency: "USD", locale });
          return <li key={row.sessionId}><button type="button" aria-haspopup="dialog"
            onClick={() => setSelected({ ...row, title: title(row) })}>
            <span className="session-ranking__number" aria-hidden="true">{data.page * SESSION_RANK_PAGE_SIZE + index + 1}</span>
            <span className="session-ranking__name"><b>{title(row)}</b><small>{[toolDisplay(row.agent).label, row.projectName].filter(Boolean).join(" · ")}</small></span>
            <span className="session-ranking__value"><strong>{formatRowMetric(row, data.order)}</strong>
              <small className="sr-only">{data.order === "tokens" ? "Token" : data.order === "cost" ? t("tokenStats.estimatedCost") : t("tokenStats.requests")}</small></span>
            <span className="session-ranking__secondary">{secondaryValue}</span>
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
