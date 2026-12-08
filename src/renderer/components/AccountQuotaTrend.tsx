import { useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent } from "react";
import {
  ACCOUNT_QUOTA_PROVIDERS, QUOTA_PROVIDER_NAMES,
  type AccountQuotaHistory, type AccountQuotaProvider, type AccountQuotaSample,
} from "../../shared/accountQuotaTypes";
import { useI18n } from "../i18n";

export type QuotaTrendRange = "24h" | "7d" | "30d";
export const QUOTA_TREND_RANGES: readonly QuotaTrendRange[] = ["24h", "7d", "30d"];
export type QuotaTrendSelection = AccountQuotaProvider | "all";
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const RANGE_MS: Record<QuotaTrendRange, number> = { "24h": DAY_MS, "7d": 7 * DAY_MS, "30d": 30 * DAY_MS };
export const QUOTA_TREND_GAP_MS = 3 * HOUR_MS;
const BEIJING_OFFSET_MS = 8 * HOUR_MS;
export const BEIJING_TIME_ZONE = "Asia/Shanghai";
const RANGE_DAYS: Record<QuotaTrendRange, number> = { "24h": 1, "7d": 7, "30d": 30 };

/** Midnight in Beijing time (UTC+8, no daylight saving) of the day containing `ms`. */
export function beijingDayStart(ms: number): number {
  return Math.floor((ms + BEIJING_OFFSET_MS) / DAY_MS) * DAY_MS - BEIJING_OFFSET_MS;
}

export type QuotaTrendWindow = { startMs: number; endMs: number; nowMs: number; calendar: boolean };

/**
 * The plotted window. Calendar windows follow Beijing days: "24h" is today from 00:00,
 * "7d"/"30d" end with today, and the axis runs to the coming midnight while lines stop at now.
 */
export function quotaTrendWindow(range: QuotaTrendRange, nowMs: number, calendar: boolean): QuotaTrendWindow {
  if (!calendar) return { startMs: nowMs - RANGE_MS[range], endMs: nowMs, nowMs, calendar };
  const today = beijingDayStart(nowMs);
  return { startMs: today - (RANGE_DAYS[range] - 1) * DAY_MS, endMs: today + DAY_MS, nowMs, calendar };
}
const SERIES_COLORS = 6;
const LINE_STYLES = 3;
const HEIGHT = 190;
const PAD = { left: 40, right: 14, top: 12, bottom: 24 };

export type QuotaTrendPoint = { t: number; v: number };
export type QuotaTrendSeries = {
  key: string;
  provider: AccountQuotaProvider;
  label: string;
  colorIndex: number;
  lineStyle: number;
  segments: QuotaTrendPoint[][];
  latest: QuotaTrendPoint;
};

function shortWindowLabel(provider: AccountQuotaProvider, label: string): string {
  const prefix = `${QUOTA_PROVIDER_NAMES[provider]} · `;
  return label.startsWith(prefix) && label.length > prefix.length ? label.slice(prefix.length) : label;
}

/**
 * Groups samples into per-window lines, breaking where CodePal was not watching.
 * With "all", each provider keeps one colour and its windows differ by line style.
 */
export function buildQuotaTrendSeries(
  samples: AccountQuotaSample[],
  selection: QuotaTrendSelection,
  options: {
    startMs: number;
    endMs: number;
    windowOrder?: Partial<Record<AccountQuotaProvider, string[]>>;
    gapMs?: number;
  },
): QuotaTrendSeries[] {
  const gapMs = options.gapMs ?? QUOTA_TREND_GAP_MS;
  const all = selection === "all";
  const groups = new Map<string, { provider: AccountQuotaProvider; windowId: string; rows: AccountQuotaSample[] }>();
  for (const sample of samples) {
    if (!all && sample.provider !== selection) continue;
    if (sample.sampledAt < options.startMs || sample.sampledAt > options.endMs) continue;
    const key = `${sample.provider}:${sample.windowId}`;
    const group = groups.get(key) ?? { provider: sample.provider, windowId: sample.windowId, rows: [] };
    group.rows.push(sample);
    groups.set(key, group);
  }
  const providerRank = (provider: AccountQuotaProvider) => ACCOUNT_QUOTA_PROVIDERS.indexOf(provider);
  const windowRank = (provider: AccountQuotaProvider, id: string) => {
    const order = options.windowOrder?.[provider] ?? [];
    return order.includes(id) ? order.indexOf(id) : order.length;
  };
  const perProvider = new Map<AccountQuotaProvider, number>();
  return [...groups.values()]
    .sort((a, b) => providerRank(a.provider) - providerRank(b.provider)
      || windowRank(a.provider, a.windowId) - windowRank(b.provider, b.windowId)
      || a.windowId.localeCompare(b.windowId))
    .map(({ provider, windowId, rows }, index) => {
      const providerIndex = perProvider.get(provider) ?? 0;
      perProvider.set(provider, providerIndex + 1);
      const sorted = [...rows].sort((a, b) => a.sampledAt - b.sampledAt);
      const segments: QuotaTrendPoint[][] = [];
      let previous: number | undefined;
      for (const row of sorted) {
        const point = { t: row.sampledAt, v: row.remainingPercent };
        if (previous === undefined || point.t - previous > gapMs) segments.push([point]);
        else segments[segments.length - 1].push(point);
        previous = point.t;
      }
      const last = sorted[sorted.length - 1];
      return {
        key: all ? `${provider}:${windowId}` : windowId,
        provider,
        label: all ? shortWindowLabel(provider, last.label) : last.label,
        colorIndex: (all ? providerRank(provider) : index) % SERIES_COLORS,
        lineStyle: all ? providerIndex % LINE_STYLES : 0,
        segments,
        latest: { t: last.sampledAt, v: last.remainingPercent },
      };
    });
}

