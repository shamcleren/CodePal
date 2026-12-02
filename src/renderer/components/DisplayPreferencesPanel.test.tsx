import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DisplayPreferencesPanel } from "./DisplayPreferencesPanel";
import { I18nProvider } from "../i18n";

describe("DisplayPreferencesPanel", () => {
  it("renders a shared in-app quota toggle with theme and language settings", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="zh-CN">
        <DisplayPreferencesPanel
          settings={{
            showInStatusBar: true,
            hiddenAgents: [],
            density: "detailed",
            theme: "graphite-ops",
          }}
          onToggleStrip={vi.fn()}
          onThemeChange={vi.fn()}
          localeSetting="system"
          onLocaleChange={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(html).toContain("面板显示");
    expect(html).toContain("display-panel__grid");
    expect(html).toContain("display-panel__card");
    expect(html).toContain("面板");
    expect(html).toContain("在会话和分析页显示已固定额度");
    expect(html).toContain("界面语言");
    expect(html).toContain("跟随系统");
    expect(html).toContain("界面主题");
    expect(html).toContain("跟随系统外观");
    expect(html).toContain("Graphite Ops");
    expect(html).toContain("Paper Ops");
    expect(html).toContain("深色外观");
    expect(html).toContain("浅色外观");
    expect(html).not.toContain("Reset ");
  });

  it("renders the system theme option as selectable", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <DisplayPreferencesPanel
          settings={{
            showInStatusBar: true,
            hiddenAgents: [],
            density: "detailed",
            theme: "system",
          }}
          onToggleStrip={vi.fn()}
          onThemeChange={vi.fn()}
          localeSetting="en"
          onLocaleChange={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(html).toContain("Follow system appearance");
    expect(html).toContain("display-panel__theme-option--active");
    expect(html).toContain("display-panel__theme-swatch--system");
  });
});
