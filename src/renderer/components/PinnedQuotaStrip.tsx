import { useEffect, useState } from "react";
import type { AccountQuotaProvider, QuotaMenuDisplay } from "../../shared/accountQuotaTypes";
import { useI18n } from "../i18n";

function ProviderMark({ provider }: { provider: AccountQuotaProvider }) {
  return (
    <svg className="pinned-quota-strip__icon" viewBox="0 0 28 38" aria-hidden="true">
      {provider === "cursor" ? <>
        <path d="M14 5 27 12 14 19 1 12Z" fill="currentColor" />
        <path d="M1 12 14 19 14 33 1 26Z" fill="currentColor" opacity=".75" />
        <path d="M14 19 27 12 27 26 14 33Z" fill="currentColor" opacity=".5" />
      </> : provider === "antigravity" ? (
        <path d="M3 26Q14 -8 25 26" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
      ) : <>
        <rect x="2" y="10" width="24" height="18" rx="3" fill="none" stroke="currentColor" strokeWidth="2.2" />
        <path d="m7 15 5 4-5 4m8 1h6" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      </>}
    </svg>
  );
}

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
  const details = display.tooltip.split("\n").slice(1);
  const label = zh ? "查看已固定的订阅额度" : "View pinned subscription quotas";

  return (
    <button type="button" className="pinned-quota-strip" onClick={onOpenQuotas}
      title={details.join("\n")} aria-label={`${label}：${details.join("；")}`}>
      {display.groups.map(({ provider, columns }) => (
        <span key={provider} className="pinned-quota-strip__group" aria-hidden="true">
          <ProviderMark provider={provider} />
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
