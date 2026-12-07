import { useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent } from "react";
import {
  ACCOUNT_QUOTA_PROVIDERS, QUOTA_PROVIDER_NAMES,
  type AccountQuotaHistory, type AccountQuotaProvider, type AccountQuotaSample,
} from "../../shared/accountQuotaTypes";
import { useI18n } from "../i18n";

export type QuotaTrendRange = "24h" | "7d" | "30d";
export const QUOTA_TREND_RANGES: readonly QuotaTrendRange[] = ["24h", "7d", "30d"];
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const RANGE_MS: Record<QuotaTrendRange, number> = { "24h": DAY_MS, "7d": 7 * DAY_MS, "30d": 30 * DAY_MS };
export const QUOTA_TREND_GAP_MS = 3 * HOUR_MS;
const SERIES_COLORS = 6;
const HEIGHT = 190;
const PAD = { left: 40, right: 14, top: 12, bottom: 24 };

export type QuotaTrendPoint = { t: number; v: number };
export type QuotaTrendSeries = {
  key: string;
  label: string;
  colorIndex: number;
  segments: QuotaTrendPoint[][];
  latest: QuotaTrendPoint;
};

/** Groups one provider's samples into per-window lines, breaking where CodePal was not watching. */
export function buildQuotaTrendSeries(
  samples: AccountQuotaSample[],
  provider: AccountQuotaProvider,
  options: { startMs: number; endMs: number; windowOrder?: string[]; gapMs?: number },
): QuotaTrendSeries[] {
  const gapMs = options.gapMs ?? QUOTA_TREND_GAP_MS;
  const byWindow = new Map<string, AccountQuotaSample[]>();
  for (const sample of samples) {
    if (sample.provider !== provider || sample.sampledAt < options.startMs || sample.sampledAt > options.endMs) continue;
    const rows = byWindow.get(sample.windowId) ?? [];
    rows.push(sample);
    byWindow.set(sample.windowId, rows);
  }
  const order = options.windowOrder ?? [];
  const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  return [...byWindow.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([windowId, rows], index) => {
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
        key: windowId,
        label: last.label,
        colorIndex: index % SERIES_COLORS,
        segments,
        latest: { t: last.sampledAt, v: last.remainingPercent },
      };
    });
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

