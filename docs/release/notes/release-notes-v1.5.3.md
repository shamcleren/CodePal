## CodePal v1.5.3

- **Keep connected Claude Code visible in Subscription Quotas.** When Claude Code's `statusLine` integration is enabled but no rate-limit snapshot has arrived yet, the Subscription Quotas view now keeps Claude visible with a clear waiting-for-turn prompt instead of hiding it behind other connected providers, and updates live as soon as the next Claude Code turn reports quota limits.

### 中文

- **已接入的 Claude Code 在「订阅额度」中保持可见并实时同步。** 当本机已配置 Claude Code `statusLine` 接入但尚未收到首轮额度推送时，「订阅额度」页不再因其他已连通来源而把 Claude 静默隐藏，而是保留 Claude 项并提示在新会话中完成一轮对话以同步；收到推送后页面会自动实时刷新额度窗口，无需手动刷新。
