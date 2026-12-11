## Opt-In Background Langfuse / OTLP Trace Exporter · 可选后台 Langfuse / OTLP 链路导出

- **Background Langfuse / OTLP Exporter (Opt-in)**: Added an opt-in background OTLP/HTTP JSON trace exporter under **Settings → Advanced** (`disabled` by default) that asynchronously forwards sessions from all observed agents (Antigravity, Codex, Claude Code, Cursor, CodeBuddy, JetBrains, OpenCode, Gemini CLI) to any Langfuse or OTLP collector without proxying model traffic.
- **Native Langfuse Trace Fidelity**: Groups turns under `langfuse.session.id`, preserves full unredacted user prompts, assistant replies, paired tool call spans (inputs, outputs, duration, error status), folded multi-agent subagent spans, and LLM generation spans with model, input/output/cache token usage, and estimated cost—with deterministic trace/span IDs and per-turn deduplication so updates upsert cleanly without duplicates.
- **Smart URL Resolution & Controls**: Automatically resolves Langfuse base URLs (e.g. `http://127.0.0.1:3000` → `/api/public/otel/v1/traces`) or accepts direct `/v1/traces` endpoints, supports Basic Auth (`pk-lf-...` / `sk-lf-...`) or Bearer token, includes an optional secret-redaction toggle (off by default), plus **Test connection** and **Sync recent sessions** actions.

中文｜CodePal v1.4.7 在「设置 → 高级」中新增**可选后台 Langfuse / OTLP 链路导出器**（默认关闭，不代理模型流量、不干扰原 Agent）：
- **全平台后台静默同步**：开启后自动以异步防抖方式，将 CodePal 监听到的 Antigravity / Codex / Claude Code / Cursor / CodeBuddy / JetBrains / OpenCode / Gemini CLI 会话回合推送到你填写的 Langfuse 或任意 OTLP/HTTP 后台，失败静默降级、绝不阻塞 Agent。
- **原生 Langfuse 观测结构**：按 `langfuse.session.id` 聚合多轮会话，默认保留完整原文（用户提问、助手回复、配对后的工具调用输入/输出/耗时/错误、折叠子 Agent 问答节点，以及模型/输入/输出/缓存 Token 与费用 Generation Span）；使用确定性 Trace/Span ID 与逐轮指纹去重，增量更新自动覆盖不重复。
- **开箱即用的配置体验**：直接填 Langfuse 地址（如 `http://127.0.0.1:3000`）自动补全 `/api/public/otel/v1/traces`，也兼容直填完整 OTLP 地址；支持填写 Public Key / Secret Key、可选脱敏开关（默认关闭），并提供「**测试连接**」与「**同步近期会话**」一键操作。
