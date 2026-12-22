import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ipcMain } from "electron";
import { readAntigravityQuota, readCodexQuota, readCursorQuota } from "./accountQuotaCli";
import { registerAccountQuotaIpc } from "./accountQuotaRuntime";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() }, shell: {} }));
vi.mock("./accountQuotaCli", () => ({
  readCursorQuota: vi.fn(), readCodexQuota: vi.fn(), readAntigravityQuota: vi.fn(),
}));

describe("background quota lookup", () => {
  let dir: string;
  let runtime: ReturnType<typeof registerAccountQuotaIpc> | undefined;
  const pin = { provider: "cursor", windowId: "other-models", label: "Other Models" };
  const checkedAt = new Date(2026, 11, 1, 23, 10).getTime();
  const windows = [{ id: "other-models", label: "Other Models", remainingPercent: 34, resetDay: { month: 12, day: 2 } }];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(checkedAt);
    vi.clearAllMocks();
    vi.mocked(readCursorQuota).mockReset();
    vi.mocked(readCodexQuota).mockReset();
    vi.mocked(readAntigravityQuota).mockReset();
    dir = mkdtempSync(join(tmpdir(), "codepal-quota-pins-"));
    vi.mocked(readCursorQuota).mockResolvedValue({ status: "ready", accountKey: "account-A", checkedAt, windows });
  });
  afterEach(() => {
    runtime?.stopMenu();
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true });
  });

  function invoke(channel: string, ...args: unknown[]) {
    const handler = vi.mocked(ipcMain.handle).mock.calls.find(([name]) => name === channel)![1];
    return handler({} as Electron.IpcMainInvokeEvent, ...args);
  }

  function start(cursorAllowed: boolean) {
    const file = join(dir, "quota-menu-pins.json");
    writeFileSync(file, JSON.stringify({ pins: [pin], cursorAllowed }));
    runtime = registerAccountQuotaIpc({ preferencesPath: file, locale: () => "en", onMenuQuotaChange: vi.fn() });
    runtime.startMenu();
    return JSON.parse(readFileSync(file, "utf8"));
  }

  function readPage(refresh = false) {
    const handler = vi.mocked(ipcMain.handle).mock.calls.find(([channel]) => channel === "codepal:get-account-quota")![1];
    return handler({} as Electron.IpcMainInvokeEvent, "cursor", refresh);
  }

  it("restores a previous pin and shares a single reading between the menu and page for five minutes", async () => {
    expect(start(true)).toEqual({ pins: [pin] });
    expect(await readPage(true)).toEqual({ status: "ready", checkedAt, windows });
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(readCursorQuota).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(readCursorQuota).toHaveBeenCalledTimes(2);
    expect(readCodexQuota).not.toHaveBeenCalled();
    expect(readAntigravityQuota).not.toHaveBeenCalled();
  });

  it("shares one persisted interval across pinned providers and keeps pins from v1.3.22", async () => {
    const file = join(dir, "quota-menu-pins.json");
    const pins = [
      pin,
      { provider: "codex", windowId: "codex:primary", label: "Codex · 5h" },
      { provider: "antigravity", windowId: "gemini", label: "Gemini" },
    ];
    writeFileSync(file, JSON.stringify({ pins, refreshIntervals: { codex: 10, cursor: 30, antigravity: 15 } }));
    vi.mocked(readCodexQuota).mockResolvedValue({ status: "ready", windows: [] });
    vi.mocked(readAntigravityQuota).mockResolvedValue({ status: "ready", windows: [] });
    const options = { preferencesPath: file, locale: () => "en" as const, onMenuQuotaChange: vi.fn() };
    runtime = registerAccountQuotaIpc(options);
    runtime.startMenu();
    await vi.advanceTimersByTimeAsync(0);
    expect(invoke("codepal:get-quota-refresh-interval")).toBe(5);
    expect(invoke("codepal:get-quota-menu-pins")).toEqual(pins);
    expect(invoke("codepal:set-quota-refresh-interval", 10)).toBe(10);
    expect(() => invoke("codepal:set-quota-refresh-interval", 1)).toThrow();
    const readers = [readCursorQuota, readCodexQuota, readAntigravityQuota];
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    readers.forEach((read) => expect(read).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(60_000);
    readers.forEach((read) => expect(read).toHaveBeenCalledTimes(2));
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ pins, refreshMinutes: 10 });
    runtime.stopMenu();
    vi.mocked(ipcMain.handle).mockClear();
    runtime = registerAccountQuotaIpc(options);
    expect(invoke("codepal:get-quota-refresh-interval")).toBe(10);
  });

  it("honours a disabled legacy pin without starting a background CLI", async () => {
    expect(start(false)).toEqual({ pins: [] });
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(readCursorQuota).not.toHaveBeenCalled();
  });

  it("recovers from a failed first read on the next visit without waiting five minutes", async () => {
    vi.mocked(readCursorQuota).mockResolvedValueOnce({ status: "unavailable", windows: [] });
    start(true);
    expect((await readPage()).status).toBe("unavailable");
    vi.setSystemTime(checkedAt + 60_000);
    expect((await readPage()).status).toBe("ready");
    expect(readCursorQuota).toHaveBeenCalledTimes(2);
  });

  it("labels a previous reading after an authenticated timeout, and retries on manual refresh", async () => {
    start(true);
    await readPage();
    vi.setSystemTime(checkedAt + 30 * 60_000);
    vi.mocked(readCursorQuota).mockResolvedValueOnce({ status: "unavailable", windows: [], accountKey: "account-A" });
    expect(await readPage()).toMatchObject({ status: "stale", checkedAt, windows });
    const menu = vi.mocked(ipcMain.handle).mock.calls.find(([channel]) => channel === "codepal:get-quota-menu-display")![1];
    const display = await menu({} as Electron.IpcMainInvokeEvent);
    expect(display.tooltip).toMatch(/34% remaining.*[\s\S]+previous reading/);
    expect(display.groups[0].stale).toBe(true);
    vi.setSystemTime(checkedAt + 30 * 60_000 + 10_000);
    expect((await readPage(true)).status).toBe("ready");
  });

  it.each([
    { status: "sign-in" as const, accountKey: undefined },
    { status: "unavailable" as const, accountKey: undefined },
    { status: "unavailable" as const, accountKey: "account-B" },
  ])("discards the previous account's data on $status with key $accountKey", async (result) => {
    start(true);
    await readPage();
    vi.setSystemTime(checkedAt + 31 * 60_000);
    vi.mocked(readCursorQuota).mockResolvedValueOnce({ ...result, windows: [] });
    expect(await readPage()).toEqual({ status: result.status, windows: [] });
  });

  it.each([50, 60])("expires previous readings at the reset date or the one-hour limit (%i min)", async (minutes) => {
    const pool = minutes === 60 ? [{ ...windows[0], resetDay: undefined }] : windows;
    vi.mocked(readCursorQuota).mockResolvedValueOnce({ status: "ready", accountKey: "account-A", checkedAt, windows: pool });
    start(true);
    await readPage();
    vi.mocked(readCursorQuota).mockResolvedValue({ status: "unavailable", accountKey: "account-A", windows: [] });
    vi.setSystemTime(checkedAt + minutes * 60_000 - 1);
    expect((await readPage()).status).toBe("stale");
    vi.setSystemTime(checkedAt + minutes * 60_000);
    expect(await readPage()).toEqual({ status: "unavailable", windows: [] });
  });

  it("preserves Antigravity menu bar quota as stale after a transient timeout and retries in 1 minute", async () => {
    const file = join(dir, "quota-antigravity-pins.json");
    const agPins = [
      { provider: "antigravity", windowId: "gemini-5h", label: "Gemini Models · Five Hour Limit Remaining" },
      { provider: "antigravity", windowId: "gemini-weekly", label: "Gemini Models · Weekly Limit Remaining" },
    ];
    const agWindows = [
      { id: "gemini-5h", label: "Gemini Models · Five Hour Limit Remaining", remainingPercent: 77, resetAt: checkedAt + 3 * 3600_000 },
      { id: "gemini-weekly", label: "Gemini Models · Weekly Limit Remaining", remainingPercent: 45, resetAt: checkedAt + 72 * 3600_000 },
    ];
    writeFileSync(file, JSON.stringify({ pins: agPins, refreshMinutes: 15 }));
    vi.mocked(readAntigravityQuota)
      .mockResolvedValueOnce({ status: "ready", checkedAt, windows: agWindows })
      .mockResolvedValueOnce({ status: "unavailable", windows: [] })
      .mockResolvedValueOnce({ status: "ready", checkedAt: checkedAt + 16 * 60_000, windows: agWindows });

    const onMenuQuotaChange = vi.fn();
    runtime = registerAccountQuotaIpc({ preferencesPath: file, locale: () => "en", onMenuQuotaChange });
    runtime.startMenu();
    await vi.advanceTimersByTimeAsync(0);
    expect(readAntigravityQuota).toHaveBeenCalledTimes(1);

    // Next 15-minute background refresh transiently times out -> should stay stale (not "—")
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(readAntigravityQuota).toHaveBeenCalledTimes(2);
    const staleDisplay = await invoke("codepal:get-quota-menu-display");
    expect(staleDisplay.groups).toEqual([
      { provider: "antigravity", stale: true, columns: [{ top: "77%", bottom: "45%" }] },
    ]);

    // Retries after 1 minute instead of waiting another 15 minutes
    await vi.advanceTimersByTimeAsync(60_000);
    expect(readAntigravityQuota).toHaveBeenCalledTimes(3);
    const recoveredDisplay = await invoke("codepal:get-quota-menu-display");
    expect(recoveredDisplay.groups).toEqual([
      { provider: "antigravity", columns: [{ top: "77%", bottom: "45%" }] },
    ]);
  });

  it("discards stale Antigravity reading on sign-in or after the one-hour stale limit", async () => {
    const file = join(dir, "quota-antigravity-expiry.json");
    const agPins = [
      { provider: "antigravity", windowId: "gemini-5h", label: "Gemini Models · Five Hour Limit Remaining" },
    ];
    const agWindows = [
      { id: "gemini-5h", label: "Gemini Models · Five Hour Limit Remaining", remainingPercent: 77, resetAt: checkedAt + 3 * 3600_000 },
    ];
    writeFileSync(file, JSON.stringify({ pins: agPins }));
    vi.mocked(readAntigravityQuota)
      .mockResolvedValueOnce({ status: "ready", checkedAt, windows: agWindows })
      .mockResolvedValueOnce({ status: "unavailable", windows: [] })
      .mockResolvedValueOnce({ status: "sign-in", windows: [] });

    runtime = registerAccountQuotaIpc({ preferencesPath: file, locale: () => "en", onMenuQuotaChange: vi.fn() });
    runtime.startMenu();
    await vi.advanceTimersByTimeAsync(0);

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    const staleReading = await invoke("codepal:get-account-quota", "antigravity", false);
    expect(staleReading).toMatchObject({ status: "stale", checkedAt, windows: agWindows });

    // Explicit sign-in error clears stale immediately
    await vi.advanceTimersByTimeAsync(60_000);
    const signInDisplay = await invoke("codepal:get-quota-menu-display");
    expect(signInDisplay.groups).toEqual([
      { provider: "antigravity", columns: [{ top: "—" }] },
    ]);
  });

  it("re-reads non-ready Claude quota immediately so integration changes appear without waiting for cache expiry", async () => {
    const file = join(dir, "quota-claude-live.json");
    const readClaudeQuota = vi
      .fn()
      .mockResolvedValueOnce({ status: "unavailable", windows: [] })
      .mockResolvedValueOnce({ status: "awaiting-sync", windows: [] })
      .mockResolvedValueOnce({
        status: "ready",
        checkedAt,
        windows: [{ id: "claude:5h", label: "Claude · 5h", remainingPercent: 80 }],
      });
    runtime = registerAccountQuotaIpc({
      preferencesPath: file,
      locale: () => "zh-CN",
      onMenuQuotaChange: vi.fn(),
      readClaudeQuota,
    });

    expect(await invoke("codepal:get-account-quota", "claude", false)).toEqual({
      status: "unavailable",
      windows: [],
    });
    expect(await invoke("codepal:get-account-quota", "claude", false)).toEqual({
      status: "awaiting-sync",
      windows: [],
    });
    expect(await invoke("codepal:get-account-quota", "claude", false)).toEqual({
      status: "ready",
      checkedAt,
      windows: [{ id: "claude:5h", label: "Claude · 5h", remainingPercent: 80 }],
    });
    expect(readClaudeQuota).toHaveBeenCalledTimes(3);
  });
});

