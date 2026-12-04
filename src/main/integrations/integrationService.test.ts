import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createIntegrationService } from "./integrationService";

function writeExecutable(pathname: string, body = "#!/usr/bin/env bash\nexit 0\n") {
  mkdirSync(dirname(pathname), { recursive: true });
  writeFileSync(pathname, body, { mode: 0o755 });
}

function createFixtureLayout() {
  const root = mkdtempSync(join(tmpdir(), "codepal-integrations-"));
  const homeDir = join(root, "home");
  const appRoot = join(root, "app");
  const hookScriptsRoot = join(appRoot, "scripts", "hooks");
  writeExecutable(join(hookScriptsRoot, "cursor-agent-hook.sh"));
  writeExecutable(join(hookScriptsRoot, "codebuddy-hook.sh"));
  const execPath = join(root, "Electron.bin");
  const appPath = appRoot;
  return { root, homeDir, hookScriptsRoot, execPath, appPath };
}

function writeRuntimeWrapperEnv(homeDir: string, execPath: string, appPath: string, packaged = false) {
  const runtimeEnvPath = join(homeDir, ".codepal", "runtime", "active-codepal.env");
  mkdirSync(dirname(runtimeEnvPath), { recursive: true });
  writeFileSync(
    runtimeEnvPath,
    `CODEPAL_PACKAGED=${packaged ? "1" : "0"}\nCODEPAL_EXEC_PATH='${execPath}'\nCODEPAL_APP_PATH='${appPath}'\n`,
  );
}

