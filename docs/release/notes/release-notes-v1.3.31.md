## Codex sessions recovered from magpie · 从 magpie 补回 Codex 会话

- Codex sessions that only magpie recorded are now counted. This covers rollout files that were deleted or archived, and short-lived threads such as auto-review.
- Deduping is per session. If Codex already reports a session, CodePal uses Codex's numbers and ignores magpie's copy. If a Codex session file appears later, the magpie rows for that session are removed automatically.
- Model names drop magpie's `codex/` route prefix, so the recovered usage merges with existing models in Analytics.

中文｜只有 magpie 记录、Codex 没有记录的会话（例如会话文件已删除或归档，或 auto-review 这类临时线程）现在也会计入用量。去重以会话为单位：Codex 已经记录的会话以 Codex 为准，magpie 的那份不再重复计算；之后如果 Codex 又出现了这个会话的文件，magpie 补录的那部分会自动撤掉。
