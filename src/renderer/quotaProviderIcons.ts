import type { AccountQuotaProvider } from "../shared/accountQuotaTypes";
import cursor from "./assets/cursor-quota-icon.png?no-inline";
import antigravity from "./assets/antigravity-app-icon.png?no-inline";
import codex from "./assets/codex-app-icon.png";

export const quotaProviderIcons = { cursor, antigravity, codex } satisfies Record<AccountQuotaProvider, string>;