function groupByProvider(series: QuotaTrendSeries[]): [AccountQuotaProvider, QuotaTrendSeries[]][] {
  const groups = new Map<AccountQuotaProvider, QuotaTrendSeries[]>();
  for (const row of series) groups.set(row.provider, [...(groups.get(row.provider) ?? []), row]);
  return [...groups.entries()];
}

function SeriesSwatch({ row }: { row: QuotaTrendSeries }) {
  return (
    <svg className={`quota-trend__swatch quota-trend__series--${row.colorIndex} quota-trend__style--${row.lineStyle}`}
      width={18} height={6} aria-hidden="true">
      <line className="quota-trend__line" x1={2} x2={16} y1={3} y2={3} />
    </svg>
  );
}

/** Value shown at time `t`: the last reading in the segment covering it, if any. */
export function quotaValueAt(series: QuotaTrendSeries, t: number, endMs: number, gapMs = QUOTA_TREND_GAP_MS): number | undefined {
  for (const segment of series.segments) {
    const lastPoint = segment[segment.length - 1];
    const segmentEnd = endMs - lastPoint.t <= gapMs && segment === series.segments[series.segments.length - 1] ? endMs : lastPoint.t;
    if (t < segment[0].t || t > segmentEnd) continue;
    let value = segment[0].v;
    for (const point of segment) {
      if (point.t > t) break;
      value = point.v;
    }
    return value;
  }
  return undefined;
}

export function timeTicks(startMs: number, endMs: number, range: QuotaTrendRange, calendar = false): number[] {
  if (calendar) {
    const step = range === "24h" ? 6 * HOUR_MS : range === "7d" ? DAY_MS : 5 * DAY_MS;
    const ticks: number[] = [];
    for (let tick = startMs; tick <= endMs; tick += step) ticks.push(tick);
    return range === "24h" ? ticks : ticks.filter((tick) => tick < endMs);
  }
  const ticks: number[] = [];
  const cursor = new Date(startMs);
  if (range === "24h") {
    cursor.setMinutes(0, 0, 0);
    cursor.setHours(Math.ceil(cursor.getHours() / 6) * 6);
    for (; cursor.getTime() <= endMs; cursor.setHours(cursor.getHours() + 6)) ticks.push(cursor.getTime());
  } else {
    cursor.setHours(24, 0, 0, 0);
    const step = range === "7d" ? 1 : 5;
    for (; cursor.getTime() <= endMs; cursor.setDate(cursor.getDate() + step)) ticks.push(cursor.getTime());
  }
  return ticks.filter((tick) => tick >= startMs);
}

