## Antigravity session content, local currency, smoother session window · Antigravity 会话内容、本地货币、更顺滑的会话窗口

- Antigravity (Gemini) sessions now show the real conversation. Antigravity hooks only report status, so CodePal reads each conversation's `transcript.jsonl` and shows prompts, replies, tool calls and their results. This works live and for past conversations.
- Costs are shown in CNY when the app is in Chinese and in USD when it is in English, at a fixed rate of 1 USD = 7.2 CNY.
- Session analysis no longer stops at the last 20 turns. Every turn can be selected, and previous/next buttons step through turns.
- Scrolling in the session window is smoother. Scroll handling is throttled to animation frames, and the list no longer jumps when messages above the viewport finish measuring.

中文｜Antigravity（Gemini）会话现在能看到真实内容了：它的 hook 只上报状态，所以 CodePal 改为读取每个会话的 `transcript.jsonl`，展示提问、回复、工具调用和结果，实时会话和历史会话都支持。费用在中文界面显示人民币、英文界面显示美元，按固定汇率 1 美元 = 7.2 人民币换算。单会话分析不再只保留最后 20 个回合，所有回合都能选，还加了上一轮/下一轮按钮。会话窗口滚动更顺滑，上方消息高度变化时列表也不会跳动。
