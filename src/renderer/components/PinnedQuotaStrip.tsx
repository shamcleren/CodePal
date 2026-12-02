import { useEffect, useState } from "react";
import { QUOTA_PROVIDER_NAMES, type AccountQuotaProvider, type QuotaMenuDisplay } from "../../shared/accountQuotaTypes";
import { useI18n } from "../i18n";

import cursorIcon from "../assets/cursor-quota-icon.png?no-inline";
import antigravityIcon from "../assets/antigravity-app-icon.png?no-inline";
import codexIcon from "../assets/codex-app-icon.png";

const icons = { cursor: cursorIcon, antigravity: antigravityIcon, codex: codexIcon } satisfies Record<AccountQuotaProvider, string>;

function compactWindowLabel(label: string) {
  return label.replace(/^Gemini Models · /i, "Gemini ")
    .replace(/^Claude and GPT · /i, "Claude/GPT ")
    .replace(/\bFive Hour(?: Limit Remaining)?\b/i, "5h")
    .replace(/\bWeekly(?: Limit Remaining)?\b/i, "7d")
    .replace(/^(Cursor|Other) Models$/i, "$1");
}

export function PinnedQuotaStrip({ onOpenQuotas }: { onOpenQuotas: () => void }) {
  const [display, setDisplay] = useState<QuotaMenuDisplay | null>(null);
  const { locale } = useI18n();
  const zh = locale.startsWith("zh");

  useEffect(() => {
    const api = window.codepal;
    if (!api?.getQuotaMenuDisplay || !api.onQuotaMenuDisplay) return;
    let active = true;
    let received = false;
    const unsubscribe = api.onQuotaMenuDisplay((next) => {
      received = true;
      setDisplay(next);
    });
    void api.getQuotaMenuDisplay().then((initial) => {
      if (active && !received) setDisplay(initial);
    }).catch(() => { /* an update may still arrive after the snapshot fails */ });
    return () => { active = false; unsubscribe(); };
  }, []);

  if (!display?.groups.length) return null;
  const details = display.tooltip;
  const label = zh ? "查看已固定的订阅额度" : "View pinned subscription quotas";

  return (
    <button type="button" className="pinned-quota-strip" onClick={onOpenQuotas}
      title={details} aria-label={`${label}：${details.replace(/\n+/g, "；")}`}>
      {display.groups.map(({ provider }) => (
        <span key={provider} className="pinned-quota-strip__group" aria-hidden="true" title={display.providerDetails[provider]}>
          <img className="pinned-quota-strip__icon" src={icons[provider]} alt="" />
          <strong>{QUOTA_PROVIDER_NAMES[provider]}</strong>
          {(display.providerWindows[provider] ?? []).map(({ id, label: windowName, value }) => (
            <span key={id} className="pinned-quota-strip__window">
              <span>{compactWindowLabel(windowName)}</span>
              <b>{value}</b>
            </span>
          ))}
        </span>
      ))}
    </button>
  );
}