export function AccountQuotaTrend({
  refreshKey,
  windowOrder,
}: {
  refreshKey: string;
  windowOrder: Partial<Record<AccountQuotaProvider, string[]>>;
}) {
  const { locale, formatDateTime } = useI18n();
  const zh = locale.startsWith("zh");
  const api = typeof window !== "undefined" ? window.codepal : undefined;
  const [range, setRange] = useState<QuotaTrendRange>("24h");
  const [selection, setSelection] = useState<QuotaTrendSelection>("all");
  const [history, setHistory] = useState<AccountQuotaHistory | null>(null);
  const [failed, setFailed] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [hoverT, setHoverT] = useState<number | null>(null);
  const [width, setWidth] = useState(560);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!api?.getAccountQuotaHistory) return;
    let active = true;
    const now = Date.now();
    void api.getAccountQuotaHistory(now - RANGE_MS["30d"], now)
      .then((result) => { if (active) { setHistory(result); setNowMs(now); setFailed(false); } })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [api, refreshKey]);

  useEffect(() => {
    const element = wrapRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(260, entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [history]);

  const samples = history?.samples ?? [];
  const { startMs, endMs } = quotaTrendWindow(range, nowMs, zh);
  const timeZone = zh ? BEIJING_TIME_ZONE : undefined;
  const series = useMemo(
    () => buildQuotaTrendSeries(samples, selection, { startMs, endMs: nowMs, windowOrder }),
    [samples, selection, startMs, nowMs, windowOrder],
  );
  const showProviders = selection === "all";

  if (!api?.getAccountQuotaHistory) return null;

  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const x = (t: number) => PAD.left + ((t - startMs) / (endMs - startMs)) * plotW;
  const y = (v: number) => PAD.top + (1 - v / 100) * plotH;
  const linePath = (segment: QuotaTrendPoint[], extendTo?: number) => {
    let path = `M ${x(segment[0].t).toFixed(1)} ${y(segment[0].v).toFixed(1)}`;
    for (const point of segment.slice(1)) path += ` H ${x(point.t).toFixed(1)} V ${y(point.v).toFixed(1)}`;
    if (extendTo !== undefined) path += ` H ${x(extendTo).toFixed(1)}`;
    return path;
  };
  const tickFormat = (t: number) => zh && range === "24h" && t === endMs ? "24:00"
    : formatDateTime(t, range === "24h" ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone } : { month: "numeric", day: "numeric", timeZone });
  const percent = (v: number) => `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(v)}%`;
  const hoverValues = hoverT === null ? [] : series
    .map((row) => ({ row, value: quotaValueAt(row, hoverT, nowMs) }))
    .filter((item): item is { row: QuotaTrendSeries; value: number } => item.value !== undefined);

  function handleMove(event: MouseEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - box.left - PAD.left) / plotW;
    setHoverT(ratio < 0 || ratio > 1 ? null : Math.min(nowMs, startMs + ratio * (endMs - startMs)));
  }

  const rangeLabel = (value: QuotaTrendRange) => (value === "24h" ? (zh ? "今天" : "24h") : value === "7d" ? (zh ? "7 天" : "7d") : (zh ? "30 天" : "30d"));
  const selectionLabel = (value: QuotaTrendSelection) => (value === "all" ? (zh ? "全部" : "All") : QUOTA_PROVIDER_NAMES[value]);
  const hoverGroups = groupByProvider(hoverValues.map(({ row }) => row));
  const hoverValueOf = new Map(hoverValues.map(({ row, value }) => [row.key, value]));
  const emptyMessage = history && !history.enabled
    ? (zh ? "开启「本地历史」后才会记录额度趋势。" : "Turn on local history to record quota trends.")
    : (zh ? "这段时间还没有记录。CodePal 每次读到额度都会记一笔；固定到菜单栏的额度会按刷新间隔在后台持续记录。"
      : "No readings in this range yet. CodePal records every quota read; pinned quotas keep recording in the background.");

  return (
    <section className="quota-trend" aria-labelledby="quota-trend-title">
      <div className="quota-trend__header">
        <div>
          <h4 id="quota-trend-title">{zh ? "额度趋势" : "Quota trend"}</h4>
          <p>{zh ? "剩余百分比随时间的变化，跳回高位表示额度已重置。按北京时间自然日统计。" : "Remaining allowance over time. A jump back up means the quota reset."}</p>
        </div>
        <div className="quota-trend__controls">
          <div className="analytics-page__segmented" role="group" aria-label={zh ? "额度来源" : "Quota provider"}>
            {(["all", ...ACCOUNT_QUOTA_PROVIDERS] as QuotaTrendSelection[]).map((id) => (
              <button key={id} type="button" aria-pressed={selection === id}
                className={`analytics-page__segment ${selection === id ? "analytics-page__segment--active" : ""}`}
                onClick={() => { setSelection(id); setHoverT(null); }}>
                {selectionLabel(id)}
              </button>
            ))}
          </div>
          <div className="analytics-page__segmented" role="group" aria-label={zh ? "时间范围" : "Time range"}>
            {QUOTA_TREND_RANGES.map((value) => (
              <button key={value} type="button" aria-pressed={range === value}
                className={`analytics-page__segment ${range === value ? "analytics-page__segment--active" : ""}`}
                onClick={() => { setRange(value); setHoverT(null); }}>
                {rangeLabel(value)}
              </button>
            ))}
          </div>
        </div>
      </div>
      {failed ? <small role="status">{zh ? "暂时无法读取额度趋势。" : "Quota trend is currently unavailable."}</small> : null}
      {series.length === 0 ? (
        <p className="quota-trend__empty">{emptyMessage}</p>
      ) : (
        <>
          <div ref={wrapRef} className="quota-trend__chart">
            <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="img"
              aria-label={series.map((row) => `${showProviders ? `${QUOTA_PROVIDER_NAMES[row.provider]} ` : ""}${row.label} ${percent(row.latest.v)}`).join(", ")}
              onMouseMove={handleMove} onMouseLeave={() => setHoverT(null)}>
              {[0, 25, 50, 75, 100].map((value) => (
                <g key={value}>
                  <line className="quota-trend__grid" x1={PAD.left} x2={width - PAD.right} y1={y(value)} y2={y(value)} />
                  <text className="quota-trend__axis" x={PAD.left - 8} y={y(value) + 4} textAnchor="end">{value}%</text>
                </g>
              ))}
              {timeTicks(startMs, endMs, range, zh).map((tick, index, ticks) => (
                <text key={tick} className="quota-trend__axis" x={x(tick)} y={HEIGHT - 6}
                  textAnchor={zh && index === 0 ? "start" : zh && range === "24h" && index === ticks.length - 1 ? "end" : "middle"}>
                  {tickFormat(tick)}
                </text>
              ))}
              {nowMs < endMs ? (
                <line className="quota-trend__now" x1={x(nowMs)} x2={x(nowMs)} y1={PAD.top} y2={PAD.top + plotH} />
              ) : null}
              {series.map((row) => row.segments.map((segment, index) => {
                const isLast = index === row.segments.length - 1;
                const lastPoint = segment[segment.length - 1];
                const extend = isLast && nowMs - lastPoint.t <= QUOTA_TREND_GAP_MS ? nowMs : undefined;
                return (
                  <g key={`${row.key}:${segment[0].t}`}
                    className={`quota-trend__series quota-trend__series--${row.colorIndex} quota-trend__style--${row.lineStyle}`}>
                    <path className="quota-trend__line" d={linePath(segment, extend)} />
                    {segment.length === 1 && extend === undefined
                      ? <circle className="quota-trend__dot" cx={x(segment[0].t)} cy={y(segment[0].v)} r={2.5} /> : null}
                  </g>
                );
              }))}
              {hoverT !== null ? (
                <g>
                  <line className="quota-trend__cursor" x1={x(hoverT)} x2={x(hoverT)} y1={PAD.top} y2={PAD.top + plotH} />
                  {hoverValues.map(({ row, value }) => (
                    <circle key={row.key} className={`quota-trend__hover-dot quota-trend__series--${row.colorIndex}`} cx={x(hoverT)} cy={y(value)} r={3.5} />
                  ))}
                </g>
              ) : null}
            </svg>
            {hoverT !== null && hoverValues.length > 0 ? (
              <div className={`quota-trend__tooltip ${showProviders ? "quota-trend__tooltip--wide" : ""}`} role="status"
                style={{ left: x(hoverT) > width / 2 ? Math.max(x(hoverT) - (showProviders ? 262 : 190), 0) : x(hoverT) + 12 }}>
                <strong>{formatDateTime(hoverT, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone })}</strong>
                {hoverGroups.map(([groupProvider, rows]) => (
                  <div key={groupProvider} className="quota-trend__tooltip-group">
                    {showProviders ? <em>{QUOTA_PROVIDER_NAMES[groupProvider]}</em> : null}
                    {rows.map((row) => (
                      <span key={row.key}><SeriesSwatch row={row} /><i>{row.label}</i><b>{percent(hoverValueOf.get(row.key) ?? 0)}</b></span>
                    ))}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
          <div className="quota-trend__legend">
            {groupByProvider(series).map(([groupProvider, rows]) => (
              <div key={groupProvider} className="quota-trend__legend-group">
                {showProviders ? <strong>{QUOTA_PROVIDER_NAMES[groupProvider]}</strong> : null}
                <ul>
                  {rows.map((row) => (
                    <li key={row.key} title={row.label}>
                      <SeriesSwatch row={row} />
                      <span>{row.label}</span>
                      <b>{zh ? `最近 ${percent(row.latest.v)}` : `Latest ${percent(row.latest.v)}`}</b>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