describe("quota trend recording", () => {
  let dir: string;
  const checkedAt = new Date(2026, 11, 7, 9, 0).getTime();

  beforeEach(() => {
    vi.clearAllMocks();
    dir = mkdtempSync(join(tmpdir(), "codepal-quota-trend-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function handler(channel: string) {
    return vi.mocked(ipcMain.handle).mock.calls.find(([name]) => name === channel)![1];
  }

  it("records fresh readings and serves validated history ranges", async () => {
    const record = vi.fn();
    const read = vi.fn(() => ({ enabled: true, samples: [] }));
    vi.mocked(readCodexQuota).mockResolvedValueOnce({
      status: "ready", checkedAt, windows: [{ id: "codex:primary", label: "5h", remainingPercent: 140 }],
    });
    registerAccountQuotaIpc({
      preferencesPath: join(dir, "pins.json"), locale: () => "en", onMenuQuotaChange: vi.fn(), history: { record, read },
    });
    const event = {} as Electron.IpcMainInvokeEvent;
    await handler("codepal:get-account-quota")(event, "codex", true);
    expect(record).toHaveBeenCalledWith([
      { provider: "codex", windowId: "codex:primary", label: "5h", remainingPercent: 100, sampledAt: checkedAt },
    ]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(handler("codepal:get-account-quota-history")(event, 0, 1_000)).toEqual({ enabled: true, samples: [] });
    expect(read).toHaveBeenCalledWith(0, 1_000);
    expect(() => handler("codepal:get-account-quota-history")(event, 10, 0)).toThrow();
    expect(() => handler("codepal:get-account-quota-history")(event, "0", 10)).toThrow();
  });

  it("ingests external Claude readings and fires low and reset quota alerts once per cycle", () => {
    const onQuotaAlert = vi.fn();
    const record = vi.fn();
    const rt = registerAccountQuotaIpc({
      preferencesPath: join(dir, "pins-alerts.json"),
      locale: () => "en",
      onMenuQuotaChange: vi.fn(),
      onQuotaAlert,
      history: { record, read: () => ({ enabled: true, samples: [] }) },
    });
    const resetAt = Date.now() + 60 * 60_000;
    rt.ingestExternalReading("claude", {
      status: "ready",
      checkedAt: 1000,
      windows: [{ id: "claude:5h", label: "Claude · 5h", remainingPercent: 35, resetAt }],
    });
    expect(onQuotaAlert).not.toHaveBeenCalled();

    rt.ingestExternalReading("claude", {
      status: "ready",
      checkedAt: 2000,
      windows: [{ id: "claude:5h", label: "Claude · 5h", remainingPercent: 14, resetAt }],
    });
    expect(onQuotaAlert).toHaveBeenCalledTimes(1);
    expect(onQuotaAlert).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "low", provider: "claude", windowId: "claude:5h", remainingPercent: 14 }),
    );

    // Staying low should not duplicate alerts in the same cycle.
    rt.ingestExternalReading("claude", {
      status: "ready",
      checkedAt: 3000,
      windows: [{ id: "claude:5h", label: "Claude · 5h", remainingPercent: 9, resetAt }],
    });
    expect(onQuotaAlert).toHaveBeenCalledTimes(1);

    // Jumping back to >= 95% fires a reset alert.
    rt.ingestExternalReading("claude", {
      status: "ready",
      checkedAt: 4000,
      windows: [{ id: "claude:5h", label: "Claude · 5h", remainingPercent: 100, resetAt: resetAt + 5 * 3600_000 }],
    });
    expect(onQuotaAlert).toHaveBeenCalledTimes(2);
    expect(onQuotaAlert).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "reset", provider: "claude", windowId: "claude:5h", remainingPercent: 100 }),
    );
    expect(record).toHaveBeenCalledTimes(4);
  });
});
