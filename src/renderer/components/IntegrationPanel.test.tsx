import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { IntegrationDiagnostics } from "../../shared/integrationTypes";
import { I18nProvider } from "../i18n";
import { IntegrationPanel, needsIntegrationRepair } from "./IntegrationPanel";

const baseRuntime = {
  packaged: false,
  hookScriptsRoot: "/app/scripts/hooks",
  executablePath: "/tmp/Electron.bin",
  executableLabel: "CodePal 开发构建",
};

const diagnostics: IntegrationDiagnostics = {
  listener: {
    mode: "tcp",
    host: "127.0.0.1",
    port: 17371,
  },
  runtime: baseRuntime,
  agents: [
    {
      id: "claude",
      label: "Claude",
      supported: true,
      configPath: "/Users/demo/.claude/settings.json",
      configExists: true,
      hookScriptPath: "/Users/demo/.claude/settings.json",
      hookScriptExists: true,
      hookInstalled: false,
      health: "repair_needed",
      healthLabel: "需修复",
      healthLabelKey: "integration.health.repair_needed",
      actionLabel: "修复",
      actionLabelKey: "integration.action.repair",
      statusMessage: "Claude hooks 已配置，但缺少 CodePal statusLine",
      statusMessageKey: "integration.message.claude.missingStatusLine",
      checks: [
        {
          id: "hooks",
          label: "Hooks",
          labelKey: "integration.check.claude.hooks",
          ok: true,
          statusLabel: "正常",
          statusLabelKey: "integration.check.ok",
        },
        {
          id: "statusLine",
          label: "StatusLine(quota)",
          labelKey: "integration.check.claude.statusLine",
          ok: false,
          statusLabel: "异常",
          statusLabelKey: "integration.check.error",
        },
      ],
    },
    {
      id: "cursor",
      label: "Cursor",
      supported: true,
      configPath: "/Users/demo/.cursor/hooks.json",
      configExists: true,
      hookScriptPath: "/app/scripts/hooks/cursor-agent-hook.sh",
      hookScriptExists: true,
      hookInstalled: false,
      health: "not_configured",
      healthLabel: "未配置",
      healthLabelKey: "integration.health.not_configured",
      actionLabel: "启用",
      actionLabelKey: "integration.action.enable",
      statusMessage: "未配置 CodePal Cursor hooks",
      statusMessageKey: "integration.message.cursor.notConfigured",
    },
    {
      id: "codex",
      label: "Codex",
      supported: true,
      configPath: "/Users/demo/.codex/config.toml",
      configExists: true,
      hookScriptPath: "/Users/demo/.codex/config.toml",
      hookScriptExists: true,
      hookInstalled: true,
      health: "active",
      healthLabel: "正常",
      healthLabelKey: "integration.health.active",
      actionLabel: "修复",
      actionLabelKey: "integration.action.repair",
      statusMessage: "已增强 Codex 接入，并持续同步会话记录",
      statusMessageKey: "integration.message.codex.enhancedWithSessions",
      lastEventAt: Date.parse("2026-03-31T11:00:00.000Z"),
      lastEventStatus: "running",
    },
    {
      id: "codebuddy",
      label: "CodeBuddy",
      supported: true,
      configPath: "/Users/demo/.codebuddy/settings.json",
      configExists: true,
      hookScriptPath: "/app/scripts/hooks/codebuddy-hook.sh",
      hookScriptExists: true,
      hookInstalled: true,
      health: "active",
      healthLabel: "正常",
      healthLabelKey: "integration.health.active",
      actionLabel: "修复",
      actionLabelKey: "integration.action.repair",
      statusMessage: "已配置用户级 CodeBuddy hooks",
      statusMessageKey: "integration.message.codebuddy.active",
      lastEventAt: Date.parse("2026-03-31T12:00:00.000Z"),
      lastEventStatus: "running",
    },
  ],
};

const legacyDiagnostics: IntegrationDiagnostics = {
  ...diagnostics,
  agents: [
    {
      id: "cursor",
      label: "Cursor",
      supported: true,
      configPath: "/Users/demo/.cursor/hooks.json",
      configExists: true,
      hookScriptPath: "/app/scripts/hooks/cursor-agent-hook.sh",
      hookScriptExists: true,
      hookInstalled: true,
      health: "legacy_path",
      healthLabel: "待迁移",
      healthLabelKey: "integration.health.legacy_path",
      actionLabel: "迁移",
      actionLabelKey: "integration.action.migrate",
      statusMessage: "检测到旧版 CodePal Cursor hook 命令，建议迁移",
      statusMessageKey: "integration.message.cursor.legacy",
    },
  ],
};

const unavailableDiagnostics: IntegrationDiagnostics = {
  ...diagnostics,
  listener: {
    mode: "unavailable",
  },
};

