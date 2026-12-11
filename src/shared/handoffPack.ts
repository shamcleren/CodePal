import type { ResolvedLocale } from "./i18nTypes";
import { isUnknownProjectPath, projectDisplayName } from "./projectAttribution";
import type { ActivityItem, SessionRecord } from "./sessionTypes";

export type HandoffPackInput = {
  session: Pick<
    SessionRecord,
    "id" | "tool" | "status" | "title" | "task" | "model" | "projectPath" | "projectName" | "pendingActions" | "externalApproval"
  >;
  items: readonly ActivityItem[];
  branch?: string;
  gitDirtyFiles?: readonly string[];
  contextPercent?: number;
  redactSecrets?: boolean;
  homeDir?: string;
  locale?: ResolvedLocale;
};

const SECRET_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi,
  /(api[_-]?key|token|secret|password)\s*[:=]\s*["']?[A-Za-z0-9._~+/=-]{12,}["']?/gi,
];

export function redactSensitiveText(text: string, homeDir?: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (match, keyName?: string) => {
      if (typeof keyName === "string" && keyName) {
        return `${keyName}=[REDACTED]`;
      }
      if (/^bearer\s+/i.test(match)) {
        return "Bearer [REDACTED]";
      }
      return "[REDACTED]";
    });
  }
  const normalizedHome = homeDir?.trim().replace(/\/+$/, "");
  if (normalizedHome && normalizedHome.length > 1) {
    out = out.split(normalizedHome).join("~");
  }
  return out;
}

function truncateLine(text: string, maxLen: number): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= maxLen) return collapsed;
  return `${collapsed.slice(0, maxLen - 1)}…`;
}

