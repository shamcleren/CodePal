type CodexTokenUsageSourceKeyParts = {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  reasoningTokens?: number;
  totalInputTokens?: number;
  totalOutputTokens?: number;
  totalCacheReadTokens?: number;
  totalReasoningTokens?: number;
};

function keyNumber(value: number | undefined): number {
  return value ?? 0;
}

export function codexInputTokensForStorage(
  inputTokens: number | undefined,
  cacheReadTokens: number | undefined,
  cacheWriteTokens?: number,
): number | undefined {
  if (inputTokens === undefined) {
    return undefined;
  }
  return Math.max(0, inputTokens - (cacheReadTokens ?? 0) - (cacheWriteTokens ?? 0));
}

/** Codex counts prompt-cache writes inside input_tokens; Cursor-routed models report them separately. */
export function codexCacheWriteTokens(usage: Record<string, unknown>): number | undefined {
  const value = usage.cache_write_input_tokens ?? usage.cache_creation_input_tokens;
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function makeCodexTokenUsageSourceKey(
  sessionId: string,
  parts: CodexTokenUsageSourceKeyParts,
): string {
  return [
    "codex",
    sessionId,
    "total",
    keyNumber(parts.totalInputTokens),
    keyNumber(parts.totalOutputTokens),
    keyNumber(parts.totalCacheReadTokens),
    keyNumber(parts.totalReasoningTokens),
    "last",
    keyNumber(parts.inputTokens),
    keyNumber(parts.outputTokens),
    keyNumber(parts.cacheReadTokens),
    keyNumber(parts.reasoningTokens),
  ].join(":");
}
