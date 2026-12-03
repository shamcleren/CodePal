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

  it("restores a previous pin and shares a single reading between the menu and page for half an hour", async () => {
    expect(start(true)).toEqual({ pins: [pin] });
    expect(await readPage(true)).toEqual({ status: "ready", checkedAt, windows });
    await vi.advanceTimersByTimeAsync(29 * 60_000);
    expect(readCursorQuota).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(readCursorQuota).toHaveBeenCalledTimes(2);
    expect(readCodexQuota).not.toHaveBeenCalled();
    expect(readAntigravityQuota).not.toHaveBeenCalled();
  });

  it("persists provider-specific intervals, keeps existing pins, and reschedules pinned lookups", async () => {
    start(true);
    await readPage();
    expect(invoke("codepal:get-quota-refresh-intervals")).toEqual({ codex: 5, cursor: 30, antigravity: 5 });
    expect(invoke("codepal:set-quota-refresh-interval", "cursor", 15)).toEqual({ codex: 5, cursor: 15, antigravity: 5 });
    expect(() => invoke("codepal:set-quota-refresh-interval", "cursor", 1)).toThrow();
    await vi.advanceTimersByTimeAsync(14 * 60_000);
    expect(readCursorQuota).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(readCursorQuota).toHaveBeenCalledTimes(2);
    expect(readCodexQuota).not.toHaveBeenCalled();
    expect(readAntigravityQuota).not.toHaveBeenCalled();
    const file = join(dir, "quota-menu-pins.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ pins: [pin], refreshIntervals: { codex: 5, cursor: 15, antigravity: 5 } });
    runtime?.stopMenu();
    vi.mocked(ipcMain.handle).mockClear();
    runtime = registerAccountQuotaIpc({ preferencesPath: file, locale: () => "en", onMenuQuotaChange: vi.fn() });
    expect(invoke("codepal:get-quota-refresh-intervals")).toEqual({ codex: 5, cursor: 15, antigravity: 5 });
  });

  it("honours a disabled legacy pin without starting a background CLI", async () => {
    expect(start(false)).toEqual({ pins: [] });
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(readCursorQuota).not.toHaveBeenCalled();
  });

  it("recovers from a failed first read on the next visit without waiting half an hour", async () => {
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
});
