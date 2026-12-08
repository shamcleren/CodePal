import { BrowserWindow, screen } from "electron";
import type { Rectangle } from "electron";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const mainDir = dirname(fileURLToPath(import.meta.url));
const POPOVER_WIDTH = 384;
const POPOVER_HEIGHT = 500;

function preloadPath(): string {
  return join(mainDir, "../preload/index.mjs");
}

export function createTrayPopoverWindow(): BrowserWindow {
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
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  win.on("blur", () => {
    if (!win.isDestroyed() && win.isVisible()) {
      win.hide();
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
  const display = screen.getDisplayMatching(trayBounds);
  const workArea = display.workArea;
  const [winWidth, winHeight] = win.getSize();

  const centeredX = Math.round(trayBounds.x + trayBounds.width / 2 - winWidth / 2);
  const minX = workArea.x + 8;
  const maxX = workArea.x + workArea.width - winWidth - 8;
  const x = Math.max(minX, Math.min(maxX, centeredX));

  const belowY = Math.round(trayBounds.y + trayBounds.height + 6);
  const fitsBelow = belowY + winHeight <= workArea.y + workArea.height - 8;
  const y = fitsBelow
    ? Math.max(workArea.y + 4, belowY)
    : Math.max(workArea.y + 8, Math.round(trayBounds.y - winHeight - 6));

  win.setPosition(x, y, false);
}
