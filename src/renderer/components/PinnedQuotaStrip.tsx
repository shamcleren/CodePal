import { useEffect, useState } from "react";
import type { AccountQuotaProvider, QuotaMenuDisplay } from "../../shared/accountQuotaTypes";
import { useI18n } from "../i18n";

import cursorIcon from "../assets/cursor-quota-icon.png";
import antigravityIcon from "../assets/antigravity-app-icon.png";
import codexIcon from "../assets/codex-app-icon.png";

const icons = { cursor: cursorIcon, antigravity: antigravityIcon, codex: codexIcon } satisfies Record<AccountQuotaProvider, string>;

export function PinnedQuotaStrip({ onOpenQuotas }: { onOpenQuotas: () => void }) {
  const [display, setDisplay] = useState<QuotaMenuDisplay | null>(null);
  const zh = useI18n().locale.startsWith("zh");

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
      {display.groups.map(({ provider, columns }) => (
        <span key={provider} className="pinned-quota-strip__group" aria-hidden="true" title={display.providerDetails[provider]}>
          <img className="pinned-quota-strip__icon" src={icons[provider]} alt="" />
          {columns.map((column, index) => (
            <span key={index} className="pinned-quota-strip__column">
              {column.center ? <span className="pinned-quota-strip__single">{column.center}</span> : <>
                <span>{column.top}</span><span>{column.bottom}</span>
              </>}
            </span>
          ))}
        </span>
      ))}
    </button>
  );
}
