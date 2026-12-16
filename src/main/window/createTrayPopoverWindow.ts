import { app, BrowserWindow, screen } from "electron";
import type { Rectangle } from "electron";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveEffectiveWorkArea } from "./createFloatingWindow";

const mainDir = dirname(fileURLToPath(import.meta.url));
const POPOVER_WIDTH = 384;
const POPOVER_HEIGHT = 500;
export const TRAY_POPOVER_BLUR_DEBOUNCE_MS = 250;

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
    // the menu bar popover never raises a background main workspace window.
    ...(isMac ? { type: "panel" as const, acceptFirstMouse: true } : {}),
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
  // The non-activating panel can join other Spaces without changing the main app's activation policy.
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: isMac });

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

export function showTrayPopoverWindow(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  if (process.platform === "darwin" && typeof win.showInactive === "function") {
    // Order the non-activating NSPanel to the front first so background main
    // windows stay behind other apps in z-order, then focus the panel so
    // clicking anywhere outside reliably fires `blur` (and Escape dismisses it).
    win.showInactive();
    app?.focus?.({ steal: true });
    win.focus();
    return;
  }
  win.show();
  if (process.platform !== "darwin") {
    win.focus();
  }
}

export function positionTrayPopoverWindow(win: BrowserWindow, trayBounds: Rectangle): void {
  const hasValidTrayBounds = trayBounds.width > 0 && trayBounds.height > 0;
  const cursorPoint = !hasValidTrayBounds ? screen.getCursorScreenPoint() : null;
  const primary =
    typeof screen.getPrimaryDisplay === "function" ? screen.getPrimaryDisplay() : undefined;
  const display = hasValidTrayBounds
    ? screen.getDisplayMatching(trayBounds)
    : screen.getDisplayNearestPoint(cursorPoint ?? { x: 0, y: 0 });
  const workArea = resolveEffectiveWorkArea(display, primary);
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
