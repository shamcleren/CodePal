import { useEffect, useState } from "react";
import { QUOTA_PROVIDER_NAMES, type AccountQuotaProvider, type QuotaMenuDisplay } from "../../shared/accountQuotaTypes";
import { useI18n } from "../i18n";

import cursorIcon from "../assets/cursor-quota-icon.png";
import antigravityIcon from "../assets/antigravity-app-icon.png";
import codexIcon from "../assets/codex-app-icon.png";

const icons = { cursor: cursorIcon, antigravity: antigravityIcon, codex: codexIcon } satisfies Record<AccountQuotaProvider, string>;

export function PinnedQuotaStrip({ onOpenQuotas }: { onOpenQuotas: () => void }) {
  const [display, setDisplay] = useState<QuotaMenuDisplay | null>(null);
  const { locale, formatDateTime } = useI18n();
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
          {(display.providerWindows[provider] ?? []).map(({ id, label: windowName, value, resetAt }) => (
            <span key={id} className="pinned-quota-strip__window">
              <span>{windowName.replace(/ · Five Hour Limit Remaining$/i, " · 5h")
                .replace(/ · Weekly Limit Remaining$/i, " · 7d")}</span>
              <b>{value === "—" ? (zh ? "暂不可用" : "Unavailable") : zh ? `剩余 ${value}` : `${value} left`}</b>
              {resetAt !== undefined && Number.isFinite(new Date(resetAt).getTime()) && (
                <span className="pinned-quota-strip__reset">
                  {zh ? "重置 " : "Resets "}{formatDateTime(resetAt, {
                    month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
                  })}
                </span>
              )}
            </span>
          ))}
        </span>
      ))}
    </button>
  );
}
