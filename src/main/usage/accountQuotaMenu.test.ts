import { describe, expect, it } from "vitest";
import { normalizeQuotaMenuItems } from "../../shared/accountQuotaTypes";
import type { AccountQuotaMenuItem } from "../../shared/accountQuotaTypes";
import { formatQuotaMenu } from "./accountQuotaMenu";

describe("quota menu pins", () => {
  it("validates, deduplicates and bounds persisted selections", () => {
    const item = { provider: "codex", windowId: "codex:primary", label: "Five hour" };
    expect(normalizeQuotaMenuItems([item, item, { ...item, provider: "unknown" }, { ...item, windowId: "../../../a" }, ...Array.from({ length: 8 }, (_, i) => ({ ...item, windowId: `window:${i}` }))])).toHaveLength(4);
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
    expect(display.tooltip.split("\n").slice(1)).toEqual([
      "Antigravity · Gemini Models · Five Hour Limit Remaining: 0%",
      "Antigravity · Gemini Models · Weekly Limit Remaining: 49%",
      "Antigravity · Claude and GPT · Five Hour Limit Remaining: —",
      "Cursor · Other Models: —",
    ]);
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

  it("falls back to the app icon alone when nothing is pinned", () => {
    expect(formatQuotaMenu([], {}, 100)).toEqual({ groups: [], tooltip: "CodePal" });
  });
});