function timeTicks(startMs: number, endMs: number, range: QuotaTrendRange): number[] {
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
  const [provider, setProvider] = useState<AccountQuotaProvider | null>(null);
  const [history, setHistory] = useState<AccountQuotaHistory | null>(null);
  const [failed, setFailed] = useState(false);
  const [endMs, setEndMs] = useState(() => Date.now());
  const [hoverT, setHoverT] = useState<number | null>(null);
  const [width, setWidth] = useState(560);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!api?.getAccountQuotaHistory) return;
    let active = true;
    const now = Date.now();
    void api.getAccountQuotaHistory(now - RANGE_MS["30d"], now)
      .then((result) => { if (active) { setHistory(result); setEndMs(now); setFailed(false); } })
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
  const providersWithData = ACCOUNT_QUOTA_PROVIDERS.filter((id) => samples.some((sample) => sample.provider === id));
  const activeProvider = provider ?? providersWithData[0] ?? "codex";
  const startMs = endMs - RANGE_MS[range];
  const series = useMemo(
    () => buildQuotaTrendSeries(samples, activeProvider, { startMs, endMs, windowOrder: windowOrder[activeProvider] }),
    [samples, activeProvider, startMs, endMs, windowOrder],
  );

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
  const tickFormat = (t: number) => formatDateTime(t, range === "24h" ? { hour: "2-digit", minute: "2-digit" } : { month: "numeric", day: "numeric" });
  const percent = (v: number) => `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(v)}%`;
  const hoverValues = hoverT === null ? [] : series
    .map((row) => ({ row, value: quotaValueAt(row, hoverT, endMs) }))
    .filter((item): item is { row: QuotaTrendSeries; value: number } => item.value !== undefined);

  function handleMove(event: MouseEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - box.left - PAD.left) / plotW;
    setHoverT(ratio < 0 || ratio > 1 ? null : startMs + ratio * (endMs - startMs));
  }

  const rangeLabel = (value: QuotaTrendRange) => (value === "24h" ? (zh ? "24 小时" : "24h") : value === "7d" ? (zh ? "7 天" : "7d") : (zh ? "30 天" : "30d"));
  const emptyMessage = history && !history.enabled
    ? (zh ? "开启「本地历史」后才会记录额度趋势。" : "Turn on local history to record quota trends.")
    : (zh ? "这段时间还没有记录。CodePal 每次读到额度都会记一笔；固定到菜单栏的额度会按刷新间隔在后台持续记录。"
      : "No readings in this range yet. CodePal records every quota read; pinned quotas keep recording in the background.");

  return (
    <section className="quota-trend" aria-labelledby="quota-trend-title">
      <div className="quota-trend__header">
        <div>
          <h4 id="quota-trend-title">{zh ? "额度趋势" : "Quota trend"}</h4>
          <p>{zh ? "剩余百分比随时间的变化，跳回高位表示额度已重置。" : "Remaining allowance over time. A jump back up means the quota reset."}</p>
        </div>
        <div className="quota-trend__controls">
          <div className="analytics-page__segmented" role="group" aria-label={zh ? "额度来源" : "Quota provider"}>
            {ACCOUNT_QUOTA_PROVIDERS.map((id) => (
              <button key={id} type="button" aria-pressed={activeProvider === id}
                className={`analytics-page__segment ${activeProvider === id ? "analytics-page__segment--active" : ""}`}
                onClick={() => { setProvider(id); setHoverT(null); }}>
                {QUOTA_PROVIDER_NAMES[id]}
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
              aria-label={series.map((row) => `${row.label} ${percent(row.latest.v)}`).join(", ")}
              onMouseMove={handleMove} onMouseLeave={() => setHoverT(null)}>
              {[0, 25, 50, 75, 100].map((value) => (
                <g key={value}>
                  <line className="quota-trend__grid" x1={PAD.left} x2={width - PAD.right} y1={y(value)} y2={y(value)} />
                  <text className="quota-trend__axis" x={PAD.left - 8} y={y(value) + 4} textAnchor="end">{value}%</text>
                </g>
              ))}
              {timeTicks(startMs, endMs, range).map((tick) => (
                <text key={tick} className="quota-trend__axis" x={x(tick)} y={HEIGHT - 6} textAnchor="middle">{tickFormat(tick)}</text>
              ))}
              {series.map((row) => row.segments.map((segment, index) => {
                const isLast = index === row.segments.length - 1;
                const lastPoint = segment[segment.length - 1];
                const extend = isLast && endMs - lastPoint.t <= QUOTA_TREND_GAP_MS ? endMs : undefined;
                return (
                  <g key={`${row.key}:${segment[0].t}`} className={`quota-trend__series quota-trend__series--${row.colorIndex}`}>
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
              <div className="quota-trend__tooltip" role="status"
                style={{ left: Math.min(Math.max(x(hoverT) + 12, 0), width - 190) }}>
                <strong>{formatDateTime(hoverT, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</strong>
                {hoverValues.map(({ row, value }) => (
                  <span key={row.key}><i className={`quota-trend__swatch quota-trend__series--${row.colorIndex}`} />{row.label}<b>{percent(value)}</b></span>
                ))}
              </div>
            ) : null}
          </div>
          <ul className="quota-trend__legend">
            {series.map((row) => (
              <li key={row.key}>
                <i className={`quota-trend__swatch quota-trend__series--${row.colorIndex}`} aria-hidden="true" />
                <span>{row.label}</span>
                <b>{zh ? `最近 ${percent(row.latest.v)}` : `Latest ${percent(row.latest.v)}`}</b>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
