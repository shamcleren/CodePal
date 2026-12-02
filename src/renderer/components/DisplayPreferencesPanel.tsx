import type { AppThemeSetting, UsageDisplaySettings } from "../usageDisplaySettings";
import type { AppLocale } from "../../shared/i18nTypes";
import { useI18n } from "../i18n";

type DisplayPreferencesPanelProps = {
  settings: UsageDisplaySettings;
  onToggleStrip: (nextValue: boolean) => void;
  onThemeChange: (nextValue: AppThemeSetting) => void;
  localeSetting: AppLocale;
  onLocaleChange: (nextValue: AppLocale) => void;
  showHeader?: boolean;
};

const THEMES: Array<{
  id: AppThemeSetting;
  label?: string;
  labelKey?: string;
  descriptionKey: string;
  recommended?: boolean;
}> = [
  {
    id: "system",
    labelKey: "display.theme.system.label",
    descriptionKey: "display.theme.system.description",
  },
  {
    id: "graphite-ops",
    label: "Graphite Ops",
    descriptionKey: "display.theme.graphite.description",
    recommended: true,
  },
  {
    id: "paper-ops",
    label: "Paper Ops",
    descriptionKey: "display.theme.paper.description",
  },
];

export function DisplayPreferencesPanel({
  settings,
  onToggleStrip,
  onThemeChange,
  localeSetting,
  onLocaleChange,
  showHeader = true,
}: DisplayPreferencesPanelProps) {
  const { t } = useI18n();

  return (
    <section className="display-panel" aria-label={t("display.section")}>
      {showHeader ? (
        <div className="display-panel__header">
          <div className="display-panel__title">{t("display.title")}</div>
          <div className="display-panel__subtitle">{t("display.subtitle")}</div>
        </div>
      ) : null}

      <div className="display-panel__grid">
        <div className="display-panel__card">
          <div className="display-panel__title">{t("display.panel.title")}</div>
          <label className="display-panel__toggle">
            <input
              type="checkbox"
              checked={settings.showInStatusBar}
              onChange={(event) => onToggleStrip(event.target.checked)}
            />
            <span>{t("display.showQuota")}</span>
          </label>
        </div>

        <div className="display-panel__card display-panel__card--wide">
          <div className="display-panel__title">{t("display.theme.title")}</div>
          <div className="display-panel__subtitle">{t("display.theme.subtitle")}</div>
          <div className="display-panel__themes">
            {THEMES.map((theme) => (
              <label
                key={theme.id}
                className={`display-panel__theme-option ${
                  settings.theme === theme.id ? "display-panel__theme-option--active" : ""
                }`}
              >
                <input
                  type="radio"
                  name="app-theme"
                  checked={settings.theme === theme.id}
                  onChange={() => onThemeChange(theme.id)}
                />
                <span className={`display-panel__theme-swatch display-panel__theme-swatch--${theme.id}`}>
                  <span />
                  <span />
                  <span />
                </span>
                <span className="display-panel__theme-copy">
                  <span className="display-panel__theme-name">
                    {theme.labelKey ? t(theme.labelKey) : theme.label}
                    {theme.recommended ? (
                      <span className="display-panel__theme-badge">
                        {t("display.theme.recommended")}
                      </span>
                    ) : null}
                  </span>
                  <span className="display-panel__theme-description">
                    {t(theme.descriptionKey)}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </div>

        <div className="display-panel__card">
          <div className="display-panel__title">{t("display.language.title")}</div>
          <div className="display-panel__agents">
            {(["system", "en", "zh-CN"] as const).map((locale) => (
              <label key={locale} className="display-panel__toggle">
                <input
                  type="radio"
                  name="app-locale"
                  checked={localeSetting === locale}
                  onChange={() => onLocaleChange(locale)}
                />
                <span>{t(`display.language.${locale}`)}</span>
              </label>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
