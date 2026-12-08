import type { ResolvedLocale } from "./i18nTypes";

/** Fixed display rate. Prices are kept in USD; Chinese UI shows them in CNY at this rate. */
export const USD_TO_CNY_RATE = 7.2;

export type DisplayCurrency = "USD" | "CNY";

export function displayCurrencyForLocale(locale: ResolvedLocale): DisplayCurrency {
  return locale === "zh-CN" ? "CNY" : "USD";
}

/**
 * Moves a USD or CNY amount into the locale's display currency. Other currencies are left as-is,
 * since there is no fixed rate for them.
 */
export function toDisplayCurrency(
  amount: number,
  locale: ResolvedLocale,
  from = "USD",
): { amount: number; currency: string } {
  const source = from.toUpperCase();
  const target = displayCurrencyForLocale(locale);
  if (source === target || (source !== "USD" && source !== "CNY")) return { amount, currency: source };
  return { amount: source === "USD" ? amount * USD_TO_CNY_RATE : amount / USD_TO_CNY_RATE, currency: target };
}

function symbolFormatter(locale: ResolvedLocale, currency: string, fractionDigits: { min: number; max: number }) {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    currencyDisplay: currency === "USD" || currency === "CNY" ? "narrowSymbol" : "symbol",
    minimumFractionDigits: fractionDigits.min,
    maximumFractionDigits: fractionDigits.max,
  });
}

/**
 * Formats a money amount in the locale's display currency: `$12.30` in English, `¥88.56` in Chinese.
 * Tiny positive amounts read as `<$0.01` instead of rounding to zero.
 */
export function formatMoney(
  amount: number,
  locale: ResolvedLocale,
  options: { from?: string; minimumFractionDigits?: number; maximumFractionDigits?: number } = {},
): string {
  const display = toDisplayCurrency(amount, locale, options.from);
  const max = options.maximumFractionDigits ?? 2;
  const min = Math.min(options.minimumFractionDigits ?? 2, max);
  const formatter = symbolFormatter(locale, display.currency, { min, max });
  const smallest = 10 ** -max;
  if (display.amount > 0 && display.amount < smallest) {
    return `<${symbolFormatter(locale, display.currency, { min: max, max }).format(smallest)}`;
  }
  return formatter.format(display.amount);
}
