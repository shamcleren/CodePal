import type {
  AccountQuotaMenuItem, AccountQuotaProvider, AccountQuotaReading, QuotaDisplayWindow, QuotaMenuColumn, QuotaMenuDisplay,
} from "../../shared/accountQuotaTypes";
import { formatQuotaResetDay, QUOTA_PROVIDER_NAMES } from "../../shared/accountQuotaTypes";

const dates = {
  "zh-CN": new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" }),
  en: new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }),
};

function unavailableReason(status: AccountQuotaReading["status"] | undefined, zh: boolean) {
  if (status === "install") return zh ? "未检测到官方工具" : "Official tool not found";
  if (status === "upgrade") return zh ? "官方工具需更新" : "Official tool needs an update";
  if (status === "sign-in") return zh ? "需要登录" : "Sign-in required";
  if (status === "awaiting-sync") return zh ? "等待对话同步" : "Waiting for a turn to sync";
  if (status === "official-dashboard") return zh ? "请到官方用量页查看" : "See the official usage dashboard";
  return zh ? "暂未读到额度" : "Quota unavailable";
}

function localTime(value: number | undefined, locale: keyof typeof dates) {
  return value !== undefined && Number.isFinite(new Date(value).getTime()) ? dates[locale].format(value) : undefined;
}


function placement({ provider, windowId, label }: AccountQuotaMenuItem) {
  if (provider === "cursor" && (windowId === "cursor-models" || windowId === "other-models")) {
    return { pool: "model-breakdown", slot: windowId === "cursor-models" ? "top" : "bottom" } as const;
  }
  const separator = label.lastIndexOf(" · ");
  const period = (separator < 0 ? label : label.slice(separator + 3)).toLowerCase();
  const pool = provider === "codex" ? windowId.replace(/:(?:primary|secondary)$/, "")
    : separator >= 0 ? label.slice(0, separator) : windowId;
  if (/\b(?:5h|five[ -]hour)\b/.test(period)) return { pool, slot: "top" } as const;
  if (/\b(?:7d|weekly|seven[ -]day)\b/.test(period)) return { pool, slot: "bottom" } as const;
  return { pool: windowId, slot: "center" } as const;
}

type PinDisplay = QuotaDisplayWindow & { detail: string };
type PinColumn = Partial<Record<keyof QuotaMenuColumn, PinDisplay>>;

export function formatQuotaMenu(
  items: AccountQuotaMenuItem[],
  readings: Partial<Record<AccountQuotaProvider, AccountQuotaReading>>,
  now: number,
  locale: keyof typeof dates = "en",
): QuotaMenuDisplay {
  const zh = locale === "zh-CN";
  const providers = new Map<AccountQuotaProvider, Map<string, PinColumn[]>>();
  for (const item of items) {
    const { provider, windowId, label } = item;
    const reading = readings[provider];
    const row = reading?.status === "ready" || reading?.status === "stale"
      ? reading.windows.find((entry) => entry.id === windowId) : undefined;
    const value = row && (row.resetAt === undefined || row.resetAt > now)
        && Number.isFinite(row.remainingPercent) && row.remainingPercent >= 0 && row.remainingPercent <= 100
      ? `${Math.round(row.remainingPercent)}%` : "—";
    const activeLabel = row?.label ?? label;
    const { pool, slot } = placement({ ...item, label: activeLabel });
    const pools = providers.get(provider) ?? new Map<string, PinColumn[]>();
    providers.set(provider, pools);
    const columns = pools.get(pool) ?? [];
    pools.set(pool, columns);
    let column = columns.find((candidate) => !candidate[slot] && !candidate.center && slot !== "center");
    if (!column) {
      column = {};
      columns.push(column);
    }
    const providerName = QUOTA_PROVIDER_NAMES[provider];
    const windowName = activeLabel.startsWith(`${providerName} · `) ? activeLabel.slice(providerName.length + 3) : activeLabel;
    const reset = localTime(row?.resetAt, locale) ?? (row?.resetDay && formatQuotaResetDay(row.resetDay, locale));
    const expired = row?.resetAt !== undefined && row.resetAt <= now;
    const remaining = value === "—"
      ? expired ? (zh ? "已到重置时间，等待刷新" : "Reset passed; waiting for a fresh reading") : unavailableReason(reading?.status, zh)
      : zh ? `剩余 ${value}` : `${value} remaining`;
    const detail = `${windowName}: ${remaining}${reset ? (zh ? ` · 重置 ${reset}` : ` · Resets ${reset}`) : ""}`;
    column[slot] = { id: windowId, label: windowName, value, resetAt: row?.resetAt, detail };
  }

  const providerWindows: QuotaMenuDisplay["providerWindows"] = {};
  const providerDetails: QuotaMenuDisplay["providerDetails"] = {};
  const groups: QuotaMenuDisplay["groups"] = [];
  for (const [provider, pools] of providers) {
    const breakdown = provider === "cursor" ? pools.get("model-breakdown")?.[0] : undefined;
    if (breakdown && !(breakdown.top && breakdown.bottom)) {
      breakdown.center = breakdown.top ?? breakdown.bottom;
      delete breakdown.top;
      delete breakdown.bottom;
    }
    const details: string[] = [];
    const windows: QuotaDisplayWindow[] = [];
    const columns = [...pools.values()].flat().map((entries) => {
      const column: QuotaMenuColumn = {};
      for (const slot of ["top", "bottom", "center"] as const) {
        const reading = entries[slot];
        if (!reading) continue;
        column[slot] = reading.value;
        const { detail, ...window } = reading;
        details.push(detail);
        windows.push(window);
      }
      return column;
    });
    const reading = readings[provider];
    const checked = localTime(reading?.checkedAt, locale);
    const stale = reading?.status === "stale";
    providerDetails[provider] = [QUOTA_PROVIDER_NAMES[provider], ...details,
      ...(stale ? [zh ? "本次刷新失败，显示上次读数" : "Refresh failed, showing the previous reading"] : []),
      ...(checked ? [zh ? `最近读取 ${checked}` : `Last checked ${checked}`] : [])].join("\n");
    providerWindows[provider] = windows;
    groups.push({ provider, columns, ...(stale && { stale: true }) });
  }
  return { groups, providerDetails, providerWindows, tooltip: groups.map(({ provider }) => providerDetails[provider]).join("\n\n") || "CodePal" };
}
