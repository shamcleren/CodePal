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
 * The plotted window, always ending now. Calendar windows start at a Beijing midnight:
 * "24h" is today from 00:00 and "7d"/"30d" start that many days back including today.
 * The axis spans at least an hour so the first minutes after midnight stay readable.
 */
export function quotaTrendWindow(range: QuotaTrendRange, nowMs: number, calendar: boolean): QuotaTrendWindow {
  if (!calendar) return { startMs: nowMs - RANGE_MS[range], endMs: nowMs, nowMs, calendar };
  const startMs = beijingDayStart(nowMs) - (RANGE_DAYS[range] - 1) * DAY_MS;
  return { startMs, endMs: Math.max(nowMs, startMs + HOUR_MS), nowMs, calendar };
}
const SERIES_COLORS = 8;
const HEIGHT = 220;
const PAD = { left: 42, right: 18, top: 14, bottom: 26 };

export type QuotaTrendPoint = { t: number; v: number };
export type QuotaPeriod = "5h" | "daily" | "weekly" | "monthly";
const PERIOD_ORDER: readonly QuotaPeriod[] = ["5h", "daily", "weekly", "monthly"];
const PERIOD_LINE_STYLE: Record<QuotaPeriod, number> = { "5h": 0, daily: 2, weekly: 1, monthly: 2 };
const PERIOD_LABELS: Record<QuotaPeriod, [string, string]> = {
  "5h": ["5 小时", "5h"], daily: ["每日", "Daily"], weekly: ["每周", "Weekly"], monthly: ["每月", "Monthly"],
};
const NAMED_WINDOWS: Record<string, [string, string]> = {
  "cursor:included-total": ["总额度", "Total"],
  "cursor:cursor-models": ["Cursor 模型", "Cursor models"],
  "cursor:other-models": ["其他模型", "Other models"],
};

export type QuotaWindowName = {
  /** Model family or pool, e.g. "Gemini" or "Claude / GPT". Equals the provider name for provider-wide pools. */
  group: string;
  period: QuotaPeriod | null;
  /** Short window name inside the group, e.g. "5 小时"; empty when the group is the whole window. */
  periodLabel: string;
};

function detectPeriod(text: string): QuotaPeriod | null {
  if (/\b(?:5h|300m|five[ -]?hours?)\b/i.test(text)) return "5h";
  if (/\b(?:7d|weekly|week|seven[ -]?days?)\b/i.test(text)) return "weekly";
  if (/\b(?:24h|1d|daily|day)\b/i.test(text)) return "daily";
  if (/\b(?:30d|monthly|month)\b/i.test(text)) return "monthly";
  return null;
}

/** Splits a quota window label into a short model group and a localized period, so lines read "Gemini · 5 小时". */
export function describeQuotaWindow(provider: AccountQuotaProvider, windowId: string, label: string, zh: boolean): QuotaWindowName {
  const named = NAMED_WINDOWS[`${provider}:${windowId}`];
  if (named) return { group: named[zh ? 0 : 1], period: null, periodLabel: "" };
  const providerName = QUOTA_PROVIDER_NAMES[provider];
  const separator = label.lastIndexOf(" · ");
  const head = separator < 0 ? "" : label.slice(0, separator).trim();
  const tail = (separator < 0 ? label : label.slice(separator + 3)).trim();
  const period = detectPeriod(tail) ?? detectPeriod(windowId);
  const group = !head || head === providerName ? providerName
    : head.replace(/\s+models?$/i, "").replace(/\s+and\s+/gi, " / ").trim() || head;
  const periodLabel = period ? PERIOD_LABELS[period][zh ? 0 : 1]
    : tail.replace(/\s*limit(?:\s+remaining)?$/i, "").trim() || tail;
  if (!head && !period) return { group: periodLabel, period: null, periodLabel: "" };
  return { group, period, periodLabel };
}

