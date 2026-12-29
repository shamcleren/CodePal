import { promises as fsp } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { _electron as electron } from "@playwright/test";
import type { ResponseTarget } from "../../../src/shared/sessionTypes";
import { getFreePort } from "./getFreePort";

const repoRoot = process.cwd();

export type LaunchCodePalOptions = {
  actionResponseTarget: ResponseTarget;
  /**
   * Optional fixed HOME for the spawned CodePal. When omitted, `launchCodePal`
   * creates an isolated temp HOME and cleans it up in `close()` — required so
   * tests don't inherit the developer's real `~/.codepal` (which can include
   * tens of MB of accumulated history and push renderer bootstrap past the
   * 15s heading-visible timeout).
   */
  homeDir?: string;
  extraEnv?: Record<string, string>;
  mainModule?: string;
  packagedExecutable?: string;
};

export type LaunchedCodePal = {
  app: ElectronApplication;
  ipcTarget: Extract<ResponseTarget, { host: string; port: number }>;
  close: () => Promise<void>;
};

async function waitForTcpListener(host: string, port: number): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const connected = await new Promise<boolean>((resolve) => {
      const socket = net.connect({ host, port }, () => {
        socket.end();
        resolve(true);
      });
      socket.once("error", () => resolve(false));
    });
    if (connected) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for CodePal IPC TCP listener: ${host}:${port}`);
}

export async function launchCodePal(
  options: LaunchCodePalOptions,
): Promise<LaunchedCodePal> {
  const mainJs = options.mainModule ?? path.join(repoRoot, "out/main/main.js");
  const env: NodeJS.ProcessEnv = { ...process.env };

  let resolvedHomeDir = options.homeDir;
  let ownsHomeDir = false;
  if (!resolvedHomeDir) {
    resolvedHomeDir = await fsp.mkdtemp(path.join(os.tmpdir(), "codepal-e2e-home-"));
    ownsHomeDir = true;
  }
  // Cursor's real CLI can use the system Keychain even with an isolated HOME.
  const fixtureBin = path.join(resolvedHomeDir, "codepal-test-bin");
  const fixtureCursor = path.join(fixtureBin, "cursor-agent");
  await fsp.mkdir(fixtureBin, { recursive: true });
  await fsp.copyFile(path.join(repoRoot, "tests/fixtures/cursor/quota-cli.mjs"), fixtureCursor);
  await fsp.chmod(fixtureCursor, 0o755);
  // Tests that exercise quota reads supply their own working CLI fixtures.
  if (!options.extraEnv?.PATH && process.platform !== "win32") {
    for (const name of ["codex", "agy"]) {
      await fsp.writeFile(path.join(fixtureBin, name), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    }
  }

  const ipcTarget = {
    mode: "socket" as const,
    host: "127.0.0.1",
    port: await getFreePort(),
  };
  delete env.ELECTRON_RENDERER_URL;
  delete env.CODEPAL_SOCKET_PATH;
  delete env.CODEPAL_IPC_PORT;
  delete env.CODEPAL_IPC_HOST;
  delete env.CODEPAL_ACTION_RESPONSE_SOCKET_PATH;
  delete env.CODEPAL_ACTION_RESPONSE_HOST;
  delete env.CODEPAL_ACTION_RESPONSE_PORT;

  const actionResponseEnv =
    "socketPath" in options.actionResponseTarget
      ? {
          CODEPAL_ACTION_RESPONSE_MODE: "socket",
          CODEPAL_ACTION_RESPONSE_SOCKET_PATH: options.actionResponseTarget.socketPath,
        }
      : {
          CODEPAL_ACTION_RESPONSE_MODE: "socket",
          CODEPAL_ACTION_RESPONSE_HOST: options.actionResponseTarget.host,
          CODEPAL_ACTION_RESPONSE_PORT: String(options.actionResponseTarget.port),
        };

  const app = await electron.launch({
    ...(options.packagedExecutable ? { executablePath: options.packagedExecutable } : {}),
    args: options.packagedExecutable
      ? ["--user-data-dir=" + path.join(resolvedHomeDir, "Library", "Application Support", "CodePal")]
      : [mainJs],
    cwd: repoRoot,
    env: {
      ...env,
      HOME: resolvedHomeDir,
      USERPROFILE: resolvedHomeDir,
      CODEPAL_HOME_DIR: resolvedHomeDir,
      CODEPAL_E2E_SILENT: "1",
      ...options.extraEnv,
      PATH: [fixtureBin, options.extraEnv?.PATH ?? env.PATH].filter(Boolean).join(path.delimiter),
      CODEPAL_IPC_HOST: ipcTarget.host,
      CODEPAL_IPC_PORT: String(ipcTarget.port),
      ...actionResponseEnv,
    },
  });

  await waitForTcpListener(ipcTarget.host, ipcTarget.port);

  return {
    app,
    ipcTarget,
    close: async () => {
      await app.close().catch(() => undefined);
      if (ownsHomeDir && resolvedHomeDir) {
        await fsp.rm(resolvedHomeDir, { recursive: true, force: true }).catch(() => undefined);
      }
    },
  };
}

/** Session-focused scenarios exercise the same workbench switch as a user. */
export async function openSessions(page: Page) {
  const tabs = page.locator(".workbench-tabs");
  if (!await tabs.isVisible()) {
    await page.getByRole("navigation").getByRole("button", { name: /^(Workbench|工作台)$/ }).click();
  }
  await tabs.getByRole("button", { name: /^(Sessions|会话)$/ }).click();
}
