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
    expect(display.title).toBe("CX5h 0%  AGG7d —");
    expect(display.cursorValues).toEqual(["—"]);
  });
});
