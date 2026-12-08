## Agent observability in session analysis, Beijing-day quota trend · 会话分析加入 Agent 可观测、额度趋势按北京时间自然日

- Session analysis borrows ideas from Langfuse. Each turn is treated as a trace with its latency, time to first response, LLM requests, tokens, cost, tool calls and errors.
- A per-turn bar chart compares turns by latency, tokens or cost. Select a bar to drill into that turn. The header summarises P50 / P95 turn latency and the median first response.
- A new tool stats table shows calls, error rate, P50 / P95 latency and total time for each tool.
- Session metrics now include turns, LLM requests and errors. Requests for unpriced models are counted as 0 and flagged.
- In Chinese, the quota trend's first range is now "今天" and starts at 00:00 Beijing time. 7-day and 30-day ranges also follow Beijing calendar days, and a marker shows the current time. English keeps rolling 24h / 7d / 30d windows.

中文｜会话分析参考 Langfuse 加入了 Agent 可观测：每一轮对话当作一条 trace，显示耗时、首次响应时间、LLM 请求数、Token、费用、工具调用和错误。新增每轮对比柱状图（可按耗时 / Token / 费用切换，点柱子看该轮明细），以及会话级 P50 / P95 耗时和首次响应中位数。新增「工具统计」表，列出每个工具的调用次数、错误率、P50 / P95 和总耗时。顶部指标增加对话回合、LLM 请求和错误；未定价模型的请求按 0 计并标注。中文界面下额度趋势第一档改为「今天」，从北京时间 0 点开始，7 天 / 30 天也按北京时间自然日对齐，并标出当前时间；英文界面保持滚动 24h / 7d / 30d。
