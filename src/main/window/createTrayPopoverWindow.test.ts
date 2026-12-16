import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const webContentsListeners = new Map<string, (...args: unknown[]) => void>();
  const setAlwaysOnTop = vi.fn();
  const setVisibleOnAllWorkspaces = vi.fn();
  const hide = vi.fn();
  const loadURL = vi.fn();
  const loadFile = vi.fn();
  const setPosition = vi.fn();
  const browserWindowMock = vi.fn(function () {
    return {
      setAlwaysOnTop,
      setVisibleOnAllWorkspaces,
      hide,
      loadURL,
      loadFile,
      setPosition,
      isDestroyed: vi.fn(() => false),
      isVisible: vi.fn(() => true),
      getSize: vi.fn(() => [384, 500]),
      on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
        listeners.set(event, cb);
      }),
      webContents: {
        on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
          webContentsListeners.set(event, cb);
        }),
      },
    };
  });
  const getDisplayMatching = vi.fn();
  const getDisplayNearestPoint = vi.fn();
  const getCursorScreenPoint = vi.fn();
  const appFocus = vi.fn();

  return {
    listeners,
    webContentsListeners,
    setAlwaysOnTop,
    setVisibleOnAllWorkspaces,
    hide,
    loadURL,
    loadFile,
    setPosition,
    browserWindowMock,
    getDisplayMatching,
    getDisplayNearestPoint,
    getCursorScreenPoint,
    appFocus,
  };
});

vi.mock("electron", () => ({
  app: {
    focus: mocks.appFocus,
  },
  BrowserWindow: mocks.browserWindowMock,
  screen: {
    getDisplayMatching: mocks.getDisplayMatching,
    getDisplayNearestPoint: mocks.getDisplayNearestPoint,
    getCursorScreenPoint: mocks.getCursorScreenPoint,
  },
}));

describe("createTrayPopoverWindow", () => {
  beforeEach(() => {
    mocks.listeners.clear();
    mocks.webContentsListeners.clear();
    mocks.setAlwaysOnTop.mockClear();
    mocks.setVisibleOnAllWorkspaces.mockClear();
    mocks.hide.mockClear();
    mocks.loadURL.mockClear();
    mocks.loadFile.mockClear();
    mocks.setPosition.mockClear();
    mocks.browserWindowMock.mockClear();
    mocks.getDisplayMatching.mockReset();
    mocks.getDisplayNearestPoint.mockReset();
    mocks.getCursorScreenPoint.mockReset();
    mocks.appFocus.mockReset();
  });

  it("uses macOS panel type so opening the popover never activates the main workspace window", async () => {
    const { createTrayPopoverWindow } = await import("./createTrayPopoverWindow");
    const onAutoHide = vi.fn();

    createTrayPopoverWindow({ onAutoHide });

    expect(mocks.browserWindowMock).toHaveBeenCalledWith(
      expect.objectContaining({
        width: 384,
        height: 500,
        frame: false,
        skipTaskbar: true,
        ...(process.platform === "darwin" ? { type: "panel" } : {}),
      }),
    );
    if (process.platform === "darwin") {
      expect(mocks.setAlwaysOnTop).toHaveBeenCalledWith(true, "pop-up-menu");
    }
    expect(mocks.setVisibleOnAllWorkspaces).toHaveBeenCalledWith(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: process.platform === "darwin",
    });

    mocks.listeners.get("blur")?.();
    expect(mocks.hide).toHaveBeenCalledTimes(1);
    expect(onAutoHide).toHaveBeenCalledTimes(1);

    const preventDefault = vi.fn();
    mocks.webContentsListeners.get("before-input-event")?.({ preventDefault }, { type: "keyDown", key: "Escape" });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(mocks.hide).toHaveBeenCalledTimes(2);
    expect(onAutoHide).toHaveBeenCalledTimes(2);
  });

  it("falls back to cursor display workArea when tray bounds are empty", async () => {
    const { positionTrayPopoverWindow } = await import("./createTrayPopoverWindow");
    mocks.getCursorScreenPoint.mockReturnValue({ x: 2250, y: -1125 });
    mocks.getDisplayNearestPoint.mockReturnValue({
      workArea: { x: 1728, y: -1110, width: 1080, height: 1890 },
    });

    const win = {
      getSize: () => [384, 500] as [number, number],
      setPosition: mocks.setPosition,
    };
    positionTrayPopoverWindow(win as never, { x: 0, y: 0, width: 0, height: 0 });

    expect(mocks.getDisplayNearestPoint).toHaveBeenCalledWith({ x: 2250, y: -1125 });
    expect(mocks.setPosition).toHaveBeenCalledWith(2058, -1104, false);
  });

  it("shows the macOS panel via showInactive then focuses it so clicking outside reliably fires blur", async () => {
    const { showTrayPopoverWindow } = await import("./createTrayPopoverWindow");
    const order: string[] = [];
    const show = vi.fn(() => order.push("show"));
    const showInactive = vi.fn(() => order.push("showInactive"));
    const focus = vi.fn(() => order.push("win.focus"));
    mocks.appFocus.mockImplementation(() => order.push("app.focus"));
    const win = {
      isDestroyed: () => false,
      show,
      showInactive,
      focus,
    };

    showTrayPopoverWindow(win as never);

    if (process.platform === "darwin") {
      expect(showInactive).toHaveBeenCalledTimes(1);
      expect(show).not.toHaveBeenCalled();
      expect(mocks.appFocus).toHaveBeenCalledWith({ steal: true });
      expect(focus).toHaveBeenCalledTimes(1);
      expect(order).toEqual(["showInactive", "app.focus", "win.focus"]);
    } else {
      expect(show).toHaveBeenCalledTimes(1);
    }
  });
});
