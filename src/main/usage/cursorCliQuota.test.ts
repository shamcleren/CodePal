import { describe, expect, it } from "vitest";
import { access, chmod, copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatQuotaResetDay, normalizeQuotaMenuItems } from "../../shared/accountQuotaTypes";
import { readCursorQuota } from "./accountQuotaCli";
import { parseCursorUsageScreen, readCursorUsageScreen } from "./cursorCliQuota";

function report(rows: string[], heading = "Usage • Team             Resets Dec 30", period = "Monthly") {
  return [heading, period + " plan and on-demand usage", "Category   Current    Usage", ...rows, "Esc to close"].join("\r\n");
}

describe("Cursor CLI account usage", () => {
  it("reads only the plan table, preserves zero, and keeps date-only precision", () => {
    const result = parseCursorUsageScreen(report([
      "Included  10% used   ██", "  Auto   0% used", "  API  100% used", "On-Demand  $0 / $1,200",
    ]), 100);
    expect(result).toMatchObject({ status: "ready", plan: "Team", checkedAt: 100, windows: [
      { id: "cursor-models", label: "Cursor Models", remainingPercent: 100 },
      { id: "other-models", label: "Other Models", remainingPercent: 0 }, { id: "included-total", label: "Total", remainingPercent: 90 },
    ] });
    for (const window of result.windows) {
      expect(window.resetAt).toBeUndefined();
      expect(formatQuotaResetDay(window.resetDay!, "zh-CN")).toBe("12月30日");
    }
  });

  it("handles a single weekly pool, a partial report and terminal colours", () => {
    const weekly = parseCursorUsageScreen(report(["Included  42.5% remaining"], "Usage • Pro+", "Weekly"));
    expect(weekly.windows).toEqual([{ id: "weekly", label: "Weekly", remainingPercent: 42.5, resetDay: undefined }]);
    const partial = parseCursorUsageScreen(report(["Auto  101% used", "API  \x1b[1m15.5%\x1b[0m used"], "Usage • Team   Resets Feb 31"));
    expect(partial.windows).toEqual([{ id: "other-models", label: "Other Models", remainingPercent: 84.5, resetDay: undefined }]);
  });

  it("reads the current CLI layout when its columns and reset date are separate", () => {
    const screen = [
      "Usage", "•", "Team", "Resets Dec 30",
      "Monthly plan and on-demand usage",
      "Category", "Current", "Usage",
      "Included", "10% used", "████", "Auto", "0% used", "API", "100% used",
      "On-Demand", "$0 / $1,200", "Esc to close",
    ].join("\n");
    const result = parseCursorUsageScreen(screen, 100);
    expect(result.windows.map((row) => [row.id, row.remainingPercent])).toEqual([
      ["cursor-models", 100], ["other-models", 0], ["included-total", 90],
    ]);
    expect(result.plan).toBe("Team");
    expect(formatQuotaResetDay(result.windows[0].resetDay!, "zh-CN")).toBe("12月30日");
  });

  it("reads the official CLI usage table with its new pager header and footer", () => {
    const screen = [
      "────────────────────────────────────────",
      " Usage • Team                                      Resets Dec 30",
      " Monthly plan and on-demand usage",
      " Category        Current             Usage",
      " Included        23% used            █████░░░░",
      "   Auto          2% used             █░░░░░░░",
      "   API           73% used            ████████░░",
      " On-Demand       $0 / $50         ░░░░░░░░░",
      " $50 remaining",
      " View in dashboard: cursor.com/dashboard?tab=usage",
      " Esc to close",
    ].join("\n");
    const result = parseCursorUsageScreen(screen, 100);
    expect(result.windows.map((row) => [row.id, row.remainingPercent])).toEqual([
      ["cursor-models", 98], ["other-models", 27], ["included-total", 77],
    ]);
    expect(result.plan).toBe("Team");
    expect(formatQuotaResetDay(result.windows[0].resetDay!, "zh-CN")).toBe("12月30日");
  });

  it("reads the compact usage lines used in a narrow terminal", () => {
    const screen = ["Usage", "•", "Pro", "Monthly plan and on-demand usage",
      "Included: 10% used", "Auto: 0% used", "API: 100% used", "On-Demand: $0 / $25", "Esc to close"].join("\n");
    expect(parseCursorUsageScreen(screen).windows.map((row) => row.remainingPercent)).toEqual([100, 0, 90]);
  });

  it("does not turn activity, money, missing values or an unfinished redraw into allowances", () => {
    const screens = ["Activity streak 90%\nEsc to close", report(["Included  —", "On-Demand  $1 / $25"]),
      report(["API 5% used"]).replace("Esc to close", ""), report(["Included  10% used"]) + "\nUsage • Team\nLoading…"];
    for (const screen of screens) expect(parseCursorUsageScreen(screen)).toEqual({ status: "unavailable", windows: [] });
  });

  it("keeps old Cursor pin IDs and updates their labels", () => {
    expect(normalizeQuotaMenuItems([
      { provider: "cursor", windowId: "other-models", label: "API" },
      { provider: "cursor", windowId: "unrecognized", label: "Unknown" },
    ])).toEqual([{ provider: "cursor", windowId: "other-models", label: "Other Models" }]);
  });

  it.skipIf(process.platform !== "darwin")("reports a missing CLI and a signed-out account without opening a chat", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codepal-cursor-auth-"));
    try {
      expect(await readCursorQuota(dir, undefined, async () => undefined)).toEqual({ status: "install", windows: [] });
      const binary = join(dir, "cursor-agent");
      await writeFile(binary, [
        "#!/bin/sh",
        'test "$CODEPAL_CURSOR_QUOTA_LOOKUP" = 1 || exit 92',
        'case "$*" in',
        '  --help) printf "Start the Cursor Agent\\n  status|whoami [options]\\n" ;;',
        '  "status --format json") echo \'{"isAuthenticated":false}\'; exit 1 ;;',
        "  *) exit 90 ;;",
        "esac",
      ].join("\n"), { mode: 0o700 });
      expect(await readCursorQuota(dir, undefined, async () => binary)).toEqual({ status: "sign-in", windows: [] });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform !== "darwin")("exits before pressing Enter on the older activity-only command", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codepal-cursor-activity-"));
    try {
      const binary = join(dir, "cursor-agent");
      await copyFile("tests/fixtures/cursor/quota-cli.mjs", binary);
      await chmod(binary, 0o700);
      await expect(readCursorUsageScreen(binary, dir, { ...process.env, CODEPAL_TEST_CURSOR_ACTIVITY: "1" }))
        .rejects.toMatchObject({ code: 4 });
      await expect(access(join(dir, "cursor-reads"))).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform !== "darwin").each([
    ["continuing without approving MCP servers", { CODEPAL_TEST_CURSOR_MCP_GATE: "1" }],
    ["cold start with the first slash lost", { CODEPAL_TEST_CURSOR_COLD: "1" }],
    ["new picker and split quota table", { CODEPAL_TEST_CURSOR_DIRECT: "1", CODEPAL_TEST_CURSOR_LAYOUT: "split" }],
    ["new picker and compact quota report", { CODEPAL_TEST_CURSOR_DIRECT: "1", CODEPAL_TEST_CURSOR_LAYOUT: "compact" }],
  ] as const)("reads /usage after %s", async (_description, fixtureEnv) => {
    const dir = await mkdtemp(join(tmpdir(), "codepal-cursor-cold-"));
    try {
      const binary = join(dir, "cursor-agent");
      await copyFile("tests/fixtures/cursor/quota-cli.mjs", binary);
      await chmod(binary, 0o700);
      const reading = await readCursorUsageScreen(binary, dir, { ...process.env, ...fixtureEnv });
      expect(reading.windows.map((row) => row.remainingPercent)).toEqual([100, 0, 90]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 12_000);
});
