import type { AccountQuotaProvider } from "../shared/accountQuotaTypes";
import cursor from "./assets/cursor-quota-icon.png?no-inline";
import antigravity from "./assets/antigravity-app-icon.png?no-inline";
import codex from "./assets/codex-app-icon.png";
import claude from "./assets/claude-app-icon.png";

export const quotaProviderIcons = {
  cursor,
  antigravity,
  codex,
  claude,
} satisfies Record<AccountQuotaProvider, string>;
