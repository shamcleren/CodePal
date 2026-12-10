# 支持范围说明

这份文档定义的是 CodePal（`v1.4.0` 基线）在发布与 Issue 分流时的正式支持范围。

## 平台范围

- **macOS 14（Sonoma）及以上**
- 官方正式发布架构：**Apple Silicon（`arm64`）**
- 通过 GitHub Releases 分发经 Apple 签名与公证的 `.dmg` 和 `.zip` 安装包

Intel macOS 构建及 Windows / Linux 平台当前不属于正式运营基线。

## 当前支持的 Agent / IDE 路径

以下工具属于当前监控、可观测与用量统计基线：

- **Claude Code**（含 Agent Teams 子会话折叠；Qoder / Qwen / Factory 等 Claude Hook 兼容分支也可识别）
- **Cursor**
- **Codex**
- **Antigravity**
- **CodeBuddy**
- **GoLand 与 PyCharm**（通过共享 CodeBuddy JetBrains 插件路径接入）
- **OpenCode**
- **Gemini CLI**

官方本地订阅额度聚合当前覆盖 **Claude Code**、**Codex**、**Cursor** 与 **Antigravity**（CodeBuddy 为部分支持）。

## 当前支持边界

CodePal 坚持本地优先、监控优先，正式支持基线包括：

- 实时会话监控、待关注队列与 macOS 菜单栏交互式 Popover
- 本地实时异常诊断、只读 Git 分支/冲突感知与一键脱敏跨 Agent 交接包
- 受支持平台的订阅额度聚合、菜单栏固定、燃速耗尽预测（TTE）与低额/重置通知
- 本地用量分析、类 Langfuse 单会话 Trace 分析、全局工具与 MCP 可靠性排行、Prompt Cache 省钱 ROI 与离线 HTML 报告
- Git 成果关联的工作回顾、脱敏站会日报/周期汇总导出与 SQLite FTS5 `⌘K` 全文检索
- 集成诊断与一键修复/还原、只读 Agent 环境与 MCP 审计、默认关闭的本地 OTLP/HTTP 接收端与仓库内伴侣 CLI

以下内容不属于当前正式支持承诺：

- 本地 HTTP 推理代理 / API 网关（已在 v1.3.19+ 退役）
- 拦截原生审批弹窗，或向非托管会话注入自由文本消息
- 后台自动调度、自动审批或自动合并
- 超出当前校准范围的其他 JetBrains IDE
- 云同步、团队监控或个人开发者绩效打分

## 哪些问题属于支持范围

属于正式支持范围的例子：

- 受支持集成无法出现在会话列表，或对话记录/用量解析回归
- 受支持额度平台（Claude Code / Codex / Cursor / Antigravity）无法刷新或剩余百分比/重置时间异常
- 设置页集成诊断、环境与 MCP 审计或一键修复/还原功能退化
- 正式签名 macOS 发布包无法启动、未通过 Gatekeeper 校验或应用内更新失败

不属于正式支持范围或低置信处理的例子：

- 非 macOS 平台或 Intel macOS 打包
- 未覆盖的 IDE 变体
- 路线图中尚未交付的规划能力
- 上游工具变更未文档化的日志或 CLI 输出格式且仓库尚未重新校准

## 提交问题时建议附带

- 涉及哪个 Agent / IDE
- 期望行为与实际现象
- 是否可稳定复现
- 在 **设置 → 高级 → 支持** 中复制的诊断摘要
- 如有帮助，附脱敏后的截图或上游日志片段