describe("createIntegrationService", () => {
  afterEach(() => {
    // temp dirs are unique per test run
  });

  it("installs Antigravity monitoring only on request and preserves other hooks on removal", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const service = createIntegrationService({ homeDir, hookScriptsRoot, execPath, appPath, packaged: false });
    const configPath = join(homeDir, ".gemini", "config", "hooks.json");
    const existingGroup = { Stop: [{ command: "custom-hook" }] };
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(configPath, JSON.stringify({ custom: existingGroup }));

    expect(service.autoInstallMissingSupportedHooks().map((result) => result.agentId))
      .not.toContain("antigravity");
    expect(JSON.parse(readFileSync(configPath, "utf8"))).toEqual({ custom: existingGroup });

    expect(service.installHooks("antigravity")).toMatchObject({ changed: true, hookInstalled: true });
    const installed = JSON.parse(readFileSync(configPath, "utf8"));
    const handler = { type: "command", command: `"${join(homeDir, ".codepal", "bin", "antigravity-hook")}"`, timeout: 2 };
    expect(installed).toEqual({
      custom: existingGroup,
      "codepal-session-monitor": { PreInvocation: [handler], Stop: [handler] },
    });
    expect(service.installHooks("antigravity")).toMatchObject({ changed: false, hookInstalled: true });

    installed.addedAfterInstall = existingGroup;
    writeFileSync(configPath, JSON.stringify(installed));
    expect(service.restoreHooks("antigravity")).toMatchObject({ changed: true, hookInstalled: false });
    expect(JSON.parse(readFileSync(configPath, "utf8"))).toEqual({
      custom: existingGroup, addedAfterInstall: existingGroup,
    });
  });

  it("reports listener diagnostics and unconfigured agents by default", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
    });

    service.setListenerDiagnostics({
      mode: "tcp",
      host: "127.0.0.1",
      port: 17371,
    });

    const diagnostics = service.getDiagnostics();

    expect(diagnostics.listener).toEqual({
      mode: "tcp",
      host: "127.0.0.1",
      port: 17371,
    });
    expect(diagnostics.runtime.packaged).toBe(false);
    expect(diagnostics.runtime.executablePath).toBe(execPath);
    expect(diagnostics.runtime.executableLabel).toBe("CodePal 开发构建");
    expect(diagnostics.agents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "claude",
          configExists: false,
          hookInstalled: false,
          health: "not_configured",
          healthLabel: "未配置",
        }),
        expect.objectContaining({
          id: "cursor",
          configExists: false,
          hookInstalled: false,
          health: "not_configured",
          healthLabel: "未配置",
        }),
        expect.objectContaining({
          id: "codex",
          configExists: false,
          hookInstalled: false,
          health: "not_configured",
          healthLabel: "未配置",
          supported: true,
        }),
        expect.objectContaining({
          id: "codebuddy",
          configExists: false,
          hookInstalled: false,
          health: "not_configured",
          healthLabel: "未配置",
        }),
      ]),
    );
  });

  it("installs cursor user hooks idempotently", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
      now: () => 42,
    });

    const first = service.installHooks("cursor");
    const second = service.installHooks("cursor");

    const configPath = join(homeDir, ".cursor", "hooks.json");
    const text = readFileSync(configPath, "utf8");

    expect(first.changed).toBe(true);
    expect(first.hookInstalled).toBe(true);
    expect(second.changed).toBe(false);
    const parsed = JSON.parse(text) as {
      version: number;
      hooks: Record<string, Array<{ command: string }>>;
    };

    expect(parsed).toMatchObject({
      version: 1,
    });
    for (const eventName of [
      "sessionStart",
      "stop",
      "beforeSubmitPrompt",
      "afterAgentResponse",
      "afterAgentThought",
      "beforeReadFile",
      "afterFileEdit",
      "beforeMCPExecution",
      "afterMCPExecution",
      "beforeShellExecution",
      "afterShellExecution",
    ]) {
      expect(parsed.hooks[eventName]).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            command: `"${join(homeDir, ".codepal", "bin", "cursor-hook")}"`,
          }),
        ]),
      );
    }
  });

  it("uninstalls Cursor hooks without a snapshot and preserves later config edits", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const configPath = join(homeDir, ".cursor", "hooks.json");
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(
      configPath,
      JSON.stringify(
        {
          version: 1,
          hooks: {
            sessionStart: [{ command: "echo original" }],
          },
        },
        null,
        2,
      ) + "\n",
    );
    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
      now: () => 101,
    });

    const installed = service.installHooks("cursor");
    const live = JSON.parse(readFileSync(configPath, "utf8"));
    live.hooks.sessionStart.push({ command: "echo added later" });
    live.hooks.afterAgentResponse.push({ command: "echo report" });
    live.labels = ["user"];
    writeFileSync(configPath, JSON.stringify(live));
    unlinkSync(join(homeDir, ".codepal", "restore", "integrations", "cursor.json"));
    const diagnosticsAfterInstall = service.getDiagnostics().agents.find((agent) => agent.id === "cursor");
    const restored = service.restoreHooks("cursor");

    expect(installed.changed).toBe(true);
    expect(diagnosticsAfterInstall?.canRestore).toBe(true);
    expect(restored.changed).toBe(true);
    expect(JSON.parse(readFileSync(configPath, "utf8"))).toEqual({
      version: 1,
      labels: ["user"],
      hooks: {
        sessionStart: [{ command: "echo original" }, { command: "echo added later" }],
        afterAgentResponse: [{ command: "echo report" }],
      },
    });
    expect(restored.diagnostics.canRestore).toBe(false);
    expect(service.restoreHooks("cursor").changed).toBe(false);
  });

  it("uninstalls Claude hooks and recovers the original status line without a snapshot", () => {
    const fixture = createFixtureLayout();
    const { homeDir } = fixture;
    const service = createIntegrationService({ ...fixture, packaged: false });
    const configPath = join(homeDir, ".claude", "settings.json");
    const statusLine = { type: "command", command: "printf '%s' custom" };
    const userHook = { type: "command", command: "echo custom" };
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(configPath, JSON.stringify({ statusLine, hooks: { Stop: [{ hooks: [userHook] }] } }));
    service.installHooks("claude");
    unlinkSync(join(homeDir, ".codepal", "restore", "integrations", "claude.json"));

    expect(service.getDiagnostics().agents.find(({ id }) => id === "claude")?.canRestore).toBe(true);
    expect(service.restoreHooks("claude").changed).toBe(true);
    expect(JSON.parse(readFileSync(configPath, "utf8"))).toEqual({
      statusLine,
      hooks: { Stop: [{ hooks: [userHook] }] },
    });
  });

  it("reinstates only Codex's previous notify setting and leaves other hooks and newer settings", () => {
    const fixture = createFixtureLayout();
    const { homeDir } = fixture;
    const service = createIntegrationService({ ...fixture, packaged: false });
    const configPath = join(homeDir, ".codex", "config.toml");
    const hooksPath = join(homeDir, ".codex", "hooks.json");
    mkdirSync(join(homeDir, ".codex", "sessions"), { recursive: true });
    writeFileSync(configPath, 'notify = ["other-notify"]\n');
    service.installHooks("codex");
    appendFileSync(configPath, 'model = "new-model"\n');
    const customHook = { type: "command", command: "run-other-hook" };
    const codePalHook = { type: "command", command: `"${join(homeDir, ".codepal", "bin", "codex-hook")}"` };
    writeFileSync(hooksPath, JSON.stringify({ hooks: { Stop: [{ hooks: [customHook, codePalHook] }] } }));

    expect(service.getDiagnostics().agents.find(({ id }) => id === "codex")?.canRestore).toBe(true);
    expect(service.restoreHooks("codex").changed).toBe(true);
    expect(readFileSync(configPath, "utf8")).toBe('notify = ["other-notify"]\nmodel = "new-model"\n');
    expect(JSON.parse(readFileSync(hooksPath, "utf8"))).toEqual({ hooks: { Stop: [{ hooks: [customHook] }] } });
  });

  it("installs codebuddy hooks without clobbering existing settings", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const configPath = join(homeDir, ".codebuddy", "settings.json");
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(
      configPath,
      JSON.stringify(
        {
          theme: "dark",
          hooks: {
            SessionStart: [
              {
                hooks: [{ type: "command", command: "echo existing" }],
              },
            ],
          },
        },
        null,
        2,
      ),
    );

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
      now: () => 99,
    });

    const result = service.installHooks("codebuddy");
    const parsed = JSON.parse(readFileSync(configPath, "utf8"));

    expect(result.changed).toBe(true);
    expect(parsed.theme).toBe("dark");
    expect(parsed.hooks.SessionStart).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          hooks: expect.arrayContaining([expect.objectContaining({ command: "echo existing" })]),
        }),
        expect.objectContaining({
          hooks: expect.arrayContaining([
            expect.objectContaining({
              command: `"${join(homeDir, ".codepal", "bin", "codebuddy-hook")}"`,
            }),
          ]),
        }),
      ]),
    );
    expect(parsed.hooks.Notification).toHaveLength(2);
  });

  it("installs claude hooks without clobbering existing settings", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const configPath = join(homeDir, ".claude", "settings.json");
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(
      configPath,
      JSON.stringify(
        {
          theme: "dark",
          hooks: {
            UserPromptSubmit: [
              {
                hooks: [{ type: "command", command: "echo existing" }],
              },
            ],
          },
        },
        null,
        2,
      ),
    );

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
      now: () => 66,
    });

    const result = service.installHooks("claude");
    const parsed = JSON.parse(readFileSync(configPath, "utf8"));

    expect(result.changed).toBe(true);
    expect(parsed.theme).toBe("dark");
    const wrapperHookPath = join(homeDir, ".codepal", "bin", "claude-hook");
    const wrapperStatusLinePath = join(homeDir, ".codepal", "bin", "claude-statusline");
    expect(existsSync(wrapperHookPath)).toBe(true);
    expect(existsSync(wrapperStatusLinePath)).toBe(true);
    expect(parsed.hooks.UserPromptSubmit).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          hooks: expect.arrayContaining([expect.objectContaining({ command: "echo existing" })]),
        }),
        expect.objectContaining({
          hooks: expect.arrayContaining([
            expect.objectContaining({
              command: `"${wrapperHookPath}"`,
            }),
          ]),
        }),
      ]),
    );
    expect(parsed.hooks.SessionStart).toHaveLength(1);
    expect(parsed.hooks.PermissionRequest).toHaveLength(1);
    expect(parsed.hooks.PostToolUse).toHaveLength(1);
    expect(parsed.hooks.PostToolUseFailure).toHaveLength(1);
    expect(parsed.hooks.Stop).toHaveLength(1);
    expect(parsed.statusLine).toEqual({
      type: "command",
      command: `"${wrapperStatusLinePath}"`,
    });
    expect(parsed.env).toBeUndefined();
  });

  it("installs claude hooks without overriding existing provider switch env", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const configPath = join(homeDir, ".claude", "settings.json");
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(
      configPath,
      JSON.stringify(
        {
          env: {
            CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY: "1",
            ANTHROPIC_BASE_URL: "https://ccswitch.example.test",
            ANTHROPIC_AUTH_TOKEN: "ccswitch-token",
            ANTHROPIC_MODEL: "ccswitch-model",
            ANTHROPIC_DEFAULT_SONNET_MODEL: "ccswitch-sonnet",
          },
        },
        null,
        2,
      ),
    );

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
      now: () => 67,
    });

    const result = service.installHooks("claude");
    const parsed = JSON.parse(readFileSync(configPath, "utf8"));

    expect(result.changed).toBe(true);
    expect(parsed.env).toEqual({
      CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY: "1",
      ANTHROPIC_BASE_URL: "https://ccswitch.example.test",
      ANTHROPIC_AUTH_TOKEN: "ccswitch-token",
      ANTHROPIC_MODEL: "ccswitch-model",
      ANTHROPIC_DEFAULT_SONNET_MODEL: "ccswitch-sonnet",
    });
  });

  it("records the latest event status per agent", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: true,
      execPath,
      appPath,
    });

    service.recordEvent("codebuddy", "waiting", 1234);
    service.recordEvent("claude", "running", 1000);
    service.recordEvent("codex", "running", 5678);

    const diagnostics = service.getDiagnostics();
    expect(diagnostics.runtime.packaged).toBe(true);
    expect(diagnostics.runtime.executableLabel).toContain("CodePal 已打包构建");
    const codebuddy = diagnostics.agents.find((agent) => agent.id === "codebuddy");
    expect(codebuddy).toMatchObject({
      lastEventAt: 1234,
      lastEventStatus: "waiting",
    });
    const claude = diagnostics.agents.find((agent) => agent.id === "claude");
    expect(claude).toMatchObject({
      lastEventAt: 1000,
      lastEventStatus: "running",
    });
    const codex = diagnostics.agents.find((agent) => agent.id === "codex");
    expect(codex).toMatchObject({
      lastEventAt: 5678,
      lastEventStatus: "running",
    });
  });

  it("reports active Claude diagnostics when wrapper-based hooks are configured", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const wrapperHookPath = join(homeDir, ".codepal", "bin", "claude-hook");
    const wrapperStatusLinePath = join(homeDir, ".codepal", "bin", "claude-statusline");
    mkdirSync(dirname(wrapperHookPath), { recursive: true });
    writeExecutable(wrapperHookPath);
    writeExecutable(wrapperStatusLinePath);
    mkdirSync(dirname(join(homeDir, ".codepal", "runtime", "active-codepal.env")), { recursive: true });
    writeFileSync(
      join(homeDir, ".codepal", "runtime", "active-codepal.env"),
      `CODEPAL_PACKAGED=0\nCODEPAL_EXEC_PATH='${execPath}'\nCODEPAL_APP_PATH='${appPath}'\n`,
    );
    const configPath = join(homeDir, ".claude", "settings.json");
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(
      configPath,
      JSON.stringify(
        {
          env: {
            CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY: "1",
            ANTHROPIC_BASE_URL: "http://127.0.0.1:15721",
            ANTHROPIC_AUTH_TOKEN: "local-proxy",
            ANTHROPIC_MODEL: "claude-sonnet-4-6",
            ANTHROPIC_DEFAULT_SONNET_MODEL: "claude-sonnet-4-6",
            ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-4-7",
            ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-haiku-4-5",
          },
          hooks: {
            SessionStart: [
              {
                matcher: "*",
                hooks: [
                  {
                    type: "command",
                    command: `"${wrapperHookPath}"`,
                  },
                ],
              },
            ],
            UserPromptSubmit: [
              {
                hooks: [
                  {
                    type: "command",
                    command: `"${wrapperHookPath}"`,
                  },
                ],
              },
            ],
            PermissionRequest: [
              {
                matcher: "*",
                hooks: [
                  {
                    type: "command",
                    command: `"${wrapperHookPath}"`,
                  },
                ],
              },
            ],
            PostToolUse: [
              {
                matcher: "*",
                hooks: [
                  {
                    type: "command",
                    command: `"${wrapperHookPath}"`,
                  },
                ],
              },
            ],
            PostToolUseFailure: [
              {
                matcher: "*",
                hooks: [
                  {
                    type: "command",
                    command: `"${wrapperHookPath}"`,
                  },
                ],
              },
            ],
            Stop: [
              {
                hooks: [
                  {
                    type: "command",
                    command: `"${wrapperHookPath}"`,
                  },
                ],
              },
            ],
            Notification: [
              {
                hooks: [
                  {
                    type: "command",
                    command: `"${wrapperHookPath}"`,
                  },
                ],
              },
            ],
            SessionEnd: [
              {
                hooks: [
                  {
                    type: "command",
                    command: `"${wrapperHookPath}"`,
                  },
                ],
              },
            ],
          },
          statusLine: {
            type: "command",
            command: `"${wrapperStatusLinePath}"`,
          },
        },
        null,
        2,
      ),
    );

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
    });

    const claude = service.getDiagnostics().agents.find((agent) => agent.id === "claude");
    expect(claude).toMatchObject({
      id: "claude",
      supported: true,
      health: "active",
      healthLabel: "正常",
      actionLabel: "修复",
      hookInstalled: true,
      statusMessage: "已配置用户级 Claude hooks 与 statusLine",
      configPath,
      checks: [
        expect.objectContaining({ id: "hooks", ok: true }),
        expect.objectContaining({ id: "statusLine", ok: true }),
      ],
    });
    expect(claude?.checks).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "gatewayModelDiscovery" })]),
    );
  });

  it("reports Claude hooks active without requiring provider gateway env", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const wrapperHookPath = join(homeDir, ".codepal", "bin", "claude-hook");
    const wrapperStatusLinePath = join(homeDir, ".codepal", "bin", "claude-statusline");
    mkdirSync(dirname(wrapperHookPath), { recursive: true });
    writeExecutable(wrapperHookPath);
    writeExecutable(wrapperStatusLinePath);
    mkdirSync(dirname(join(homeDir, ".codepal", "runtime", "active-codepal.env")), { recursive: true });
    writeFileSync(
      join(homeDir, ".codepal", "runtime", "active-codepal.env"),
      `CODEPAL_PACKAGED=0\nCODEPAL_EXEC_PATH='${execPath}'\nCODEPAL_APP_PATH='${appPath}'\n`,
    );
    const configPath = join(homeDir, ".claude", "settings.json");
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(
      configPath,
      JSON.stringify(
        {
          env: {
            EXISTING_VALUE: "preserved",
          },
          hooks: {
            SessionStart: [
              {
                matcher: "*",
                hooks: [{ type: "command", command: `"${wrapperHookPath}"` }],
              },
            ],
            UserPromptSubmit: [{ hooks: [{ type: "command", command: `"${wrapperHookPath}"` }] }],
            Notification: [{ hooks: [{ type: "command", command: `"${wrapperHookPath}"` }] }],
            PermissionRequest: [
              { matcher: "*", hooks: [{ type: "command", command: `"${wrapperHookPath}"` }] },
            ],
            PostToolUse: [
              { matcher: "*", hooks: [{ type: "command", command: `"${wrapperHookPath}"` }] },
            ],
            PostToolUseFailure: [
              { matcher: "*", hooks: [{ type: "command", command: `"${wrapperHookPath}"` }] },
            ],
            Stop: [{ hooks: [{ type: "command", command: `"${wrapperHookPath}"` }] }],
            SessionEnd: [{ hooks: [{ type: "command", command: `"${wrapperHookPath}"` }] }],
          },
          statusLine: {
            type: "command",
            command: `"${wrapperStatusLinePath}"`,
          },
        },
        null,
        2,
      ),
    );

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
    });

    const before = service.getDiagnostics().agents.find((agent) => agent.id === "claude");
    expect(before).toMatchObject({
      health: "active",
      hookInstalled: true,
      statusMessageKey: "integration.message.claude.active",
      checks: [
        expect.objectContaining({ id: "hooks", ok: true }),
        expect.objectContaining({ id: "statusLine", ok: true }),
      ],
    });
    expect(before?.checks).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "gatewayModelDiscovery" })]),
    );

    service.installHooks("claude");
    const after = service.getDiagnostics().agents.find((agent) => agent.id === "claude");
    const parsed = JSON.parse(readFileSync(configPath, "utf8"));

    expect(parsed.env).toEqual({
      EXISTING_VALUE: "preserved",
    });
    expect(after).toMatchObject({
      health: "active",
      hookInstalled: true,
    });
  });

  it("repairs Claude configs by migrating statusLine and adding wrapper hooks", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const configPath = join(homeDir, ".claude", "settings.json");
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(
      configPath,
      JSON.stringify(
        {
          hooks: {
            SessionStart: [
              {
                matcher: "*",
                hooks: [
                  {
                    type: "command",
                    command: `/usr/bin/env -u ELECTRON_RUN_AS_NODE NODE_NO_WARNINGS=1 "/Applications/CodePal.app/Contents/MacOS/CodePal" --codepal-hook claude`,
                  },
                ],
              },
            ],
            UserPromptSubmit: [{ hooks: [{ type: "command", command: `/usr/bin/env -u ELECTRON_RUN_AS_NODE NODE_NO_WARNINGS=1 "/Applications/CodePal.app/Contents/MacOS/CodePal" --codepal-hook claude` }] }],
            Stop: [{ hooks: [{ type: "command", command: `/usr/bin/env -u ELECTRON_RUN_AS_NODE NODE_NO_WARNINGS=1 "/Applications/CodePal.app/Contents/MacOS/CodePal" --codepal-hook claude` }] }],
            Notification: [{ hooks: [{ type: "command", command: `/usr/bin/env -u ELECTRON_RUN_AS_NODE NODE_NO_WARNINGS=1 "/Applications/CodePal.app/Contents/MacOS/CodePal" --codepal-hook claude` }] }],
            SessionEnd: [{ hooks: [{ type: "command", command: `/usr/bin/env -u ELECTRON_RUN_AS_NODE NODE_NO_WARNINGS=1 "/Applications/CodePal.app/Contents/MacOS/CodePal" --codepal-hook claude` }] }],
          },
          statusLine: {
            type: "command",
            command: `/usr/bin/env -u ELECTRON_RUN_AS_NODE NODE_NO_WARNINGS=1 "/Applications/CodePal.app/Contents/MacOS/CodePal" --codepal-hook claude-statusline`,
          },
        },
        null,
        2,
      ),
    );

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
      now: () => 88,
    });

    const before = service.getDiagnostics().agents.find((agent) => agent.id === "claude");
    expect(before).toMatchObject({
      health: "repair_needed",
    });

    const result = service.installHooks("claude");
    const after = service.getDiagnostics().agents.find((agent) => agent.id === "claude");
    const parsed = JSON.parse(readFileSync(configPath, "utf8"));
    const wrapperHookPath = join(homeDir, ".codepal", "bin", "claude-hook");
    const wrapperStatusLinePath = join(homeDir, ".codepal", "bin", "claude-statusline");

    expect(result.changed).toBe(true);
    expect(parsed.statusLine.command).toBe(`"${wrapperStatusLinePath}"`);
    expect(parsed.hooks.SessionStart).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          hooks: expect.arrayContaining([
            expect.objectContaining({ command: `"${wrapperHookPath}"` }),
          ]),
        }),
      ]),
    );
    expect(after).toMatchObject({
      health: "active",
      hookInstalled: true,
    });
  });

  it("chains an existing Claude statusLine command instead of clobbering it", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const configPath = join(homeDir, ".claude", "settings.json");
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(
      configPath,
      JSON.stringify(
        {
          statusLine: {
            type: "command",
            command: "/Users/demo/.vibe-island/bin/vibe-island-statusline",
          },
        },
        null,
        2,
      ),
    );

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
      now: () => 77,
    });

    const result = service.installHooks("claude");
    const parsed = JSON.parse(readFileSync(configPath, "utf8"));
    const wrapperStatusLinePath = join(homeDir, ".codepal", "bin", "claude-statusline");

    expect(result.changed).toBe(true);
    expect(parsed.statusLine.type).toBe("command");
    expect(parsed.statusLine.command).toContain(`"${wrapperStatusLinePath}"`);
    expect(parsed.statusLine.command).toContain("/Users/demo/.vibe-island/bin/vibe-island-statusline");
  });

  it("reports Codex session-log monitoring as active without offering legacy hook enhancement", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const codexSessionsRoot = join(homeDir, ".codex", "sessions");
    mkdirSync(codexSessionsRoot, { recursive: true });

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
    });

    const codex = service.getDiagnostics().agents.find((agent) => agent.id === "codex");
    expect(codex).toMatchObject({
      id: "codex",
      supported: true,
      health: "active",
      healthLabel: "正常",
      actionLabel: "修复",
      actionLabelKey: "integration.action.repair",
      hookInstalled: false,
      statusMessage: "已接入 Codex 监控（基于 session 日志）",
      configPath: codexSessionsRoot,
    });
  });

  it("ignores incompatible legacy Codex hooks.json when session-log monitoring is healthy", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const codexDir = join(homeDir, ".codex");
    const codexSessionsRoot = join(codexDir, "sessions");
    const hooksPath = join(codexDir, "hooks.json");
    mkdirSync(codexSessionsRoot, { recursive: true });
    writeFileSync(hooksPath, JSON.stringify({ hooks: [] }));

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
    });

    const codex = service.getDiagnostics().agents.find((agent) => agent.id === "codex");
    expect(codex).toMatchObject({
      id: "codex",
      health: "active",
      hookInstalled: false,
      statusMessage: "已接入 Codex 监控（基于 session 日志）",
      statusMessageKey: "integration.message.codex.monitoring",
      configPath: codexSessionsRoot,
    });
    expect(codex?.statusMessage).not.toContain("hooks.json");
    expect(codex?.configPath).not.toBe(hooksPath);
  });

  it("keeps Codex session-log monitoring active when legacy hooks are incompatible and config.toml has no notify", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const codexDir = join(homeDir, ".codex");
    const codexSessionsRoot = join(codexDir, "sessions");
    const hooksPath = join(codexDir, "hooks.json");
    const configPath = join(codexDir, "config.toml");
    mkdirSync(codexSessionsRoot, { recursive: true });
    writeFileSync(hooksPath, JSON.stringify({ hooks: [] }));
    writeFileSync(configPath, "model = \"gpt-5\"\n");

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
    });

    const codex = service.getDiagnostics().agents.find((agent) => agent.id === "codex");
    expect(codex).toMatchObject({
      id: "codex",
      health: "active",
      hookInstalled: false,
      statusMessage: "已接入 Codex 监控（基于 session 日志）",
      statusMessageKey: "integration.message.codex.monitoring",
      configPath: codexSessionsRoot,
    });
    expect(codex?.statusMessage).not.toContain("hooks.json");
    expect(codex?.configPath).not.toBe(hooksPath);
    expect(codex?.configPath).not.toBe(configPath);
  });

  it("reports active Codex diagnostics when hooks.json is configured", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const hooksPath = join(homeDir, ".codex", "hooks.json");
    const wrapperPath = join(homeDir, ".codepal", "bin", "codex-hook");
    writeExecutable(wrapperPath);
    writeRuntimeWrapperEnv(homeDir, execPath, appPath);
    mkdirSync(dirname(hooksPath), { recursive: true });
    writeFileSync(
      hooksPath,
      JSON.stringify({
        hooks: {
          SessionStart: [{ hooks: [{ type: "command", command: `"${wrapperPath}"` }] }],
          Stop: [{ hooks: [{ type: "command", command: `"${wrapperPath}"` }] }],
          UserPromptSubmit: [{ hooks: [{ type: "command", command: `"${wrapperPath}"` }] }],
        },
      }),
    );

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
    });

    const codex = service.getDiagnostics().agents.find((agent) => agent.id === "codex");
    expect(codex).toMatchObject({
      id: "codex",
      supported: true,
      health: "active",
      healthLabel: "正常",
      actionLabel: "修复",
      hookInstalled: true,
      statusMessage: "已接入 Codex",
      configPath: hooksPath,
    });
  });

  it("installs codex notify hook idempotently without clobbering existing config", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const configPath = join(homeDir, ".codex", "config.toml");
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(
      configPath,
      [
        'model = "gpt-5.4"',
        "",
        '[projects."/Users/demo"]',
        'trust_level = "trusted"',
        "",
      ].join("\n"),
    );

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
      now: () => 77,
    });

    const first = service.installHooks("codex");
    const second = service.installHooks("codex");
    const text = readFileSync(configPath, "utf8");

    expect(first.changed).toBe(true);
    expect(first.hookInstalled).toBe(true);
    expect(first.backupPath).toBe(`${configPath}.bak.77`);
    expect(second.changed).toBe(false);
    expect(text).toContain('model = "gpt-5.4"');
    expect(text).toContain(
      `notify = ["${join(homeDir, ".codepal", "bin", "codex-hook")}"]`,
    );
    expect(text).toContain('[projects."/Users/demo"]');
    expect(text).toContain('trust_level = "trusted"');
  });

  it("reports active Codex diagnostics when notify hook is configured", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const configPath = join(homeDir, ".codex", "config.toml");
    const wrapperPath = join(homeDir, ".codepal", "bin", "codex-hook");
    writeExecutable(wrapperPath);
    writeRuntimeWrapperEnv(homeDir, execPath, appPath);
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(
      configPath,
      `notify = ["${wrapperPath}"]\n`,
    );

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
    });

    const codex = service.getDiagnostics().agents.find((agent) => agent.id === "codex");
    expect(codex).toMatchObject({
      id: "codex",
      supported: true,
      health: "active",
      healthLabel: "正常",
      actionLabel: "修复",
      hookInstalled: true,
      statusMessage: "已增强 Codex 接入",
      configPath,
    });
  });

  it("refuses to overwrite incompatible existing hook config structures", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const configPath = join(homeDir, ".cursor", "hooks.json");
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(
      configPath,
      JSON.stringify({
        version: 1,
        hooks: [],
      }),
    );

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
    });

    expect(() => service.installHooks("cursor")).toThrow("Cursor hooks.json 结构不兼容");
    expect(JSON.parse(readFileSync(configPath, "utf8"))).toEqual({
      version: 1,
      hooks: [],
    });
  });

  it("reports legacy_path for Cursor when hooks use shell script commands", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const configPath = join(homeDir, ".cursor", "hooks.json");
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(
      configPath,
      JSON.stringify({
        version: 1,
        hooks: {
          sessionStart: [{ command: `"${join(hookScriptsRoot, "cursor-agent-hook.sh")}" sessionStart` }],
          stop: [{ command: `"${join(hookScriptsRoot, "cursor-agent-hook.sh")}" stop` }],
        },
      }),
    );

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
    });

    const cursor = service.getDiagnostics().agents.find((agent) => agent.id === "cursor");
    expect(cursor).toMatchObject({
      health: "legacy_path",
      healthLabel: "待迁移",
      actionLabel: "迁移",
      hookInstalled: true,
    });
  });

  it("reports legacy_path for Cursor when hooks use node bridge mjs commands", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const configPath = join(homeDir, ".cursor", "hooks.json");
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(
      configPath,
      JSON.stringify({
        version: 1,
        hooks: {
          sessionStart: [{ command: "node ./scripts/bridge/cursor-lifecycle.mjs sessionStart" }],
          stop: [{ command: "node ./scripts/bridge/cursor-lifecycle.mjs stop" }],
        },
      }),
    );

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
    });

    const cursor = service.getDiagnostics().agents.find((agent) => agent.id === "cursor");
    expect(cursor).toMatchObject({
      health: "legacy_path",
      hookInstalled: true,
    });
  });

  it("requires wrapper-based Cursor hooks instead of direct GUI app hook commands", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const configPath = join(homeDir, ".cursor", "hooks.json");
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(
      configPath,
      JSON.stringify({
        version: 1,
        hooks: Object.fromEntries(
          [
            "sessionStart",
            "stop",
            "beforeSubmitPrompt",
            "afterAgentResponse",
            "afterAgentThought",
            "beforeReadFile",
            "afterFileEdit",
            "beforeMCPExecution",
            "afterMCPExecution",
            "beforeShellExecution",
            "afterShellExecution",
          ].map((eventName) => [
            eventName,
            [{ command: `"${execPath}" "${appPath}" --codepal-hook cursor` }],
          ]),
        ),
      }),
    );

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
    });

    const cursor = service.getDiagnostics().agents.find((agent) => agent.id === "cursor");
    expect(cursor).toMatchObject({
      health: "repair_needed",
      hookInstalled: false,
      statusMessage: "Cursor hooks.json 与当前 CodePal 要求不一致",
    });
  });

  it("reports Cursor drift as repair_needed when packaged diagnostics only find a dev command", () => {
    const { homeDir, hookScriptsRoot, appPath } = createFixtureLayout();
    const configPath = join(homeDir, ".cursor", "hooks.json");
    const packagedExecPath = "/Applications/CodePal.app/Contents/MacOS/CodePal";
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(
      configPath,
      JSON.stringify({
        version: 1,
        hooks: Object.fromEntries(
          [
            "sessionStart",
            "stop",
            "beforeSubmitPrompt",
            "afterAgentResponse",
            "afterAgentThought",
            "beforeReadFile",
            "afterFileEdit",
            "beforeMCPExecution",
            "afterMCPExecution",
            "beforeShellExecution",
            "afterShellExecution",
          ].map((eventName) => [
            eventName,
            [{ command: `/usr/bin/env -u ELECTRON_RUN_AS_NODE NODE_NO_WARNINGS=1 "/tmp/Electron.bin" "${appPath}" --codepal-hook cursor` }],
          ]),
        ),
      }),
    );

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: true,
      execPath: packagedExecPath,
      appPath,
    });

    const cursor = service.getDiagnostics().agents.find((agent) => agent.id === "cursor");
    expect(cursor).toMatchObject({
      health: "repair_needed",
      hookInstalled: false,
      statusMessage: "Cursor hooks.json 与当前 CodePal 要求不一致",
    });
  });

  it("reports Codex hook drift as repair_needed when hooks exist but do not target CodePal", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const hooksPath = join(homeDir, ".codex", "hooks.json");
    mkdirSync(dirname(hooksPath), { recursive: true });
    writeFileSync(
      hooksPath,
      JSON.stringify({
        hooks: {
          SessionStart: [{ hooks: [{ type: "command", command: "vibe-island --source codex" }] }],
          Stop: [{ hooks: [{ type: "command", command: "vibe-island --source codex" }] }],
          UserPromptSubmit: [{ hooks: [{ type: "command", command: "vibe-island --source codex" }] }],
        },
      }),
    );

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
    });

    const codex = service.getDiagnostics().agents.find((agent) => agent.id === "codex");
    expect(codex).toMatchObject({
      health: "repair_needed",
      hookInstalled: false,
      statusMessage: "Codex hooks.json 与当前 CodePal 要求不一致",
      configPath: hooksPath,
    });
  });

  it("auto-installs only missing supported integrations without modifying drifted configs", () => {
    const { homeDir, hookScriptsRoot, appPath } = createFixtureLayout();
    const packagedExecPath = "/Applications/CodePal.app/Contents/MacOS/CodePal";
    const cursorConfigPath = join(homeDir, ".cursor", "hooks.json");
    mkdirSync(dirname(cursorConfigPath), { recursive: true });
    writeFileSync(
      cursorConfigPath,
      JSON.stringify({
        version: 1,
        hooks: {
          sessionStart: [{ command: `/usr/bin/env -u ELECTRON_RUN_AS_NODE NODE_NO_WARNINGS=1 "/tmp/Electron.bin" "${appPath}" --codepal-hook cursor` }],
          stop: [{ command: `/usr/bin/env -u ELECTRON_RUN_AS_NODE NODE_NO_WARNINGS=1 "/tmp/Electron.bin" "${appPath}" --codepal-hook cursor` }],
        },
      }),
    );

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: true,
      execPath: packagedExecPath,
      appPath,
      now: () => 123,
    });

    const result = service.autoInstallMissingSupportedHooks();

    expect(result.map((item) => item.agentId)).toEqual(["claude", "cursor", "codebuddy", "codex"]);

    const cursor = service.getDiagnostics().agents.find((agent) => agent.id === "cursor");
    expect(cursor).toMatchObject({
      health: "active",
    });

    const claudeConfigPath = join(homeDir, ".claude", "settings.json");
    const codebuddyConfigPath = join(homeDir, ".codebuddy", "settings.json");
    expect(readFileSync(claudeConfigPath, "utf8")).toContain(".codepal/bin/claude-hook");
    expect(readFileSync(codebuddyConfigPath, "utf8")).toContain(".codepal/bin/codebuddy-hook");
    expect(readFileSync(cursorConfigPath, "utf8")).toContain(".codepal/bin/cursor-hook");
    expect(readFileSync(cursorConfigPath, "utf8")).not.toContain("/tmp/Electron.bin");
  });

  it("auto-migrates existing Claude CodePal commands to wrapper scripts on packaged startup", () => {
    const { homeDir, hookScriptsRoot, appPath } = createFixtureLayout();
    const packagedExecPath = "/Applications/CodePal.app/Contents/MacOS/CodePal";
    const claudeConfigPath = join(homeDir, ".claude", "settings.json");
    mkdirSync(dirname(claudeConfigPath), { recursive: true });
    writeFileSync(
      claudeConfigPath,
      JSON.stringify(
        {
          hooks: {
            SessionStart: [
              {
                matcher: "*",
                hooks: [
                  {
                    type: "command",
                    command: `/usr/bin/env -u ELECTRON_RUN_AS_NODE NODE_NO_WARNINGS=1 "${packagedExecPath}" --codepal-hook claude`,
                  },
                ],
              },
            ],
            UserPromptSubmit: [{ hooks: [{ type: "command", command: `/usr/bin/env -u ELECTRON_RUN_AS_NODE NODE_NO_WARNINGS=1 "${packagedExecPath}" --codepal-hook claude` }] }],
            Stop: [{ hooks: [{ type: "command", command: `/usr/bin/env -u ELECTRON_RUN_AS_NODE NODE_NO_WARNINGS=1 "${packagedExecPath}" --codepal-hook claude` }] }],
            Notification: [{ hooks: [{ type: "command", command: `/usr/bin/env -u ELECTRON_RUN_AS_NODE NODE_NO_WARNINGS=1 "${packagedExecPath}" --codepal-hook claude` }] }],
            SessionEnd: [{ hooks: [{ type: "command", command: `/usr/bin/env -u ELECTRON_RUN_AS_NODE NODE_NO_WARNINGS=1 "${packagedExecPath}" --codepal-hook claude` }] }],
          },
          statusLine: {
            type: "command",
            command: `/usr/bin/env -u ELECTRON_RUN_AS_NODE NODE_NO_WARNINGS=1 "${packagedExecPath}" --codepal-hook claude-statusline`,
          },
        },
        null,
        2,
      ),
    );

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: true,
      execPath: packagedExecPath,
      appPath,
      now: () => 456,
    });

    const result = service.autoInstallMissingSupportedHooks();
    const parsed = JSON.parse(readFileSync(claudeConfigPath, "utf8"));

    expect(result.map((item) => item.agentId)).toEqual(["claude", "cursor", "codebuddy", "codex"]);
    expect(parsed.statusLine.command).toContain(".codepal/bin/claude-statusline");
    expect(readFileSync(claudeConfigPath, "utf8")).toContain(".codepal/bin/claude-hook");

    const claude = service.getDiagnostics().agents.find((agent) => agent.id === "claude");
    expect(claude).toMatchObject({
      health: "active",
      hookInstalled: true,
    });
  });

  it("does not rewrite Claude gateway env during startup migration", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const wrapperHookPath = join(homeDir, ".codepal", "bin", "claude-hook");
    const wrapperStatusLinePath = join(homeDir, ".codepal", "bin", "claude-statusline");
    mkdirSync(dirname(wrapperHookPath), { recursive: true });
    writeExecutable(wrapperHookPath);
    writeExecutable(wrapperStatusLinePath);
    mkdirSync(dirname(join(homeDir, ".codepal", "runtime", "active-codepal.env")), { recursive: true });
    writeFileSync(
      join(homeDir, ".codepal", "runtime", "active-codepal.env"),
      `CODEPAL_PACKAGED=0\nCODEPAL_EXEC_PATH='${execPath}'\nCODEPAL_APP_PATH='${appPath}'\n`,
    );
    const configPath = join(homeDir, ".claude", "settings.json");
    mkdirSync(dirname(configPath), { recursive: true });
    const currentHook = { hooks: [{ type: "command", command: `"${wrapperHookPath}"` }] };
    const currentMatchedHook = { matcher: "*", ...currentHook };
    writeFileSync(
      configPath,
      JSON.stringify(
        {
          env: {
            ANTHROPIC_MODEL: "user-sonnet",
            ANTHROPIC_DEFAULT_OPUS_MODEL: "user-opus",
          },
          hooks: {
            SessionStart: [currentMatchedHook],
            UserPromptSubmit: [currentHook],
            Notification: [currentHook],
            PermissionRequest: [currentMatchedHook],
            PostToolUse: [currentMatchedHook],
            PostToolUseFailure: [currentMatchedHook],
            Stop: [currentHook],
            SessionEnd: [currentHook],
          },
          statusLine: {
            type: "command",
            command: `"${wrapperStatusLinePath}"`,
          },
        },
        null,
        2,
      ),
    );

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
      now: () => 987,
    });

    const result = service.autoMigrateExistingCodePalHooks();
    const parsed = JSON.parse(readFileSync(configPath, "utf8"));

    expect(result.map((item) => item.agentId)).toEqual([]);
    expect(parsed.env).toEqual({
      ANTHROPIC_MODEL: "user-sonnet",
      ANTHROPIC_DEFAULT_OPUS_MODEL: "user-opus",
    });
  });

  it("reports legacy_path for CodeBuddy when hooks use shell script commands", () => {
    const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
    const configPath = join(homeDir, ".codebuddy", "settings.json");
    mkdirSync(dirname(configPath), { recursive: true });
    const legacyCommand = `"${join(hookScriptsRoot, "codebuddy-hook.sh")}"`;
    writeFileSync(
      configPath,
      JSON.stringify({
        version: 1,
        hooks: {
          SessionStart: [{ hooks: [{ type: "command", command: legacyCommand }] }],
          UserPromptSubmit: [{ hooks: [{ type: "command", command: legacyCommand }] }],
          SessionEnd: [{ hooks: [{ type: "command", command: legacyCommand }] }],
          Notification: [
            {
              matcher: "permission_prompt",
              hooks: [{ type: "command", command: legacyCommand }],
            },
            { matcher: "idle_prompt", hooks: [{ type: "command", command: legacyCommand }] },
          ],
        },
      }),
    );

    const service = createIntegrationService({
      homeDir,
      hookScriptsRoot,
      packaged: false,
      execPath,
      appPath,
    });

    const codebuddy = service.getDiagnostics().agents.find((agent) => agent.id === "codebuddy");
    expect(codebuddy).toMatchObject({
      health: "legacy_path",
      healthLabel: "待迁移",
      actionLabel: "迁移",
      hookInstalled: true,
    });
  });

  describe.each([
    { id: "qoder" as const, configDir: ".qoder", wrapperName: "qoder-hook" },
    { id: "qwen" as const, configDir: ".qwen", wrapperName: "qwen-hook" },
    { id: "factory" as const, configDir: ".factory", wrapperName: "factory-hook" },
  ])("claude-compatible fork: $id", ({ id, configDir, wrapperName }) => {
    it(`surfaces ${id} as not_configured by default`, () => {
      const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
      const service = createIntegrationService({
        homeDir,
        hookScriptsRoot,
        packaged: false,
        execPath,
        appPath,
      });

      const agent = service.getDiagnostics().agents.find((a) => a.id === id);
      expect(agent).toMatchObject({
        id,
        configExists: false,
        hookInstalled: false,
        health: "not_configured",
        supported: true,
      });
      // Forks should not expose the statusLine check.
      expect(agent?.checks?.some((c) => c.id === "statusLine")).toBeFalsy();
    });

    it(`installs ${id} hooks into ${configDir}/settings.json without statusLine`, () => {
      const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
      const service = createIntegrationService({
        homeDir,
        hookScriptsRoot,
        packaged: false,
        execPath,
        appPath,
        now: () => 100,
      });

      const first = service.installHooks(id);
      const second = service.installHooks(id);

      const configPath = join(homeDir, configDir, "settings.json");
      const wrapperPath = join(homeDir, ".codepal", "bin", wrapperName);
      const parsed = JSON.parse(readFileSync(configPath, "utf8")) as {
        hooks: Record<string, Array<{ hooks: Array<{ command: string }> }>>;
        statusLine?: unknown;
      };

      expect(first.changed).toBe(true);
      expect(first.hookInstalled).toBe(true);
      expect(second.changed).toBe(false);
      expect(existsSync(wrapperPath)).toBe(true);
      expect(parsed.statusLine).toBeUndefined();
      for (const eventName of [
        "SessionStart",
        "UserPromptSubmit",
        "Notification",
        "PermissionRequest",
        "PostToolUse",
        "PostToolUseFailure",
        "Stop",
        "SessionEnd",
      ]) {
        expect(parsed.hooks[eventName]).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              hooks: expect.arrayContaining([
                expect.objectContaining({ command: `"${wrapperPath}"` }),
              ]),
            }),
          ]),
        );
      }
    });

    it(`reports ${id} as active once hooks match`, () => {
      const { homeDir, hookScriptsRoot, execPath, appPath } = createFixtureLayout();
      const service = createIntegrationService({
        homeDir,
        hookScriptsRoot,
        packaged: false,
        execPath,
        appPath,
      });
      service.installHooks(id);

      const agent = service.getDiagnostics().agents.find((a) => a.id === id);
      expect(agent).toMatchObject({
        id,
        health: "active",
        hookInstalled: true,
      });
    });
  });
});
