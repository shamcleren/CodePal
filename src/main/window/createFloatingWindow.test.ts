import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  browserWindowMock: vi.fn(),
  getPrimaryDisplay: vi.fn(),
  getDisplayMatching: vi.fn(),
}));

vi.mock("electron", () => ({
  BrowserWindow: mocks.browserWindowMock,
  screen: {
    getPrimaryDisplay: mocks.getPrimaryDisplay,
    getDisplayMatching: mocks.getDisplayMatching,
  },
}));

describe("createFloatingWindow", () => {
  beforeEach(() => {
    mocks.browserWindowMock.mockReset();
    mocks.getPrimaryDisplay.mockReset();
    mocks.getDisplayMatching.mockReset();
    mocks.getPrimaryDisplay.mockReturnValue({
      workArea: { x: 51, y: 33, width: 1677, height: 1084 },
    });
    mocks.getDisplayMatching.mockReturnValue({
      workArea: { x: 1728, y: -1110, width: 1080, height: 1890 },
    });
    mocks.browserWindowMock.mockImplementation(function () {
      return {
        loadURL: vi.fn(),
        loadFile: vi.fn(),
        on: vi.fn(),
        isDestroyed: vi.fn(() => false),
        isFullScreen: vi.fn(() => false),
        isSimpleFullScreen: vi.fn(() => false),
        getBounds: vi.fn(() => ({ x: 100, y: 100, width: 960, height: 790 })),
        setBounds: vi.fn(),
      };
    });
    vi.unstubAllEnvs();
  });

  it("creates the main floating panel centered in workArea with integrated macOS titlebar", async () => {
    const { createFloatingWindow, MAC_TRAFFIC_LIGHT_POSITION } = await import("./createFloatingWindow");

    createFloatingWindow();

    expect(mocks.browserWindowMock).toHaveBeenCalledWith(
      expect.objectContaining({
        width: 960,
        height: 790,
        minWidth: 520,
        minHeight: 640,
        show: false,
        ...(process.platform === "darwin"
          ? {
              titleBarStyle: "hiddenInset",
              trafficLightPosition: MAC_TRAFFIC_LIGHT_POSITION,
            }
          : {}),
      }),
    );
  });

  it("clamps a window overlapping the top macOS menu bar on a portrait monitor back into workArea", async () => {
    const { clampBoundsToWorkArea, ensureWindowWithinWorkArea } = await import("./createFloatingWindow");

    const portraitWorkArea = { x: 1728, y: -1110, width: 1080, height: 1890 };
    expect(
      clampBoundsToWorkArea({ x: 1728, y: -1140, width: 1080, height: 1920 }, portraitWorkArea),
    ).toEqual({
      x: 1728,
      y: -1110,
      width: 1080,
      height: 1890,
    });

    const setBounds = vi.fn();
    ensureWindowWithinWorkArea({
      isDestroyed: () => false,
      isFullScreen: () => false,
      isSimpleFullScreen: () => false,
      getBounds: () => ({ x: 1728, y: -1140, width: 1080, height: 1920 }),
      setBounds,
    } as never);

    expect(setBounds).toHaveBeenCalledWith(
      { x: 1728, y: -1110, width: 1080, height: 1890 },
      false,
    );
  });

  it("does not fight intentional native fullscreen windows", async () => {
    const { ensureWindowWithinWorkArea } = await import("./createFloatingWindow");
    const setBounds = vi.fn();

    ensureWindowWithinWorkArea({
      isDestroyed: () => false,
      isFullScreen: () => true,
      isSimpleFullScreen: () => false,
      getBounds: () => ({ x: 1728, y: -1140, width: 1080, height: 1920 }),
      setBounds,
    } as never);

    expect(setBounds).not.toHaveBeenCalled();
  });
});
