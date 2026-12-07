import type { ResolvedLocale } from "./i18nTypes";

type CompactUnit = { value: number; suffix: string };

const ZH_UNITS: CompactUnit[] = [
  { value: 1e12, suffix: "万亿" },
  { value: 1e8, suffix: "亿" },
  { value: 1e4, suffix: "万" },
  { value: 1e3, suffix: "千" },
];

const EN_UNITS: CompactUnit[] = [
  { value: 1e12, suffix: "T" },
  { value: 1e9, suffix: "B" },
  { value: 1e6, suffix: "M" },
  { value: 1e3, suffix: "K" },
];

function roundTo(value: number, fractionDigits: number): number {
  const factor = 10 ** fractionDigits;
  return Math.round(value * factor) / factor;
}

/**
 * Formats large counts with the units readers of each language expect:
 * Chinese uses 千 / 万 / 亿 / 万亿, English uses K / M / B / T.
 * Values that round up to the next unit are promoted (9,999 -> "1万", not "10千").
 */
export function formatCompactCount(
  value: number,
  locale: ResolvedLocale,
  options: { maximumFractionDigits?: number } = {},
): string {
  const units = locale === "zh-CN" ? ZH_UNITS : EN_UNITS;
  const absValue = Math.abs(value);
  const smallestUnit = units[units.length - 1];
  if (!Number.isFinite(value) || absValue < smallestUnit.value) {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Math.round(value));
  }
  for (const unit of units) {
    const scaled = absValue / unit.value;
    const fractionDigits = options.maximumFractionDigits ?? (scaled >= 100 ? 0 : 1);
    const rounded = roundTo(scaled, fractionDigits);
    if (rounded >= 1 || unit === smallestUnit) {
      const amount = new Intl.NumberFormat(locale, { maximumFractionDigits: fractionDigits }).format(rounded);
      return `${value < 0 ? "-" : ""}${amount}${unit.suffix}`;
    }
  }
  return String(value);
}
