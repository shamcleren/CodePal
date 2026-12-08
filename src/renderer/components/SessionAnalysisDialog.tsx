import { useEffect, useId, useLayoutEffect, useState, useRef } from "react";
import type { SessionActivityAnalysis, SessionAnalysisTurn, SessionToolSpan, SessionTraceScope } from "../../shared/sessionAnalysisTypes";
import type { ResolvedLocale } from "../../shared/i18nTypes";
import { formatSessionDuration } from "../../shared/sessionTiming";
import { toolDisplay } from "../agentDisplay";
import { sessionAnalysisTitle } from "../sessionRows";
import { useI18n } from "../i18n";
import { sessionAnalysisUsage, type AnalysisUsage } from "../sessionAnalysisUsage";
import { formatUsageCost, formatUsageTokens } from "../usageFormat";
import { errorRate, summarizeTurns, turnLatency, turnMetricValue, TURN_METRICS, type TurnMetric } from "../sessionObservability";
import "./SessionAnalysis.css";

export type AnalysisTarget = { sessionId: string; title: string; agent: string; projectName?: string | null };

type Reading = { activity: SessionActivityAnalysis; usage: AnalysisUsage; firstAt: number | null; lastAt: number | null };

function duration(ms: number, locale: ResolvedLocale) {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 10000) return new Intl.NumberFormat(locale, { maximumFractionDigits: 1, style: "unit", unit: "second", unitDisplay: "narrow" }).format(ms / 1000);
  return formatSessionDuration(ms, locale, { includeSeconds: true }) ?? "—";
}

