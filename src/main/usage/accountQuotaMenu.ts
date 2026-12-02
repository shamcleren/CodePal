import type { AccountQuotaMenuItem, AccountQuotaReading } from "../../shared/accountQuotaTypes";

const providerLabels = { codex: "CX", cursor: "CU", antigravity: "AG" } as const;

export function formatQuotaMenu(
  items: AccountQuotaMenuItem[],
  readings: Partial<Record<AccountQuotaMenuItem["provider"], AccountQuotaReading>>,
  now: number,
): { title: string; tooltip: string; hasCursorPins: boolean } {
  const parts = items.map(({ provider, windowId, label }) => {
    const reading = readings[provider];
    const row = reading?.status === "ready" ? reading.windows.find((entry) => entry.id === windowId) : undefined;
    const number = row && (row.resetAt === undefined || row.resetAt > now) && Number.isFinite(row.remainingPercent)
      ? `${Math.round(row.remainingPercent)}%` : "—";
    const id = `${windowId} ${label}`.toLowerCase();
    const pool = provider === "antigravity" ? (/gemini/.test(id) ? "G" : /3p|claude/.test(id) ? "C" : "") : "";
    const period = /weekly|\b7d\b/.test(id) ? "7d" : /five[ -]?hour|\b5h\b/.test(id) ? "5h" : "";
    return { provider, number, short: `${providerLabels[provider]}${pool}${period} ${number}`, long: `${provider} · ${label}: ${number}` };
  });
  // The Cursor mark is part of the leading image, so its readings come first.
  const cursor = parts.filter((part) => part.provider === "cursor");
  const others = parts.filter((part) => part.provider !== "cursor");
  const cursorTitle = cursor.map((part) => part.number).join(" / ");
  return {
    title: [...(cursorTitle ? [cursorTitle] : []), ...others.map((part) => part.short)].join("   "),
    hasCursorPins: cursor.length > 0,
    tooltip: ["CodePal", ...[...cursor, ...others].map((part) => part.long)].join("\n"),
  };
}
