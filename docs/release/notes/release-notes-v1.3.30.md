## Background updates and more complete Codex usage · 后台更新与更完整的 Codex 用量

- Updates now download in the background. When one is ready, click **Restart to update**.
- When Codex runs through the magpie gateway and an upstream such as Cursor reports no usage, CodePal fills in the tokens magpie recorded. Requests that Codex already counted are not counted twice.
- Codex prompt-cache writes are now counted as cache writes instead of plain input, so Claude models routed through Cursor are priced more accurately.

中文｜新版本会在后台自动下载，下载好后点「重启更新」即可。Codex 经 magpie 网关调用 Cursor 等上游、而上游没有回报用量时，CodePal 会用 magpie 记录的用量补上，不会重复计算。Codex 的缓存写入单独计入「缓存写入」，经 Cursor 调用的 Claude 模型费用更准确。
