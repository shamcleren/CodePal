import { describe, expect, it } from "vitest";
import { normalizeQuotaMenuItems } from "../../shared/accountQuotaTypes";
import type { AccountQuotaMenuItem } from "../../shared/accountQuotaTypes";
import { formatQuotaMenu } from "./accountQuotaMenu";

describe("quota menu pins", () => {
  it("validates, deduplicates and bounds persisted selections", () => {
    const item = { provider: "codex", windowId: "codex:primary", label: "Five hour" };
    expect(normalizeQuotaMenuItems([item, item, { ...item, provider: "unknown" }, { ...item, windowId: "../../../a" }, ...Array.from({ length: 14 }, (_, i) => ({ ...item, windowId: `window:${i}` }))])).toHaveLength(12);
  });

  it("puts a pool's 5h above 7d even when pinned in reverse, without merging different pools", () => {
    const pins: AccountQuotaMenuItem[] = [
      { provider: "antigravity", windowId: "gemini-weekly", label: "Gemini Models · Weekly Limit Remaining" },
      { provider: "antigravity", windowId: "3p-5h", label: "Claude and GPT · Five Hour Limit Remaining" },
      { provider: "antigravity", windowId: "gemini-5h", label: "Gemini Models · Five Hour Limit Remaining" },
      { provider: "cursor", windowId: "other-models", label: "Other Models" },
    ];
    const display = formatQuotaMenu(pins, {
      antigravity: { status: "ready", windows: [
        { ...pins[0], id: "gemini-weekly", remainingPercent: 49 },
        { ...pins[1], id: "3p-5h", remainingPercent: 90, resetAt: 99 },
        { ...pins[2], id: "gemini-5h", remainingPercent: 0 },
      ] },
      cursor: { status: "official-dashboard", windows: [] },
    }, 100);
    expect(display.groups).toEqual([
      { provider: "antigravity", columns: [{ top: "0%", bottom: "49%" }, { top: "—" }] },
      { provider: "cursor", columns: [{ center: "—" }] },
    ]);
    expect(display.providerDetails.antigravity).toMatch(
      /Antigravity\nGemini Models · Five Hour Limit Remaining: 0% remaining\nGemini Models · Weekly Limit Remaining: 49% remaining\nClaude and GPT · Five Hour Limit Remaining: Reset passed.* · Resets /,
    );
    expect(display.providerDetails.cursor).toBe("Cursor\nOther Models: See the official usage dashboard");
    expect(display.tooltip).toBe(`${display.providerDetails.antigravity}\n\n${display.providerDetails.cursor}`);
  });

  it("stacks distinct Cursor model allowances without treating them as time windows", () => {
    const pins: AccountQuotaMenuItem[] = [
      { provider: "cursor", windowId: "other-models", label: "Other Models" },
      { provider: "cursor", windowId: "cursor-models", label: "Cursor Models" },
    ];
    expect(formatQuotaMenu(pins, { cursor: { status: "ready", windows: [
      { id: "other-models", label: "Other Models", remainingPercent: 61 },
      { id: "cursor-models", label: "Cursor Models", remainingPercent: 100 },
    ] } }, 100).groups).toEqual([{ provider: "cursor", columns: [{ top: "100%", bottom: "61%" }] }]);
  });

  it("shows renewal and when the reading was last checked without substituting missing timestamps", () => {
    const reading = { status: "ready" as const, checkedAt: 100, windows: [
      { id: "codex:primary", label: "Codex · 7d", remainingPercent: 15, resetAt: 200 },
    ] };
    const display = formatQuotaMenu([{ provider: "codex", windowId: "codex:primary", label: "Codex · 7d" }],
      { codex: reading }, 150, "zh-CN");
    expect(display.tooltip).toMatch(/^Codex\n7d: 剩余 15% · 重置 .+\n最近读取 .+$/);
  });

  it("falls back to the app icon alone when nothing is pinned", () => {
    expect(formatQuotaMenu([], {}, 100)).toEqual({ groups: [], providerDetails: {}, providerWindows: {}, tooltip: "CodePal" });
  });

  it("explains when a pinned Claude quota is connected and waiting for the next turn to sync", () => {
    const pins: AccountQuotaMenuItem[] = [
      { provider: "claude", windowId: "claude:5h", label: "Claude · 5h" },
    ];
    expect(
      formatQuotaMenu(pins, { claude: { status: "awaiting-sync", windows: [] } }, 100, "zh-CN").tooltip,
    ).toBe("Claude\n5h: 等待对话同步");
    expect(
      formatQuotaMenu(pins, { claude: { status: "awaiting-sync", windows: [] } }, 100, "en").tooltip,
    ).toBe("Claude\n5h: Waiting for a turn to sync");
  });
});
