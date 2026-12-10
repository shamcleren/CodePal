# 常见问题与排查

## macOS 首次启动拦截

GitHub Releases 上的正式安装包均已通过 Apple 签名与公证。如果你在测试本地未签名构建（`npm run dist:mac:dir`），请打开：

- **系统设置 → 隐私与安全性**

手动允许 CodePal 一次，然后重新启动应用。

## 看不到 Session

请先依次检查：

- 上游工具中是否已有活跃或近期会话
- 打开 **设置 → Agent 接入** 检查各集成健康状态，并查看只读的 **Agent 环境与 MCP 审计**
- 确认对应的本机日志或存储路径存在

CodePal 监控的主要本地路径：

- Claude Code 日志：`~/.claude/projects/`
- Codex 会话：`~/.codex/sessions/`
- Antigravity 对话记录与用量：`~/.gemini/antigravity{,-cli}/brain/` 与 `~/.gemini/antigravity{,-cli}/conversations/`
- CodeBuddy 日志：`~/.codebuddy/projects/`
- JetBrains CodeBuddy 插件（GoLand / PyCharm）：`~/.gongfeng-copilot/gongfeng-chat-agent/log/chat-agent.log`
- OpenCode 本地存储：`~/.local/share/opencode/storage`
- Gemini CLI 会话检查点：`~/.gemini/tmp`
- Cursor Hook 配置：`~/.cursor/hooks.json`
- CodeBuddy Hook 配置：`~/.codebuddy/settings.json`
- Codex Notify 配置：`~/.codex/config.toml`
- Claude Code 配置：`~/.claude/settings.json`

## 如何核对订阅额度

- **Claude Code**：复用官方 Claude Code `statusLine` 输出的 `rate_limits` 快照。请先在 **设置 → Agent 接入** 确认 Claude Code 集成就绪，并运行一次会话以缓存最新 `5h` / `7d` 读数。
- **Cursor**：在终端打开 `cursor-agent` 运行 `/usage`（未登录时先运行 `cursor-agent login`）。`Auto` 对应 **Cursor Models**，`API` 对应 **Other Models**，`Included` 对应 **Total**（例如已用 64% 会显示剩余 36%）。成功读数按统一自动刷新间隔复用（默认 5 分钟）；查询失败后等待 10 秒即可点「刷新额度」重试。
- **Codex 与 Antigravity**：确认已在官方 `codex` 或 `agy` CLI 中完成登录，然后点击「刷新额度」。
- **CodeBuddy**：账号余额请在原工具查看；CodePal 的「分析」页展示本机已记录的 Token 用量。

## 伴侣 CLI 提示找不到 `history.sqlite`

仓库内 CLI（`node scripts/codepal-cli.mjs status|quota|digest|search`）默认读取 `~/Library/Application Support/CodePal/history.sqlite`（兼容旧路径 `~/Library/Application Support/codepal/`）。请先开启本地历史记录并启动一次 CodePal，或通过环境变量 `CODEPAL_USER_DATA_DIR=/自定义路径` 指定目录。

## 本地 OTLP 接收端启动失败

**设置 → 高级** 中的本地 OTLP/HTTP 接收端默认关闭，开启后仅监听 `127.0.0.1:43180`。若提示端口被占用，请释放该端口或在 `settings.yaml` 中修改端口后再点「刷新状态」。

## 更新流程失败

如果应用内更新下载或安装失败：

1. 在 **设置 → 高级 → 支持** 复制诊断信息。
2. 前往 [GitHub Releases](https://github.com/shamcleren/CodePal/releases) 手动下载最新签名安装包。
3. 提交 Issue 时附上诊断摘要与 macOS 版本号。

## 本地诊断来源

- **应用内诊断摘要**：**设置 → 高级 → 支持 → 复制诊断信息**
- **CodePal 配置文件**：`~/Library/Application Support/CodePal/settings.yaml`（兼容旧路径 `~/Library/Application Support/codepal/settings.yaml`）
- **CodePal 本地历史库**：`~/Library/Application Support/CodePal/history.sqlite`

## 提交 Bug 时建议附带

- 涉及的 Agent、IDE 或功能模块（会话 / 订阅额度 / 分析 / 工作回顾 / Popover / CLI）
- 期望行为与实际表现
- 是否可稳定复现
- 在 **设置 → 高级 → 支持** 复制的诊断摘要
- 如有帮助，附脱敏后的截图或上游日志片段
