import { useEffect, useId, useLayoutEffect, useState, useRef } from "react";
import type { SessionActivityAnalysis, SessionToolSpan } from "../../shared/sessionAnalysisTypes";
import type { ResolvedLocale } from "../../shared/i18nTypes";
import { formatSessionDuration } from "../../shared/sessionTiming";
import { toolDisplay } from "../agentDisplay";
import { sessionAnalysisTitle } from "../sessionRows";
import { useI18n } from "../i18n";
import { sessionAnalysisUsage, type AnalysisUsage } from "../sessionAnalysisUsage";
import { formatUsageCost, formatUsageTokens } from "../usageFormat";
import "./SessionAnalysis.css";

export type AnalysisTarget = { sessionId: string; title: string; agent: string; projectName?: string | null };

type Reading = { activity: SessionActivityAnalysis; usage: AnalysisUsage; firstAt: number | null; lastAt: number | null };

function duration(ms: number, locale: ResolvedLocale) {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 10000) return new Intl.NumberFormat(locale, { maximumFractionDigits: 1, style: "unit", unit: "second", unitDisplay: "narrow" }).format(ms / 1000);
  return formatSessionDuration(ms, locale, { includeSeconds: true });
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

function TraceSection({ activity }: { activity: SessionActivityAnalysis }) {
  const { locale, t, formatDateTime } = useI18n();
  const [turnId, setTurnId] = useState("");
  const [sort, setSort] = useState<"longest" | "recent">("longest");
  const turnIndex = activity.turns.findIndex((item) => item.id === turnId);
  const turn = turnIndex >= 0 ? activity.turns[turnIndex] : undefined;
  const lastIndex = activity.turns.length - 1;
  const showTurn = (index: number) => setTurnId(activity.turns[index]?.id ?? "");
  const trace = turn?.trace ?? activity.trace;
  const mode = trace.timed ? sort : "recent";
  const rows = trace[mode];
  const signal = activity.lastSignal;
  return <section className="session-insight__section" aria-label={t("insight.trace")}>
    <div className="session-insight__section-head">
      <h3>{t("insight.trace")}</h3>
      {activity.turnCount > 0 && <div className="session-turn-picker">
        <button type="button" className="insight-step" aria-label={t("insight.olderTurn")} title={t("insight.olderTurn")}
          disabled={lastIndex < 0 || turnIndex === 0} onClick={() => showTurn(turn ? turnIndex - 1 : lastIndex)}>‹</button>
        <select className="session-insight__select" aria-label={t("insight.turnFilter")} value={turn?.id ?? ""}
          onChange={(event) => setTurnId(event.target.value)}>
          <option value="">{t("insight.allTurns", { count: activity.turnCount })}</option>
          {[...activity.turns].reverse().map((item) => <option key={item.id} value={item.id}>
            {t("insight.turn", { n: item.number })} · {item.prompt.replace(/\s+/g, " ").slice(0, 55)}
          </option>)}
        </select>
        <button type="button" className="insight-step" aria-label={t("insight.newerTurn")} title={t("insight.newerTurn")}
          disabled={!turn} onClick={() => showTurn(turnIndex < lastIndex ? turnIndex + 1 : -1)}>›</button>
      </div>}
    </div>
    {activity.turnCount > activity.turns.length && <small>{t("insight.recentTurns", { n: activity.turns.length })}</small>}
    {turn && <div className="session-turn__excerpts">
      <p><strong>{t("insight.prompt")}</strong>{turn.prompt}</p>
      {turn.reply && <p><strong>{t("insight.reply")}</strong>{turn.reply}</p>}
    </div>}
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

export function SessionAnalysisDialog({ target, onClose }: { target: AnalysisTarget; onClose: () => void }) {
  const { locale, t, formatDateTime } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [reading, setReading] = useState<Reading | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [version, setVersion] = useState(0);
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
  const cost = reading?.usage.cost;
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
        <dl className="session-insight__metrics">
          <div><dt>{t("insight.span")}</dt><dd>{reading.firstAt !== null && reading.lastAt !== null && reading.lastAt > reading.firstAt
            ? duration(reading.lastAt - reading.firstAt, locale) : "—"}</dd></div>
          <div><dt>{t("insight.calls")}</dt><dd>{reading.activity.trace.start === null ? "—" : reading.activity.trace.calls.toLocaleString(locale)}</dd></div>
          <div><dt>{t("tokenStats.totalTokens")}</dt><dd title={reading.usage.total?.toLocaleString(locale)}>{reading.usage.total === null ? "—" : formatUsageTokens(reading.usage.total, locale)}</dd></div>
          <div><dt>{t(cost?.kind === "reported" ? "insight.reported" : "tokenStats.estimatedCost")}</dt>
            <dd>{cost ? formatUsageCost(cost.amount, { locale, currency: cost.currency ?? (cost.kind === "estimated" ? "USD" : undefined) }) : "—"}</dd></div>
        </dl>
        <TraceSection activity={reading.activity} />
        <UsageSection usage={reading.usage} />
      </>}
    </div>
  </dialog>;
}