export type QuotaTrendSeries = {
  key: string;
  provider: AccountQuotaProvider;
  /** Full short name, e.g. "Gemini · 5 小时". */
  label: string;
  group: string;
  period: QuotaPeriod | null;
  periodLabel: string;
  colorIndex: number;
  lineStyle: number;
  segments: QuotaTrendPoint[][];
  latest: QuotaTrendPoint;
};

/**
 * Groups samples into per-window lines, breaking where CodePal was not watching.
 * Each model group keeps one colour and periods differ by line style (5h solid, weekly dashed).
 */
export function buildQuotaTrendSeries(
  samples: AccountQuotaSample[],
  selection: QuotaTrendSelection,
  options: {
    startMs: number;
    endMs: number;
    windowOrder?: Partial<Record<AccountQuotaProvider, string[]>>;
    gapMs?: number;
    zh?: boolean;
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
  const named = [...groups.values()].map((entry) => {
    const last = entry.rows.reduce((latest, row) => (row.sampledAt > latest.sampledAt ? row : latest));
    return { ...entry, name: describeQuotaWindow(entry.provider, entry.windowId, last.label, options.zh ?? false) };
  });
  const groupRank = new Map<string, number>();
  for (const entry of named) {
    const key = `${entry.provider}\u0000${entry.name.group}`;
    groupRank.set(key, Math.min(groupRank.get(key) ?? Infinity, windowRank(entry.provider, entry.windowId)));
  }
  const periodRank = (period: QuotaPeriod | null) => (period ? PERIOD_ORDER.indexOf(period) : PERIOD_ORDER.length);
  const colours = new Map<string, number>();
  // With a single family on screen, colour by window instead so 5h and weekly also differ in colour.
  const singleFamily = groupRank.size === 1;
  return named
    .sort((a, b) => providerRank(a.provider) - providerRank(b.provider)
      || groupRank.get(`${a.provider}\u0000${a.name.group}`)! - groupRank.get(`${b.provider}\u0000${b.name.group}`)!
      || a.name.group.localeCompare(b.name.group)
      || periodRank(a.name.period) - periodRank(b.name.period)
      || windowRank(a.provider, a.windowId) - windowRank(b.provider, b.windowId)
      || a.windowId.localeCompare(b.windowId))
    .map(({ provider, windowId, rows, name }) => {
      const colourKey = singleFamily ? windowId : `${provider}\u0000${name.group}`;
      if (!colours.has(colourKey)) colours.set(colourKey, colours.size % SERIES_COLORS);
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
        label: name.periodLabel ? `${name.group} · ${name.periodLabel}` : name.group,
        ...name,
        colorIndex: colours.get(colourKey)!,
        lineStyle: name.period ? PERIOD_LINE_STYLE[name.period] : 0,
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
    const hourStep = [1, 2, 3, 6].find((hours) => (endMs - startMs) / (hours * HOUR_MS) <= 6) ?? 6;
    const step = range === "24h" ? hourStep * HOUR_MS : range === "7d" ? DAY_MS : 5 * DAY_MS;
    const ticks: number[] = [];
    for (let tick = startMs; tick <= endMs; tick += step) ticks.push(tick);
    return ticks;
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
  visibleProviders,
}: {
  refreshKey: string;
  windowOrder: Partial<Record<AccountQuotaProvider, string[]>>;
  visibleProviders?: AccountQuotaProvider[];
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
  const [width, setWidth] = useState(640);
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

  const samples = history?.samples ?? [];
  const availableProviders = useMemo(() => {
    const set = new Set<AccountQuotaProvider>(visibleProviders ?? ACCOUNT_QUOTA_PROVIDERS);
    for (const s of samples) set.add(s.provider);
    return ACCOUNT_QUOTA_PROVIDERS.filter((id) => set.has(id));
  }, [visibleProviders, samples]);

  useEffect(() => {
    if (selection !== "all" && !availableProviders.includes(selection)) {
      setSelection("all");
    }
  }, [selection, availableProviders]);

  const { startMs, endMs } = quotaTrendWindow(range, nowMs, zh);
  const timeZone = zh ? BEIJING_TIME_ZONE : undefined;
  const series = useMemo(
    () => buildQuotaTrendSeries(samples, selection, { startMs, endMs: nowMs, windowOrder, zh }),
    [samples, selection, startMs, nowMs, windowOrder, zh],
  );
  const hasSeries = series.length > 0;

  useEffect(() => {
    const element = wrapRef.current;
    if (!element) return;
    const updateWidth = (raw: number) => {
      if (Number.isFinite(raw) && raw > 0) {
        setWidth(Math.max(320, Math.round(raw)));
      }
    };
    updateWidth(element.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      updateWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [history, hasSeries]);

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
  const tickFormat = (t: number) => formatDateTime(t, range === "24h" ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone } : { month: "numeric", day: "numeric", timeZone });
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
  // Unified label for every row across tooltip and legend so no model column is ever left blank.
  const unifiedRowLabel = (row: QuotaTrendSeries) => {
    if (showProviders && row.group === QUOTA_PROVIDER_NAMES[row.provider]) {
      return row.periodLabel || row.group;
    }
    return row.label;
  };
  const latestLabel = (value: number) => (zh ? `最近 ${percent(value)}` : `Latest ${percent(value)}`);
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
            {(["all", ...availableProviders] as QuotaTrendSelection[]).map((id) => (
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
              {timeTicks(startMs, endMs, range, zh)
                .filter((tick, index) => !zh || index === 0 || x(tick) <= width - PAD.right - 18)
                .map((tick, index) => (
                  <text key={tick} className="quota-trend__axis" x={x(tick)} y={HEIGHT - 6}
                    textAnchor={zh && index === 0 ? "start" : "middle"}>
                    {tickFormat(tick)}
                  </text>
                ))}
              {series.map((row) => row.segments.map((segment, index) => {
                const isLast = index === row.segments.length - 1;
                const lastPoint = segment[segment.length - 1];
                const extend = isLast && nowMs - lastPoint.t <= QUOTA_TREND_GAP_MS ? nowMs : undefined;
                return (
                  <g key={`${row.key}:${segment[0].t}`}
                    className={`quota-trend__series quota-trend__series--${row.colorIndex} quota-trend__style--${row.lineStyle}`}>
                    <path className="quota-trend__line" d={linePath(segment, extend)} />
                    {isLast ? (
                      <circle
                        className="quota-trend__dot"
                        cx={x(extend ?? lastPoint.t)}
                        cy={y(lastPoint.v)}
                        r={3}
                      />
                    ) : null}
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
              <div className="quota-trend__tooltip" role="status"
                style={x(hoverT) > width / 2
                  ? { left: x(hoverT) - 12, transform: "translateX(-100%)" }
                  : { left: x(hoverT) + 12 }}>
                <strong>{formatDateTime(hoverT, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone })}</strong>
                {hoverGroups.map(([groupProvider, rows]) => (
                  <div key={groupProvider} className="quota-trend__tooltip-group">
                    {showProviders ? <em>{QUOTA_PROVIDER_NAMES[groupProvider]}</em> : null}
                    <div className="quota-trend__tooltip-rows">
                      {rows.map((row) => (
                        <div key={row.key} className="quota-trend__tooltip-row">
                          <SeriesSwatch row={row} />
                          <span className="quota-trend__row-label">{unifiedRowLabel(row)}</span>
                          <b>{percent(hoverValueOf.get(row.key) ?? 0)}</b>
                        </div>
                      ))}
                    </div>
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
                    <li key={row.key} className="quota-trend__legend-item" title={`${row.label} · ${latestLabel(row.latest.v)}`}>
                      <SeriesSwatch row={row} />
                      <span>{unifiedRowLabel(row)}</span>
                      <b>{percent(row.latest.v)}</b>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="quota-trend__note">{zh ? "图例为最近一次读数。实线是 5 小时窗口，虚线是每周窗口。" : "Legend shows the latest reading. Solid lines are 5-hour windows; dashed lines are weekly."}</p>
        </>
      )}
    </section>
  );
}
