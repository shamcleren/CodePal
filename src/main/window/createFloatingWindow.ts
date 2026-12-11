import { BrowserWindow, screen } from "electron";
import type { Rectangle } from "electron";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const mainDir = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_WORKSPACE_WIDTH = 960;
export const DEFAULT_WORKSPACE_HEIGHT = 790;
export const MAC_TRAFFIC_LIGHT_POSITION = { x: 16, y: 15 } as const;
const FALLBACK_MAC_MENUBAR_INSET = 32;

type DisplayBoundsLike = {
  bounds?: Rectangle;
  workArea: Rectangle;
};

/**
 * On macOS (especially macOS 26 Tahoe with multiple displays), secondary monitors
 * still render a ~30px Window Server menu bar at the top while `NSScreen.visibleFrame`
 * (Electron's `display.workArea`) often reports `workArea.y === bounds.y` (0 top inset).
 * Reserve the menu bar inset so the window's top edge and traffic lights never clip behind it.
 */
export function resolveEffectiveWorkArea(
  display: DisplayBoundsLike,
  primaryDisplay?: DisplayBoundsLike | null,
  isMac = process.platform === "darwin",
): Rectangle {
  const workArea = display.workArea;
  if (!isMac || !display.bounds) {
    return workArea;
  }
  const reportedTopInset = workArea.y - display.bounds.y;
  if (reportedTopInset > 0) {
    return workArea;
  }
  const primaryTopInset = primaryDisplay?.bounds
    ? primaryDisplay.workArea.y - primaryDisplay.bounds.y
    : 0;
  const safeTopInset =
    primaryTopInset >= 24 && primaryTopInset <= 44
      ? primaryTopInset
      : FALLBACK_MAC_MENUBAR_INSET;
  return {
    x: workArea.x,
    y: workArea.y + safeTopInset,
    width: workArea.width,
    height: Math.max(1, workArea.height - safeTopInset),
  };
}

function preloadPath(): string {
  return join(mainDir, "../preload/index.mjs");
}

export function clampBoundsToWorkArea(bounds: Rectangle, workArea: Rectangle): Rectangle {
  const width = Math.min(Math.max(1, Math.round(bounds.width)), Math.max(1, Math.round(workArea.width)));
  const height = Math.min(Math.max(1, Math.round(bounds.height)), Math.max(1, Math.round(workArea.height)));
  const minX = Math.round(workArea.x);
  const maxX = Math.max(minX, Math.round(workArea.x + workArea.width - width));
  const minY = Math.round(workArea.y);
  const maxY = Math.max(minY, Math.round(workArea.y + workArea.height - height));
  const x = Math.max(minX, Math.min(maxX, Math.round(bounds.x)));
  const y = Math.max(minY, Math.min(maxY, Math.round(bounds.y)));
  return { x, y, width, height };
}

export function computeInitialWorkspaceBounds(workArea: Rectangle): Rectangle {
  const width = Math.min(DEFAULT_WORKSPACE_WIDTH, Math.max(1, Math.round(workArea.width)));
  const height = Math.min(DEFAULT_WORKSPACE_HEIGHT, Math.max(1, Math.round(workArea.height)));
  const x = Math.round(workArea.x + (workArea.width - width) / 2);
  const y = Math.round(workArea.y + (workArea.height - height) / 2);
  return clampBoundsToWorkArea({ x, y, width, height }, workArea);
}

function getDisplayWorkAreaForBounds(bounds: Rectangle): Rectangle | null {
  if (!screen || typeof screen.getDisplayMatching !== "function") {
    return null;
  }
  const primary = typeof screen.getPrimaryDisplay === "function" ? screen.getPrimaryDisplay() : undefined;
  const display = screen.getDisplayMatching(bounds) ?? primary;
  if (!display?.workArea) {
    return null;
  }
  return resolveEffectiveWorkArea(display, primary);
}

function isWindowFullscreen(win: BrowserWindow): boolean {
  const nativeFs = typeof win.isFullScreen === "function" && win.isFullScreen();
  const simpleFs = typeof win.isSimpleFullScreen === "function" && win.isSimpleFullScreen();
  return nativeFs || simpleFs;
}

