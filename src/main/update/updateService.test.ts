import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const updaterMocks = vi.hoisted(() => ({
  handlers: new Map<string, (payload?: unknown) => void>(),
  checkForUpdates: vi.fn(async () => undefined),
  downloadUpdate: vi.fn(async () => undefined),
  quitAndInstall: vi.fn(() => undefined),
  setFeedURL: vi.fn(),
}));

vi.mock("electron-updater", () => ({
  default: {
    autoUpdater: {
      autoDownload: true,
      autoInstallOnAppQuit: true,
      on(event: string, handler: (payload?: unknown) => void) {
        updaterMocks.handlers.set(event, handler);
      },
      checkForUpdates: updaterMocks.checkForUpdates,
      downloadUpdate: updaterMocks.downloadUpdate,
      quitAndInstall: updaterMocks.quitAndInstall,
      setFeedURL: updaterMocks.setFeedURL,
    },
  },
}));

import { createUpdateService } from "./updateService";

const ONE_HOUR_MS = 60 * 60 * 1_000;

function emit(event: string, payload?: unknown) {
  updaterMocks.handlers.get(event)?.(payload);
}

describe("createUpdateService", () => {
  let tempDir: string;
  let stateFilePath: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-update-service-"));
    stateFilePath = path.join(tempDir, "update-state.json");
    updaterMocks.handlers.clear();
    updaterMocks.checkForUpdates.mockClear();
    updaterMocks.downloadUpdate.mockClear();
    updaterMocks.quitAndInstall.mockClear();
    updaterMocks.setFeedURL.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("checks at launch and every hour until automatic checks stop", async () => {
    vi.useFakeTimers();
    const service = createUpdateService({
      isPackaged: true,
      currentVersion: "1.0.0",
      stateFilePath,
    });
    updaterMocks.checkForUpdates.mockImplementationOnce(async () => {
      throw new Error("Offline");
    });

    service.initialize();
    service.initialize();

    expect(updaterMocks.checkForUpdates).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(ONE_HOUR_MS - 1);
    expect(service.getState()).toMatchObject({ phase: "error", errorMessage: "Offline" });
    expect(updaterMocks.checkForUpdates).toHaveBeenCalledTimes(1);

    updaterMocks.checkForUpdates.mockImplementationOnce(async () => {
      emit("checking-for-update");
      emit("update-available", { version: "1.0.1" });
    });
    await vi.advanceTimersByTimeAsync(1);
    expect(updaterMocks.checkForUpdates).toHaveBeenCalledTimes(2);
    expect(service.getState()).toMatchObject({ phase: "available", availableVersion: "1.0.1" });
    expect(updaterMocks.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(updaterMocks.quitAndInstall).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(ONE_HOUR_MS);
    expect(updaterMocks.checkForUpdates).toHaveBeenCalledTimes(3);
    service.stopAutomaticChecks();
    await vi.advanceTimersByTimeAsync(ONE_HOUR_MS);
    expect(updaterMocks.checkForUpdates).toHaveBeenCalledTimes(3);
  });

  it("skips automatic checks during another check or while an update is being prepared for installation", async () => {
    vi.useFakeTimers();
    const service = createUpdateService({
      isPackaged: true,
      currentVersion: "1.0.0",
      stateFilePath,
    });
    updaterMocks.checkForUpdates.mockImplementationOnce(async () => {
      emit("checking-for-update");
    });
    service.initialize();
    await vi.advanceTimersByTimeAsync(ONE_HOUR_MS);
    expect(updaterMocks.checkForUpdates).toHaveBeenCalledTimes(1);

    const download = Promise.withResolvers<undefined>();
    updaterMocks.downloadUpdate.mockReturnValueOnce(download.promise);
    emit("update-available", { version: "1.0.1" });
    const request = service.downloadUpdate();
    await vi.advanceTimersByTimeAsync(ONE_HOUR_MS);
    expect(updaterMocks.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(updaterMocks.downloadUpdate).toHaveBeenCalledTimes(1);

    emit("update-downloaded", { version: "1.0.1" });
    download.resolve(undefined);
    await request;
    await vi.advanceTimersByTimeAsync(ONE_HOUR_MS);
    expect(updaterMocks.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(service.getState().phase).toBe("downloaded");
  });

  it("downloads a new version in the background so it is ready to restart", async () => {
    const service = createUpdateService({ isPackaged: true, currentVersion: "1.0.0", stateFilePath });
    updaterMocks.downloadUpdate.mockImplementationOnce(async () => {
      emit("download-progress", { percent: 50 });
      emit("update-downloaded", { version: "1.0.1" });
    });

    emit("update-available", { version: "1.0.1" });
    await vi.waitFor(() => expect(service.getState().phase).toBe("downloaded"));
    expect(updaterMocks.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(updaterMocks.quitAndInstall).not.toHaveBeenCalled();
  });

  it("does not auto-download a skipped version until the skip is cleared", () => {
    fs.writeFileSync(stateFilePath, JSON.stringify({ skippedVersion: "1.0.1" }), "utf8");
    const service = createUpdateService({ isPackaged: true, currentVersion: "1.0.0", stateFilePath });

    emit("update-available", { version: "1.0.1" });
    expect(updaterMocks.downloadUpdate).not.toHaveBeenCalled();

    service.clearSkippedVersion();
    expect(updaterMocks.downloadUpdate).toHaveBeenCalledTimes(1);
  });

  it("surfaces a failed background download as an error", async () => {
    const service = createUpdateService({ isPackaged: true, currentVersion: "1.0.0", stateFilePath });
    updaterMocks.downloadUpdate.mockImplementationOnce(async () => {
      throw new Error("Network down");
    });

    emit("update-available", { version: "1.0.1" });
    await vi.waitFor(() => expect(service.getState()).toMatchObject({ phase: "error", errorMessage: "Network down" }));
  });

  it("configures the GitHub updater feed for packaged builds", () => {
    createUpdateService({
      isPackaged: true,
      currentVersion: "1.0.0",
      stateFilePath,
    });

    expect(updaterMocks.setFeedURL).toHaveBeenCalledWith({
      provider: "github",
      owner: "shamcleren",
      repo: "CodePal",
    });
  });

  it("marks an available update as skipped when the version was previously skipped", () => {
    fs.writeFileSync(stateFilePath, JSON.stringify({ skippedVersion: "1.0.1" }), "utf8");
    const service = createUpdateService({
      isPackaged: true,
      currentVersion: "1.0.0",
      stateFilePath,
    });

    emit("update-available", {
      version: "1.0.1",
      releaseName: "v1.0.1",
      releaseNotes: "Fixes",
      releaseDate: "2026-04-09T00:00:00.000Z",
    });

    expect(service.getState()).toMatchObject({
      phase: "skipped",
      availableVersion: "1.0.1",
      releaseName: "v1.0.1",
      releaseNotes: "Fixes",
      skippedVersion: "1.0.1",
    });
  });

  it("normalizes HTML release notes from GitHub into readable text", () => {
    const service = createUpdateService({
      isPackaged: true,
      currentVersion: "1.0.0",
      stateFilePath,
    });

    emit("update-available", {
      version: "1.0.1",
      releaseNotes:
        '<h2>CodePal v1.0.1</h2><h3>Fixed</h3><ul><li>Fixed &amp; verified updater metadata.</li><li>See <a href="https://example.com">changelog</a>.</li></ul>',
    });

    expect(service.getState().releaseNotes).toBe(
      "CodePal v1.0.1\n\nFixed\n\n- Fixed & verified updater metadata.\n- See changelog (https://example.com).",
    );
  });

  it("normalizes releaseDate when updater metadata parses it as a Date", () => {
    const service = createUpdateService({
      isPackaged: true,
      currentVersion: "1.0.0",
      stateFilePath,
    });

    emit("update-available", {
      version: "1.0.1",
      releaseDate: new Date("2026-06-07T11:51:02.663Z"),
    });

    expect(service.getState()).toMatchObject({
      phase: "available",
      releaseDate: "2026-06-07T11:51:02.663Z",
    });
  });

  it("persists skipped version and restores available state when cleared", () => {
    const service = createUpdateService({
      isPackaged: true,
      currentVersion: "1.0.0",
      stateFilePath,
    });

    emit("update-available", {
      version: "1.0.2",
      releaseNotes: "Notes",
    });
    service.skipVersion();

    expect(service.getState()).toMatchObject({
      phase: "skipped",
      skippedVersion: "1.0.2",
    });
    expect(JSON.parse(fs.readFileSync(stateFilePath, "utf8"))).toEqual({
      skippedVersion: "1.0.2",
    });

    service.clearSkippedVersion();

    expect(service.getState()).toMatchObject({
      phase: "available",
      skippedVersion: null,
      availableVersion: "1.0.2",
    });
  });

  it("tracks download progress and downloaded state", () => {
    const service = createUpdateService({
      isPackaged: true,
      currentVersion: "1.0.0",
      stateFilePath,
    });

    emit("update-available", {
      version: "1.0.3",
      releaseNotes: "Notes",
    });
    emit("download-progress", { percent: 42.2 });

    expect(service.getState()).toMatchObject({
      phase: "downloading",
      downloadPercent: 42,
    });

    emit("update-downloaded", {
      version: "1.0.3",
      releaseNotes: "Notes",
    });

    expect(service.getState()).toMatchObject({
      phase: "downloaded",
      downloadPercent: 100,
    });
  });

  it("ignores stale available updates that are already installed", () => {
    const updateCacheDir = path.join(tempDir, "codepal-updater");
    fs.mkdirSync(path.join(updateCacheDir, "pending"), { recursive: true });
    fs.writeFileSync(path.join(updateCacheDir, "pending", "update-info.json"), "{}", "utf8");
    fs.writeFileSync(path.join(updateCacheDir, "update.zip"), "zip", "utf8");
    fs.writeFileSync(path.join(updateCacheDir, "current.blockmap"), "blockmap", "utf8");
    const service = createUpdateService({
      isPackaged: true,
      currentVersion: "1.3.9",
      stateFilePath,
      updateCacheDir,
    });

    emit("update-available", {
      version: "1.3.9",
      releaseName: "v1.3.9",
      releaseNotes: "Already installed",
    });

    expect(service.getState()).toMatchObject({
      phase: "idle",
      availableVersion: null,
      downloadPercent: null,
      errorMessage: null,
    });
    expect(fs.existsSync(path.join(updateCacheDir, "pending"))).toBe(false);
    expect(fs.existsSync(path.join(updateCacheDir, "update.zip"))).toBe(false);
    expect(fs.existsSync(path.join(updateCacheDir, "current.blockmap"))).toBe(false);
  });

  it("ignores stale downloaded updates that are older than the installed app", () => {
    const updateCacheDir = path.join(tempDir, "codepal-updater");
    fs.mkdirSync(path.join(updateCacheDir, "pending"), { recursive: true });
    fs.writeFileSync(path.join(updateCacheDir, "pending", "update-info.json"), "{}", "utf8");
    const service = createUpdateService({
      isPackaged: true,
      currentVersion: "1.3.10",
      stateFilePath,
      updateCacheDir,
    });

    emit("update-downloaded", {
      version: "1.3.9",
      releaseName: "v1.3.9",
      releaseNotes: "Older pending package",
    });

    expect(service.getState()).toMatchObject({
      phase: "idle",
      availableVersion: null,
      downloadPercent: null,
      errorMessage: null,
    });
    expect(fs.existsSync(path.join(updateCacheDir, "pending"))).toBe(false);
  });

  it("surfaces unsupported state for unpackaged builds", async () => {
    vi.useFakeTimers();
    const service = createUpdateService({
      isPackaged: false,
      currentVersion: "1.0.0",
      stateFilePath,
    });

    service.initialize();
    await vi.advanceTimersByTimeAsync(ONE_HOUR_MS);
    await service.checkForUpdates();

    expect(service.getState()).toMatchObject({
      supported: false,
      phase: "error",
      errorMessage: "In-app updates are only available in packaged macOS builds.",
    });
    expect(updaterMocks.checkForUpdates).not.toHaveBeenCalled();
  });

  it("runs onBeforeInstall before quitting to install", () => {
    const calls: string[] = [];
    updaterMocks.quitAndInstall.mockImplementationOnce(() => {
      calls.push("quitAndInstall");
    });
    const service = createUpdateService({
      isPackaged: true,
      currentVersion: "1.0.0",
      stateFilePath,
      onBeforeInstall: () => {
        calls.push("onBeforeInstall");
      },
    });

    service.installUpdate();

    expect(calls).toEqual(["onBeforeInstall", "quitAndInstall"]);
  });

  it("does not run onBeforeInstall when update install is unsupported", () => {
    const onBeforeInstall = vi.fn();
    const service = createUpdateService({
      isPackaged: false,
      currentVersion: "1.0.0",
      stateFilePath,
      onBeforeInstall,
    });

    service.installUpdate();

    expect(onBeforeInstall).not.toHaveBeenCalled();
    expect(updaterMocks.quitAndInstall).not.toHaveBeenCalled();
  });
});
