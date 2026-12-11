export type TraySessionSummary = {
  running: number;
  attention: number;
};

/**
 * Formats a compact monospaced macOS menu bar title placed beside the tray icon/quota pins.
 */
export function formatTraySessionTitle(summary: TraySessionSummary): string {
  const parts: string[] = [];
  if (summary.attention > 0) parts.push(`!${summary.attention}`);
  if (summary.running > 0) parts.push(`●${summary.running}`);
  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
}

export function formatTraySessionTooltipLine(
  summary: TraySessionSummary,
  locale: "zh-CN" | "en",
): string | null {
  if (summary.running === 0 && summary.attention === 0) return null;
  if (locale === "zh-CN") {
    const parts: string[] = [];
    if (summary.running > 0) parts.push(`${summary.running} 个运行中`);
    if (summary.attention > 0) parts.push(`${summary.attention} 个待关注`);
    return `会话：${parts.join(" · ")}`;
  }
  const parts: string[] = [];
  if (summary.running > 0) parts.push(`${summary.running} running`);
  if (summary.attention > 0) parts.push(`${summary.attention} need attention`);
  return `Sessions: ${parts.join(" · ")}`;
}