function ToolRow({ span, start, end }: { span: SessionToolSpan; start: number; end: number }) {
  const { locale, t, formatDateTime } = useI18n();
  const spanMs = Math.max(1, end - start);
  const left = Math.min(100, (span.start - start) * 100 / spanMs);
  const width = span.end === undefined ? 0 : (span.end - span.start) * 100 / spanMs;
  const formatTime = (n: number) => formatDateTime(n, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return <details className="session-trace__row" data-error={span.error}>
    <summary>
      <span className="session-trace__name"><span aria-hidden="true">›</span><b title={span.name}>{span.name}</b></span>
      <span className="session-trace__track" aria-hidden="true">
        <i data-timed={span.end !== undefined} style={{ left: `min(${left}%, calc(100% - 3px))`, width: `${width}%` }} />
      </span>
      <span className="session-trace__duration">{span.end === undefined ? t("insight.untimed") : duration(span.end - span.start, locale)}</span>
    </summary>
    <div className="session-trace__evidence">
      <div><strong>{t("insight.call")} · {formatTime(span.start)}</strong><pre>{span.input || span.name}</pre></div>
      {span.end !== undefined && <div><strong>{t("insight.return")} · {formatTime(span.end)}</strong>
        {span.output && <pre>{span.output}</pre>}
      </div>}
      {span.error && <span className="session-trace__error">{t("insight.error")}</span>}
    </div>
  </details>;
}

function percentText(ratio: number | null, locale: ResolvedLocale) {
  return ratio === null ? "—" : new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(ratio);
}

function usd(amount: number, locale: ResolvedLocale) {
  return formatUsageCost(amount, { locale, currency: "USD" });
}

type TurnSelection = { turn?: SessionAnalysisTurn; turnIndex: number; select: (id: string) => void };

function TurnFacts({ turn }: { turn: SessionAnalysisTurn }) {
  const { locale, t } = useI18n();
  const latency = turnLatency(turn);
  const g = turn.trace.generations;
  const facts: [string | undefined, string, boolean?][] = [
    [t("insight.latency"), latency === null ? "—" : duration(latency, locale)],
    [t("insight.firstResponse"), turn.firstResponseMs === undefined ? "—" : duration(turn.firstResponseMs, locale)],
    [t("insight.generations"), g.requests.toLocaleString(locale)],
    ["Token", g.requests ? formatUsageTokens(g.tokens, locale) : "—"],
    [t("tokenStats.estimatedCost"), g.requests ? usd(g.cost, locale) : "—"],
    [t("insight.calls"), turn.trace.calls.toLocaleString(locale)],
    [t("insight.errors"), turn.trace.errors.toLocaleString(locale), turn.trace.errors > 0],
  ];
  return <div className="session-turn__detail">
    <div className="session-turn__excerpts">
      <p><strong>{t("insight.prompt")}</strong>{turn.prompt}</p>
      {turn.reply && <p><strong>{t("insight.reply")}</strong>{turn.reply}</p>}
    </div>
    <dl className="session-turn__facts">{facts.map(([label, value, alert], index) => <div key={index} data-alert={alert || undefined}>
      <dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {g.models.length > 0 && <small className="session-turn__models">{t("tokenStats.model")} · {g.models.join(" · ")}</small>}
  </div>;
}

function TurnsSection({ activity, selection }: { activity: SessionActivityAnalysis; selection: TurnSelection }) {
  const { locale, t } = useI18n();
  const [metric, setMetric] = useState<TurnMetric>("latency");
  const { turn, turnIndex, select } = selection;
  const lastIndex = activity.turns.length - 1;
  const showTurn = (index: number) => select(activity.turns[index]?.id ?? "");
  const overview = summarizeTurns(activity, metric);
  const format = (value: number) => metric === "latency" ? duration(value, locale)
    : metric === "tokens" ? formatUsageTokens(value, locale) : usd(value, locale);
  if (activity.turnCount === 0) return null;
  const stats = [
    overview.p50LatencyMs !== null && t("insight.p50Latency", { value: duration(overview.p50LatencyMs, locale) }),
    overview.p95LatencyMs !== null && t("insight.p95Latency", { value: duration(overview.p95LatencyMs, locale) }),
    overview.medianFirstResponseMs !== null && t("insight.medianFirstResponse", { value: duration(overview.medianFirstResponseMs, locale) }),
    overview.errorTurns > 0 && t("insight.errorTurns", { n: overview.errorTurns }),
  ].filter(Boolean);
  return <section className="session-insight__section" aria-label={t("insight.turns")}>
    <div className="session-insight__section-head">
      <h3>{t("insight.turns")}</h3>
      <div className="session-turn-picker">
        <button type="button" className="insight-step" aria-label={t("insight.olderTurn")} title={t("insight.olderTurn")}
          disabled={lastIndex < 0 || turnIndex === 0} onClick={() => showTurn(turn ? turnIndex - 1 : lastIndex)}>‹</button>
        <select className="session-insight__select" aria-label={t("insight.turnFilter")} value={turn?.id ?? ""}
          onChange={(event) => select(event.target.value)}>
          <option value="">{t("insight.allTurns", { count: activity.turnCount })}</option>
          {[...activity.turns].reverse().map((item) => <option key={item.id} value={item.id}>
            {t("insight.turn", { n: item.number })} · {item.prompt.replace(/\s+/g, " ").slice(0, 55)}
          </option>)}
        </select>
        <button type="button" className="insight-step" aria-label={t("insight.newerTurn")} title={t("insight.newerTurn")}
          disabled={!turn} onClick={() => showTurn(turnIndex < lastIndex ? turnIndex + 1 : -1)}>›</button>
      </div>
    </div>
    {activity.turnCount > activity.turns.length && <small>{t("insight.recentTurns", { n: activity.turns.length })}</small>}
    {activity.turns.length > 1 && <div className="session-turns">
      <div className="session-trace__controls">
        <span>{stats.join("  ·  ") || t("insight.turnHint")}</span>
        <div className="insight-switch" role="group" aria-label={t("insight.turnMetric")}>
          {TURN_METRICS.map((key) => <button key={key} type="button" aria-pressed={metric === key}
            onClick={() => setMetric(key)}>{t(`insight.metric.${key}`)}</button>)}
        </div>
      </div>
      <div className="session-turns__chart" role="group" aria-label={t("insight.turnChart")}>
        {activity.turns.map((item) => {
          const value = turnMetricValue(item, metric);
          const label = `${t("insight.turn", { n: item.number })} · ${format(value)}`;
          return <button key={item.id} type="button" className="session-turns__bar" aria-pressed={turn?.id === item.id}
            data-error={item.trace.errors > 0 || undefined} aria-label={label}
            title={`${label}\n${item.prompt.replace(/\s+/g, " ").slice(0, 80)}`}
            onClick={() => select(turn?.id === item.id ? "" : item.id)}>
            <i style={{ height: overview.max > 0 && value > 0 ? `max(2px, ${(value / overview.max) * 100}%)` : "0" }} />
          </button>;
        })}
      </div>
      <div className="session-turns__axis" aria-hidden="true">
        <span>{t("insight.turn", { n: activity.turns[0].number })}</span>
        <span>{t("insight.peak", { value: format(overview.max) })}</span>
        <span>{t("insight.turn", { n: activity.turns[lastIndex].number })}</span>
      </div>
    </div>}
    {turn && <TurnFacts turn={turn} />}
  </section>;
}

function TraceSection({ activity, turn }: { activity: SessionActivityAnalysis; turn?: SessionAnalysisTurn }) {
  const { locale, t, formatDateTime } = useI18n();
  const [sort, setSort] = useState<"longest" | "recent">("longest");
  const trace = turn?.trace ?? activity.trace;
  const mode = trace.timed ? sort : "recent";
  const rows = trace[mode];
  const signal = activity.lastSignal;
  return <section className="session-insight__section" aria-label={t("insight.trace")}>
    <div className="session-insight__section-head">
      <h3>{t("insight.trace")}</h3>
      {turn && <small>{t("insight.turn", { n: turn.number })}</small>}
    </div>
    {trace.calls > 0 && trace.start !== null && trace.end !== null ? <>
      <div className="session-trace__controls">
        <span>{t("insight.timingCoverage", { timed: trace.timed, count: trace.calls })}</span>
        {trace.timed > 0 && trace.calls > 1 && <div className="insight-switch" role="group" aria-label={t("insight.order")}>
          {(["longest", "recent"] as const).map((key) => <button key={key} type="button" aria-pressed={mode === key}
            onClick={() => setSort(key)}>{t(`insight.${key}`)}</button>)}
        </div>}
      </div>
      <div className="session-trace__chart">
        <div className="session-trace__axis" aria-hidden="true"><span>{t("insight.axisStart")}</span>
          <span>+{duration(trace.end - trace.start, locale)}</span></div>
        {rows.map((span) => <ToolRow key={span.id} span={span} start={trace.start!} end={trace.end!} />)}
      </div>
      {rows.length < (mode === "longest" ? trace.timed : trace.calls) && <small>{t("insight.shown", { n: rows.length })}</small>}
    </> : <p className="session-insight__empty">{t(turn ? "insight.noTurnTools" : "insight.noTools")}</p>}
    {!turn && signal && <div className="session-insight__signal" data-tone={signal.tone}>
      <strong>{t(signal.tone === "error" ? "insight.errorSignal" : "insight.waitSignal")}</strong>
      <time>{formatDateTime(signal.timestamp, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</time>
      {signal.text && <span>{signal.text}</span>}
    </div>}
  </section>;
}

function ToolStatsSection({ trace }: { trace: SessionTraceScope }) {
  const { locale, t } = useI18n();
  if (!trace.tools.length) return null;
  const busiest = Math.max(...trace.tools.map((tool) => tool.totalMs), 1);
  const ms = (value: number | null) => value === null ? "—" : duration(value, locale);
  return <section className="session-insight__section" aria-label={t("insight.toolStats")}>
    <div className="session-insight__section-head"><h3>{t("insight.toolStats")}</h3>
      <small>{t("insight.errorRateSummary", { rate: percentText(errorRate(trace.errors, trace.calls), locale) })}</small></div>
    <table className="session-tools">
      <thead><tr><th scope="col">{t("insight.tool")}</th><th scope="col">{t("insight.callCount")}</th>
        <th scope="col">{t("insight.errorRate")}</th><th scope="col" className="session-tools__p50">P50</th>
        <th scope="col">P95</th><th scope="col">{t("insight.totalTime")}</th></tr></thead>
      <tbody>{trace.tools.map((tool) => <tr key={tool.name} data-error={tool.errors > 0 || undefined}>
        <th scope="row" title={tool.name}>{tool.name}</th>
        <td>{tool.calls.toLocaleString(locale)}</td>
        <td className="session-tools__errors">{tool.errors ? percentText(errorRate(tool.errors, tool.calls), locale) : "—"}</td>
        <td className="session-tools__p50">{ms(tool.p50Ms)}</td>
        <td>{ms(tool.p95Ms)}</td>
        <td><span className="session-tools__total">{tool.timed ? duration(tool.totalMs, locale) : t("insight.untimed")}
          <i aria-hidden="true"><i style={{ width: `${(tool.totalMs / busiest) * 100}%` }} /></i></span></td>
      </tr>)}</tbody>
    </table>
  </section>;
}

function UsageSection({ usage }: { usage: AnalysisUsage }) {
  const { locale, t } = useI18n();
  return <section className="session-insight__section" aria-label={t("insight.composition")}>
    <div className="session-insight__section-head"><h3>{t("insight.composition")}</h3>
      {usage.source && <small>{usage.source === "live" ? t("insight.live") : t("insight.history", { n: usage.requests! })}</small>}
    </div>
    {usage.parts.length > 0 ? <>
      {usage.total !== null && usage.total > 0 && <div className="session-usage__bar" aria-hidden="true">
        {usage.parts.filter((part) => part.value > 0).map((part) => <i key={part.key} data-part={part.key}
          style={{ flexGrow: part.value }} />)}
      </div>}
      <dl className="session-usage__key">{usage.parts.map((part) => <div key={part.key}>
        <dt><i data-part={part.key} />{t(`insight.part.${part.key}`)}</dt>
        <dd title={part.value.toLocaleString(locale)}>{formatUsageTokens(part.value, locale)}</dd>
      </div>)}</dl>
    </> : <p className="session-insight__empty">{t(usage.total === null ? "insight.noUsage" : "insight.noParts")}</p>}
    {usage.byModel.length > 1 ? <details className="session-models">
      <summary><span aria-hidden="true">›</span>{t("insight.models")}
        <small>{usage.models.join(" / ")}</small></summary>
      <table><thead><tr><th scope="col">{t("tokenStats.model")}</th><th scope="col">Token</th>
        <th scope="col">{t("tokenStats.requests")}</th><th scope="col">{t("tokenStats.estimatedCost")}</th></tr></thead>
        <tbody>{usage.byModel.map((model) => <tr key={model.name}>
          <th scope="row">{model.name === "unknown" ? t("insight.unknownModel") : model.name}</th>
          <td title={model.tokens.toLocaleString(locale)}>{formatUsageTokens(model.tokens, locale)}</td>
          <td>{model.requests.toLocaleString(locale)}</td>
          <td>{model.estimatedCost === undefined ? "—" : formatUsageCost(model.estimatedCost, { locale, currency: "USD" })}</td>
        </tr>)}</tbody></table>
    </details> : usage.models.length > 0 && <small className="session-usage__models">{t("tokenStats.model")} · {usage.models[0]}</small>}
  </section>;
}

function SessionMetrics({ reading }: { reading: Reading }) {
  const { locale, t } = useI18n();
  const { activity, usage } = reading;
  const cost = usage.cost;
  const overview = summarizeTurns(activity, "latency");
  const g = activity.trace.generations;
  const requests = g.requests || usage.requests || 0;
  const cells: { key: string; label?: string; value: string; note?: string | false; alert?: boolean; title?: string }[] = [
    { key: "span", label: t("insight.span"), value: reading.firstAt !== null && reading.lastAt !== null && reading.lastAt > reading.firstAt
      ? duration(reading.lastAt - reading.firstAt, locale) : "—" },
    { key: "turns", label: t("insight.turns"), value: activity.turnCount ? activity.turnCount.toLocaleString(locale) : "—",
      note: overview.p50LatencyMs !== null && t("insight.p50Latency", { value: duration(overview.p50LatencyMs, locale) }) },
    { key: "generations", label: t("insight.generations"), value: requests ? requests.toLocaleString(locale) : "—",
      note: usage.models.length > 0 && t("insight.modelCount", { n: usage.models.length }) },
    { key: "calls", label: t("insight.calls"), value: activity.trace.start === null ? "—" : activity.trace.calls.toLocaleString(locale),
      note: activity.trace.errors > 0 && t("insight.errorCount", { n: activity.trace.errors }), alert: activity.trace.errors > 0 },
    { key: "tokens", label: t("tokenStats.totalTokens"), value: usage.total === null ? "—" : formatUsageTokens(usage.total, locale),
      title: usage.total?.toLocaleString(locale) },
    { key: "cost", label: t(cost?.kind === "reported" ? "insight.reported" : "tokenStats.estimatedCost"),
      value: cost ? formatUsageCost(cost.amount, { locale, currency: cost.currency ?? (cost.kind === "estimated" ? "USD" : undefined) }) : "—",
      note: g.unpriced > 0 && t("insight.unpricedRequests", { n: g.unpriced }) },
  ];
  return <dl className="session-insight__metrics">{cells.map((cell) => <div key={cell.key} data-alert={cell.alert || undefined}>
    <dt>{cell.label}</dt><dd title={cell.title}>{cell.value}</dd>{cell.note && <small>{cell.note}</small>}
  </div>)}</dl>;
}

export function SessionAnalysisDialog({ target, onClose }: { target: AnalysisTarget; onClose: () => void }) {
  const { t, formatDateTime } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [reading, setReading] = useState<Reading | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [version, setVersion] = useState(0);
  const [turnId, setTurnId] = useState("");
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => { dialog.close(); };
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(false);
    void Promise.all([window.codepal.getSessionActivityAnalysis(target.sessionId), window.codepal.getSessionTokenUsage(target.sessionId)])
      .then(([activity, data]) => {
        if (!active) return;
        const times = data.persisted.flatMap((row) => [row.firstSeenAt, row.lastSeenAt]);
        if (activity.trace.start !== null) times.push(activity.trace.start);
        if (activity.trace.end !== null) times.push(activity.trace.end);
        setReading({ activity, usage: sessionAnalysisUsage(data), firstAt: times.length ? Math.min(...times) : null,
          lastAt: times.length ? Math.max(...times) : null });
      }).catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [target.sessionId, version]);

  const meta = [toolDisplay(target.agent).label, target.projectName,
    reading?.firstAt != null ? formatDateTime(reading.firstAt, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : null].filter(Boolean);
  const turns = reading?.activity.turns ?? [];
  const turnIndex = turns.findIndex((item) => item.id === turnId);
  const selection: TurnSelection = { turn: turnIndex >= 0 ? turns[turnIndex] : undefined, turnIndex, select: setTurnId };
  return <dialog ref={ref} className="session-insight" aria-labelledby={titleId}
    onClose={(e) => { if (!e.currentTarget.open) onClose(); }}
    onCancel={(e) => { e.preventDefault(); onClose(); }}
    onClick={(e) => {
      if (e.target !== ref.current) return;
      const box = e.currentTarget.getBoundingClientRect();
      if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) onClose();
    }}>
    <header className="session-insight__head">
      <div className="session-insight__top"><span>{t("insight.title")} · {t("insight.scope")}</span>
        <div><button type="button" className="insight-text-button" disabled={loading} onClick={() => setVersion((n) => n + 1)}>{t("integration.refresh")}</button>
          <button type="button" className="insight-close" aria-label={t("insight.close")} onClick={onClose} autoFocus>×</button></div>
      </div>
      <h2 id={titleId}>{sessionAnalysisTitle(reading?.activity.title, target.title)}</h2>
      <p className="session-insight__meta">{meta.join("  ·  ")}</p>
    </header>
    <div className="session-insight__body">
      {error && <p role="status" className="session-insight__empty">{t("insight.readError")}</p>}
      {!reading && loading && <p role="status" className="session-insight__empty">{t("insight.loading")}</p>}
      {reading && <>
        <SessionMetrics reading={reading} />
        <TurnsSection activity={reading.activity} selection={selection} />
        <TraceSection activity={reading.activity} turn={selection.turn} />
        <ToolStatsSection trace={selection.turn?.trace ?? reading.activity.trace} />
        <UsageSection usage={reading.usage} />
      </>}
    </div>
  </dialog>;
}
