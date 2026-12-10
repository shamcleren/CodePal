import { BrowserWindow, screen } from "electron";
import type { Rectangle } from "electron";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const mainDir = dirname(fileURLToPath(import.meta.url));
const POPOVER_WIDTH = 384;
const POPOVER_HEIGHT = 500;
export const TRAY_POPOVER_BLUR_DEBOUNCE_MS = 180;

function preloadPath(): string {
  return join(mainDir, "../preload/index.mjs");
}

export type CreateTrayPopoverWindowOptions = {
  onAutoHide?: () => void;
};

export function createTrayPopoverWindow(options?: CreateTrayPopoverWindowOptions): BrowserWindow {
  const isMac = process.platform === "darwin";
  const win = new BrowserWindow({
    width: POPOVER_WIDTH,
    height: POPOVER_HEIGHT,
    show: false,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    transparent: false,
    hasShadow: true,
    // On macOS, `type: "panel"` creates a non-activating NSPanel so opening or focusing
    // the menu bar popover never activates the full app or pulls the main workspace window forward.
    ...(isMac ? { type: "panel" as const } : {}),
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (isMac) {
    win.setAlwaysOnTop(true, "pop-up-menu");
  }
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  win.on("blur", () => {
    if (!win.isDestroyed() && win.isVisible()) {
      win.hide();
      options?.onAutoHide?.();
    }
  });

  win.webContents.on("before-input-event", (event, input) => {
    if (input.type === "keyDown" && input.key === "Escape" && !win.isDestroyed() && win.isVisible()) {
      event.preventDefault();
      win.hide();
      options?.onAutoHide?.();
    }
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    const base = process.env.ELECTRON_RENDERER_URL.replace(/\/$/, "");
    void win.loadURL(`${base}/?mode=popover`);
  } else {
    void win.loadFile(join(mainDir, "../renderer/index.html"), {
      query: { mode: "popover" },
    });
  }

  return win;
}

export function positionTrayPopoverWindow(win: BrowserWindow, trayBounds: Rectangle): void {
  const hasValidTrayBounds = trayBounds.width > 0 && trayBounds.height > 0;
  const cursorPoint = !hasValidTrayBounds ? screen.getCursorScreenPoint() : null;
  const display = hasValidTrayBounds
    ? screen.getDisplayMatching(trayBounds)
    : screen.getDisplayNearestPoint(cursorPoint ?? { x: 0, y: 0 });
  const workArea = display.workArea;
  const [winWidth, winHeight] = win.getSize();

  const anchorX = hasValidTrayBounds
    ? trayBounds.x + trayBounds.width / 2
    : (cursorPoint?.x ?? workArea.x + workArea.width - winWidth / 2 - 12);
  const centeredX = Math.round(anchorX - winWidth / 2);
  const minX = workArea.x + 8;
  const maxX = Math.max(minX, workArea.x + workArea.width - winWidth - 8);
  const x = Math.max(minX, Math.min(maxX, centeredX));

  const belowY = hasValidTrayBounds
    ? Math.round(trayBounds.y + trayBounds.height + 6)
    : workArea.y + 6;
  const fitsBelow = belowY + winHeight <= workArea.y + workArea.height - 8;
  const y = fitsBelow
    ? Math.max(workArea.y + 4, belowY)
    : Math.max(workArea.y + 8, Math.round((hasValidTrayBounds ? trayBounds.y : workArea.y + workArea.height) - winHeight - 6));

  win.setPosition(x, y, false);
}
