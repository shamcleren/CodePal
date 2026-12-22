import { describe, expect, it } from "vitest";
import { quotaNotice, visibleAccountQuotaProviders } from "./AccountQuotaDashboard";

describe("AccountQuotaDashboard Claude visibility and notices", () => {
  const readyCodex = {
    status: "ready" as const,
    windows: [{ id: "codex:primary", label: "Codex · 5h", remainingPercent: 80 }],
  };

  it("hides unconnected Claude when another provider already has quota windows", () => {
    expect(
      visibleAccountQuotaProviders(
        {
          codex: readyCodex,
          claude: { status: "unavailable", windows: [] },
        },
        false,
      ),
    ).toEqual(["codex"]);
  });

  it("keeps connected Claude visible while awaiting its first statusLine sync", () => {
    expect(
      visibleAccountQuotaProviders(
        {
          codex: readyCodex,
          claude: { status: "awaiting-sync", windows: [] },
        },
        false,
      ),
    ).toEqual(["codex", "claude"]);
  });

  it("shows bilingual waiting-to-sync guidance for connected Claude", () => {
    expect(quotaNotice("claude", { status: "awaiting-sync", windows: [] }, true)).toContain("已接入 Claude Code");
    expect(quotaNotice("claude", { status: "awaiting-sync", windows: [] }, false)).toContain(
      "Claude Code is connected",
    );
    expect(quotaNotice("claude", { status: "unavailable", windows: [] }, true)).toContain("集成");
    expect(quotaNotice("claude", { status: "unavailable", windows: [] }, false)).toContain("Integrations");
  });
});