function extractTouchedFiles(items: readonly ActivityItem[], dirtyFiles?: readonly string[]): string[] {
  const files = new Set<string>();
  for (const dirty of dirtyFiles ?? []) {
    const clean = dirty.trim();
    if (clean) files.add(clean);
  }
  const pathPattern = /(?:^|[\s"'`(])((?:[\w.-]+\/)+[\w.-]+\.[A-Za-z0-9]{1,10})(?:$|[\s"'`),:])/g;
  for (const item of items) {
    if (item.kind !== "tool") continue;
    const text = `${item.title} ${item.body}`;
    let match: RegExpExecArray | null;
    pathPattern.lastIndex = 0;
    while ((match = pathPattern.exec(text)) !== null) {
      const candidate = match[1];
      if (candidate && !candidate.startsWith("http") && !candidate.includes("node_modules/")) {
        files.add(candidate);
      }
      if (files.size >= 15) break;
    }
    if (files.size >= 15) break;
  }
  return [...files].slice(0, 15);
}

/**
 * Builds a deterministic, paste-ready Markdown context brief for handing off a session
 * to another coding agent (e.g., when switching from Claude to Codex/Cursor/Antigravity).
 */
export function buildCrossAgentHandoffPack(input: HandoffPackInput): string {
  const zh = (input.locale ?? "en").startsWith("zh");
  const redact = input.redactSecrets !== false;
  const clean = (value: string) => (redact ? redactSensitiveText(value, input.homeDir) : value);

  const projectPath =
    input.session.projectPath && !isUnknownProjectPath(input.session.projectPath)
      ? clean(input.session.projectPath)
      : undefined;
  const projectLabel =
    input.session.projectName?.trim() ||
    (projectPath ? projectDisplayName(projectPath) : undefined);

  const userMessages = input.items.filter(
    (item) => item.kind === "message" && item.source === "user" && (item.body || item.title).trim(),
  );
  const assistantMessages = input.items.filter(
    (item) => item.kind === "message" && item.source === "assistant" && (item.body || item.title).trim(),
  );
  const errorItems = input.items.filter((item) => item.tone === "error" && (item.body || item.title).trim());

  const objective =
    (userMessages[0] && clean(truncateLine(userMessages[0].body || userMessages[0].title, 280))) ||
    (input.session.title && clean(truncateLine(input.session.title, 200))) ||
    (input.session.task && clean(truncateLine(input.session.task, 200))) ||
    (zh ? "继续当前任务" : "Continue the active task");

  const recentUpdates = assistantMessages
    .slice(-4)
    .map((item) => clean(truncateLine(item.body || item.title, 220)))
    .filter(Boolean);

  const subagentSummaries = input.items
    .map((item) => {
      const sub = item.meta?.subagent;
      if (!sub || typeof sub !== "object") return null;
      const rec = sub as Record<string, unknown>;
      const role =
        (typeof rec.agentName === "string" && rec.agentName.trim()) ||
        (typeof rec.role === "string" && rec.role.trim()) ||
        "Subagent";
      const prompt = typeof rec.prompt === "string" ? clean(truncateLine(rec.prompt, 140)) : undefined;
      const result = typeof rec.result === "string" ? clean(truncateLine(rec.result, 200)) : undefined;
      if (!prompt && !result) return null;
      return { role, prompt, result };
    })
    .filter((entry): entry is { role: string; prompt?: string; result?: string } => entry !== null)
    .slice(-6);

  const touchedFiles = extractTouchedFiles(input.items, input.gitDirtyFiles).map(clean);
  const lastError = errorItems.length > 0
    ? clean(truncateLine(errorItems[errorItems.length - 1].body || errorItems[errorItems.length - 1].title, 240))
    : undefined;
  const pendingTitle =
    input.session.externalApproval?.title?.trim() ||
    input.session.pendingActions?.[0]?.title?.trim();

  const lines: string[] = [];
  lines.push(zh ? "# 跨 Agent 任务交接上下文" : "# Cross-Agent Task Handoff");
  lines.push("");

  const metaPairs: Array<[string, string]> = [
    [zh ? "来源 Agent" : "Source agent", input.session.tool + (input.session.model ? ` (${input.session.model})` : "")],
    [zh ? "当前状态" : "Session status", input.session.status],
  ];
  if (projectLabel) {
    metaPairs.push([zh ? "项目" : "Project", projectPath ? `${projectLabel} (\`${projectPath}\`)` : projectLabel]);
  }
  if (input.branch) {
    metaPairs.push([zh ? "Git 分支" : "Git branch", `\`${input.branch}\``]);
  }
  if (typeof input.contextPercent === "number") {
    metaPairs.push([zh ? "原会话上下文" : "Prior context", `${input.contextPercent}%`]);
  }
  for (const [label, value] of metaPairs) {
    lines.push(`- **${label}**: ${value}`);
  }

  lines.push("");
  lines.push(zh ? "## 原始目标" : "## Objective");
  lines.push(objective);

  if (recentUpdates.length > 0) {
    lines.push("");
    lines.push(zh ? "## 近期进展与结论" : "## Recent Progress & Decisions");
    for (const update of recentUpdates) {
      lines.push(`- ${update}`);
    }
  }

  if (subagentSummaries.length > 0) {
    lines.push("");
    lines.push(zh ? "## 多 Agent 协作结果" : "## Subagent Outcomes");
    for (const sub of subagentSummaries) {
      const parts = [`**${sub.role}**`];
      if (sub.prompt) parts.push(`${zh ? "问" : "Q"}: ${sub.prompt}`);
      if (sub.result) parts.push(`${zh ? "答" : "A"}: ${sub.result}`);
      lines.push(`- ${parts.join(" · ")}`);
    }
  }

  if (touchedFiles.length > 0) {
    lines.push("");
    lines.push(zh ? "## 涉及文件" : "## Touched Files");
    for (const file of touchedFiles) {
      lines.push(`- \`${file}\``);
    }
  }

  if (pendingTitle || lastError) {
    lines.push("");
    lines.push(zh ? "## 当前阻塞 / 最近异常" : "## Current Blocker / Latest Error");
    if (pendingTitle) {
      lines.push(`- ${zh ? "待确认操作" : "Pending action"}: ${clean(pendingTitle)}`);
    }
    if (lastError) {
      lines.push(`- ${zh ? "最近错误" : "Latest error"}: ${lastError}`);
    }
  }

  lines.push("");
  lines.push(zh ? "## 接手指令" : "## Handoff Instruction");
  lines.push(
    zh
      ? "请基于上述工作区当前状态继续推进，先核对涉及文件与 git diff，再执行下一步修改与验证。"
      : "Continue from the workspace state above. Verify the touched files and git diff before applying the next edits and tests.",
  );

  return lines.join("\n");
}