describe("IntegrationPanel", () => {
  it("does not show the legacy Codex enhancement action when session-log monitoring is active", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="zh-CN">
        <IntegrationPanel
          diagnostics={{
            ...diagnostics,
            agents: [
              {
                id: "codex",
                label: "Codex",
                supported: true,
                configPath: "/Users/demo/.codex/sessions",
                configExists: true,
                hookScriptPath: "/Users/demo/.codex/sessions",
                hookScriptExists: true,
                hookInstalled: false,
                health: "active",
                healthLabel: "正常",
                healthLabelKey: "integration.health.active",
                actionLabel: "增强",
                actionLabelKey: "integration.action.enhance",
                statusMessage: "已接入 Codex 监控（基于 session 日志）",
                statusMessageKey: "integration.message.codex.monitoring",
              },
            ],
          }}
          loading={false}
          installingAgentId={null}
          feedbackMessage={null}
          errorMessage={null}
          onRefresh={vi.fn()}
          onInstall={vi.fn()}
          onRestore={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(html).toContain("已接入 Codex 监控（基于 session 日志）");
    expect(html).not.toContain(">增强<");
    expect(html).toContain("当前接入均已就绪");
  });

  it("renders hook command context, listener, and agent actions", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="zh-CN">
        <IntegrationPanel
          diagnostics={diagnostics}
          loading={false}
          installingAgentId={null}
          feedbackMessage="配置已更新"
          errorMessage={null}
          onRefresh={vi.fn()}
          onInstall={vi.fn()}
          onRestore={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(html).toContain("接入与诊断");
    expect(html).toContain("integration-panel__status-grid");
    expect(html).toContain("integration-panel__metric-card");
    expect(html).toContain("integration-panel__details");
    expect(html).toContain("接入详情");
    expect(html).toContain("接收入口：本机端口 17371");
    expect(html).toContain("CodePal 开发构建");
    expect(html).not.toContain("node:");
    expect(html).not.toContain("python3:");
    expect(html).toContain("…/.cursor/hooks.json");
    expect(html).toContain("未配置");
    expect(html).toContain("StatusLine(quota)");
    expect(html).toContain("Hooks");
    expect(html).toContain("正常");
    expect(html).toContain("异常");
    expect(html).toContain("未配置 CodePal Cursor hooks");
    expect(html).toContain("最近事件：running · 03/31");
    expect(html).toContain("配置已更新");
    expect(html).toContain("CodePal 只写入必要 hook 命令，并保存可一键还原的原配置快照。");
    expect(html).toContain(">启用<");
    expect(html).toContain(">修复<");
    expect(html).toContain("CodeBuddy");
    expect(html).toContain("Codex");
    expect(html).toContain("Claude");
    expect(html).toContain("integration-grid");
    expect(html).toContain("integration-card--with-checks");
    expect(html).not.toContain("integration-panel__healthy-item");
  });

  it("shows legacy_path as 待迁移 with 迁移 action", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="zh-CN">
        <IntegrationPanel
          diagnostics={legacyDiagnostics}
          loading={false}
          installingAgentId={null}
          feedbackMessage={null}
          errorMessage={null}
          onRefresh={vi.fn()}
          onInstall={vi.fn()}
          onRestore={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(html).toContain("待迁移");
    expect(html).toContain(">迁移<");
    expect(html).toContain("检测到旧版 CodePal Cursor hook 命令，建议迁移");
    expect(html).not.toContain("最近事件：无");
  });

  it("shows an uninstall action when the agent has removable CodePal hooks", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="zh-CN">
        <IntegrationPanel
          diagnostics={{
            ...diagnostics,
            agents: [
              {
                ...diagnostics.agents[0],
                canRestore: true,
              },
            ],
          }}
          loading={false}
          installingAgentId={null}
          feedbackMessage={null}
          errorMessage={null}
          onRefresh={vi.fn()}
          onInstall={vi.fn()}
          onRestore={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(html).toContain(">卸载 Hook<");
  });

  it("renders Chinese fallback labels for unavailable listener", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <IntegrationPanel
          diagnostics={unavailableDiagnostics}
          loading={false}
          installingAgentId={null}
          feedbackMessage={null}
          errorMessage={null}
          onRefresh={vi.fn()}
          onInstall={vi.fn()}
          onRestore={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(html).toContain("Listener unavailable");
  });

  it("separates optional setup from repairs, including Codex log-only monitoring", () => {
    const agent = diagnostics.agents[2];
    expect(needsIntegrationRepair({ ...agent, health: "active", hookInstalled: false })).toBe(false);
    expect(needsIntegrationRepair({ ...agent, health: "not_configured" })).toBe(false);
    expect(needsIntegrationRepair({ ...agent, health: "repair_needed" })).toBe(true);
    expect(needsIntegrationRepair({ ...agent, health: "legacy_path" })).toBe(true);
    const html = renderToStaticMarkup(
      <I18nProvider locale="zh-CN">
        <IntegrationPanel diagnostics={{ ...diagnostics, agents: [diagnostics.agents[1]] }}
          loading={false} installingAgentId={null} feedbackMessage={null} errorMessage={null}
          onRefresh={vi.fn()} onInstall={vi.fn()} onRestore={vi.fn()} />
      </I18nProvider>,
    );
    expect(html).toContain("尚未配置接入");
    expect(html).not.toContain("当前接入均已就绪");
    expect(html).toContain(">启用<");
    expect(html.match(/class="integration-panel__metric-value">0</g)).toHaveLength(2);
  });

  it("shows a compact all-good message when no agents need attention", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="zh-CN">
        <IntegrationPanel
          diagnostics={{
            ...diagnostics,
            agents: diagnostics.agents.map((agent) => ({
              ...agent,
              health: "active",
              healthLabel: "正常",
              healthLabelKey: "integration.health.active",
              hookInstalled: true,
            })),
          }}
          loading={false}
          installingAgentId={null}
          feedbackMessage={null}
          errorMessage={null}
          onRefresh={vi.fn()}
          onInstall={vi.fn()}
          onRestore={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(html).toContain("当前接入均已就绪");
    expect(html).toContain("当前没有需要修复或登录的接入项");
    expect(html).not.toContain("CodePal 开发构建");
  });

  it("localizes dev build runtime label in English locale", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <IntegrationPanel
          diagnostics={diagnostics}
          loading={false}
          installingAgentId={null}
          feedbackMessage={null}
          errorMessage={null}
          onRefresh={vi.fn()}
          onInstall={vi.fn()}
          onRestore={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(html).toContain("CodePal Dev Build");
    expect(html).not.toContain("CodePal 开发构建");
  });
});
