import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("main process startup safety", () => {
  it("does not mutate third-party agent config during app startup", () => {
    const mainSource = fs.readFileSync(path.resolve(process.cwd(), "src/main/main.ts"), "utf8");

    expect(mainSource).not.toContain(".autoMigrateExistingCodePalHooks(");
    expect(mainSource).not.toContain(".autoInstallMissingSupportedHooks(");
  });

  it("uses the user data settings file in development and packaged builds", () => {
    const mainSource = fs.readFileSync(path.resolve(process.cwd(), "src/main/main.ts"), "utf8");
    const startupStart = mainSource.indexOf("void app.whenReady().then(async () => {");
    const startupSource = mainSource.slice(
      startupStart,
      mainSource.indexOf("const settingsService = createSettingsService(", startupStart),
    );

    expect(startupSource).toContain("resolveWritableSettingsPath({");
    expect(startupSource).toContain("userDataPath: app.getPath(\"userData\")");
    expect(startupSource).not.toContain("settings-dev.yaml");
  });

  it("restores retired routing but never starts or exposes a request proxy", () => {
    const source = fs.readFileSync(path.resolve(process.cwd(), "src/main/main.ts"), "utf8");
    expect(source).toContain("restoreRetiredGatewayClients(");
    expect(source).not.toContain("createClaudeDesktopGatewayServer");
    expect(source).not.toContain('ipcMain.handle("codepal:start-provider-gateway"');
    expect(source).not.toContain('ipcMain.handle("codepal:get-provider-gateway-status"');
  });

  it("keeps usage overview IPC available if history pricing has already closed", () => {
    const mainSource = fs.readFileSync(path.resolve(process.cwd(), "src/main/main.ts"), "utf8");
    const usageOverviewStart = mainSource.indexOf("function usageOverviewForRenderer(");
    const usageOverviewEnd = mainSource.indexOf("function broadcastUpdateState(", usageOverviewStart);
    const usageOverviewSource = mainSource.slice(usageOverviewStart, usageOverviewEnd);

    expect(usageOverviewSource).toContain("currentHistoryStore.getModelPricing()");
    expect(usageOverviewSource).toContain('error.message !== "History store is closed"');
    expect(usageOverviewSource).toContain("throw error");
  });
});