export function ensureWindowWithinWorkArea(win: BrowserWindow): void {
  if (!win || (typeof win.isDestroyed === "function" && win.isDestroyed())) {
    return;
  }
  if (isWindowFullscreen(win)) {
    return;
  }
  if (typeof win.getBounds !== "function" || typeof win.setBounds !== "function") {
    return;
  }
  const bounds = win.getBounds();
  const workArea = getDisplayWorkAreaForBounds(bounds);
  if (!workArea) {
    return;
  }
  const clamped = clampBoundsToWorkArea(bounds, workArea);
  if (
    clamped.x !== bounds.x ||
    clamped.y !== bounds.y ||
    clamped.width !== bounds.width ||
    clamped.height !== bounds.height
  ) {
    win.setBounds(clamped, false);
  }
}

function ensureTopEdgeWithinWorkArea(win: BrowserWindow): void {
  if (!win || (typeof win.isDestroyed === "function" && win.isDestroyed())) {
    return;
  }
  if (isWindowFullscreen(win)) {
    return;
  }
  if (typeof win.getBounds !== "function" || typeof win.setBounds !== "function") {
    return;
  }
  const bounds = win.getBounds();
  const workArea = getDisplayWorkAreaForBounds(bounds);
  if (!workArea) {
    return;
  }
  if (bounds.y < workArea.y || bounds.height > workArea.height) {
    const nextHeight = Math.min(bounds.height, workArea.height);
    const nextY = Math.max(workArea.y, Math.min(bounds.y, workArea.y + workArea.height - nextHeight));
    win.setBounds(
      {
        x: bounds.x,
        y: Math.round(nextY),
        width: bounds.width,
        height: Math.round(nextHeight),
      },
      false,
    );
  }
}

export function createFloatingWindow(): BrowserWindow {
  const isMac = process.platform === "darwin";
  const primaryDisplay =
    screen && typeof screen.getPrimaryDisplay === "function"
      ? screen.getPrimaryDisplay()
      : undefined;
  const primaryWorkArea = primaryDisplay?.workArea
    ? resolveEffectiveWorkArea(primaryDisplay, primaryDisplay)
    : undefined;
  const initialBounds = primaryWorkArea ? computeInitialWorkspaceBounds(primaryWorkArea) : null;

  const win = new BrowserWindow({
    width: initialBounds?.width ?? DEFAULT_WORKSPACE_WIDTH,
    height: initialBounds?.height ?? DEFAULT_WORKSPACE_HEIGHT,
    ...(initialBounds ? { x: initialBounds.x, y: initialBounds.y } : {}),
    minWidth: 520,
    minHeight: 640,
    show: false,
    ...(isMac
      ? {
          // Keep the green button on the current desktop, where macOS reserves the menu bar.
          fullscreenable: false,
          titleBarStyle: "hiddenInset" as const,
          trafficLightPosition: { ...MAC_TRAFFIC_LIGHT_POSITION },
        }
      : {}),
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      // ESM preload (`out/preload/index.mjs`) does not load under the default sandbox; `window.codepal` stays undefined.
      sandbox: false,
    },
  });

  if (typeof win.on === "function") {
    win.on("show", () => ensureWindowWithinWorkArea(win));
    win.on("maximize", () => ensureWindowWithinWorkArea(win));
    win.on("restore", () => ensureWindowWithinWorkArea(win));
    win.on("leave-full-screen", () => ensureWindowWithinWorkArea(win));
    win.on("focus", () => ensureTopEdgeWithinWorkArea(win));
    win.on("moved", () => ensureTopEdgeWithinWorkArea(win));
    win.on("resized", () => ensureTopEdgeWithinWorkArea(win));
    if (screen && typeof screen.on === "function") {
      const onDisplayChanged = () => ensureTopEdgeWithinWorkArea(win);
      screen.on("display-metrics-changed", onDisplayChanged);
      win.on("closed", () => {
        screen.removeListener?.("display-metrics-changed", onDisplayChanged);
      });
    }
  }

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(join(mainDir, "../renderer/index.html"));
  }

  return win;
}
