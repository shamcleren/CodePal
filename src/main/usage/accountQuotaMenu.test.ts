import { describe, expect, it } from "vitest";
import { normalizeQuotaMenuItems } from "../../shared/accountQuotaTypes";
import { formatQuotaMenu } from "./accountQuotaMenu";

describe("quota menu pins", () => {
  it("validates, deduplicates and bounds persisted selections", () => {
    const item = { provider: "codex", windowId: "codex:primary", label: "Five hour" };
    expect(normalizeQuotaMenuItems([item, item, { ...item, provider: "unknown" }, { ...item, windowId: "../../../a" }, ...Array.from({ length: 8 }, (_, i) => ({ ...item, windowId: `window:${i}` }))])).toHaveLength(4);
  });
  it("distinguishes zero from unavailable readings and expired windows", () => {
    const pins = normalizeQuotaMenuItems([
      { provider: "codex", windowId: "codex:primary", label: "Codex · 5h" },
      { provider: "cursor", windowId: "included", label: "Included" },
      { provider: "antigravity", windowId: "gemini-weekly", label: "Gemini weekly" },
    ]);
    const display = formatQuotaMenu(pins, {
      codex: { status: "ready", windows: [{ id: "codex:primary", label: "Codex · 5h", remainingPercent: 0 }] },
      cursor: { status: "official-dashboard", windows: [] },
      antigravity: { status: "ready", windows: [{ id: "gemini-weekly", label: "Gemini weekly", remainingPercent: 90, resetAt: 99 }] },
    }, 100);
    expect(display.title).toBe("—   CX5h 0%   AGG7d —");
    expect(display.hasCursorPins).toBe(true);
  });

  it("puts Cursor percentages inline before the other windows, with their full labels in the tooltip", () => {
    const pins = normalizeQuotaMenuItems([
      { provider: "codex", windowId: "weekly", label: "Weekly" },
      { provider: "cursor", windowId: "included", label: "Cursor Models" },
      { provider: "cursor", windowId: "other", label: "Other Models" },
    ]);
    const display = formatQuotaMenu(pins, {
      cursor: { status: "ready", windows: [
        { id: "included", label: "Cursor Models", remainingPercent: 100 },
        { id: "other", label: "Other Models", remainingPercent: 61 },
      ] },
      codex: { status: "ready", windows: [{ id: "weekly", label: "Weekly", remainingPercent: 15 }] },
    }, 100);
    expect(display.title).toBe("100% / 61%   CX7d 15%");
    expect(display.tooltip.split("\n").slice(1)).toEqual([
      "cursor · Cursor Models: 100%",
      "cursor · Other Models: 61%",
      "codex · Weekly: 15%",
    ]);
  });

  it("falls back to the app icon alone when nothing is pinned", () => {
    expect(formatQuotaMenu([], {}, 100)).toEqual({ title: "", tooltip: "CodePal", hasCursorPins: false });
  });

});
