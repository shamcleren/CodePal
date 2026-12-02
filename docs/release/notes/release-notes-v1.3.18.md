## Subscription quotas · 订阅额度

- The Analytics page now shows remaining account allowance and reset times for Codex, Cursor, and Antigravity, separately from local token and estimated-cost history.
- Codex uses the signed-in official CLI. Antigravity uses the read-only quota command in Google's official `agy` CLI, signed in to the same Google account.
- Cursor uses an explicit sign-in on cursor.com in an isolated local window. This uses Cursor's web dashboard interface, not a public API. If a provider does not return quota, CodePal shows that it is unavailable rather than a guessed number.
- This feature does not proxy model requests or upload quota data to a CodePal server.

中文：打开「分析 → 订阅额度」。Cursor 登录官网后关闭登录窗口并刷新；Antigravity 安装官方 `agy` 后在终端登录，再刷新。
