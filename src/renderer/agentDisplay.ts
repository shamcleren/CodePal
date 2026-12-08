const KNOWN_TOOLS: Record<string, { label: string }> = {
  claude: { label: "Claude" },
  cursor: { label: "Cursor" },
  codex: { label: "Codex" },
  goland: { label: "GoLand" },
  jetbrains: { label: "JetBrains" },
  pycharm: { label: "PyCharm" },
  codebuddy: { label: "CodeBuddy" },
  antigravity: { label: "Antigravity" },
  opencode: { label: "OpenCode" },
  gemini: { label: "Gemini CLI" },
};

export function toolDisplay(tool: string): { key: string; label: string } {
  const known = KNOWN_TOOLS[tool];
  if (known) {
    return { key: tool, label: known.label };
  }
  const trimmed = tool.trim() || "unknown";
  const label =
    trimmed.length > 0
      ? trimmed.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
      : "Unknown";
  return { key: trimmed.toLowerCase(), label };
}
