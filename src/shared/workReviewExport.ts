import type { DailyWorkReviewDay } from "../renderer/dailyWorkReview";
import { formatMoney } from "./currency";
import type { ProjectDailyGitActivity } from "./gitContextTypes";
import { redactSensitiveText } from "./handoffPack";
import type { ResolvedLocale } from "./i18nTypes";
import { isUnknownProjectPath, projectDisplayName, UNKNOWN_PROJECT_PATH } from "./projectAttribution";

export type WorkReviewExportInput = {
  days: readonly DailyWorkReviewDay[];
  mode: "day" | "range";
  gitActivity?: readonly ProjectDailyGitActivity[];
  redactSensitive?: boolean;
  homeDir?: string;
  locale: ResolvedLocale;
};

function normalizePath(value: string | undefined): string {
  if (!value || isUnknownProjectPath(value)) return UNKNOWN_PROJECT_PATH;
  return value.trim().replace(/\/+$/, "") || UNKNOWN_PROJECT_PATH;
}

function formatTokensCompact(tokens: number, zh: boolean): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`;
  return zh ? `${tokens}` : String(tokens);
}

/**
 * Generates deterministic, zero-LLM Markdown standup or range summaries combining
 * observed AI coding sessions with local read-only Git commit & diff outcomes.
 */
export function buildWorkReviewMarkdown(input: WorkReviewExportInput): string {
  const zh = input.locale.startsWith("zh");
  const redact = input.redactSensitive !== false;
  const clean = (value: string) => (redact ? redactSensitiveText(value, input.homeDir) : value);

  const gitByDayAndProject = new Map<string, ProjectDailyGitActivity>();
  for (const row of input.gitActivity ?? []) {
    gitByDayAndProject.set(`${row.dayKey}::${normalizePath(row.projectPath)}`, row);
  }

  if (input.days.length === 0) {
    return zh ? "# AI 编码工作复盘\n\n暂无记录。" : "# AI Coding Work Review\n\nNo sessions recorded.";
  }

  if (input.mode === "day") {
    const day = input.days[0];
    const lines: string[] = [];
    lines.push(
      zh
        ? `# 每日 AI 编码工作日报 · ${day.dateLabel} (${day.weekdayLabel})`
        : `# Daily AI Coding Standup · ${day.dateLabel} (${day.weekdayLabel})`,
    );
    lines.push("");
    lines.push(`> ${clean(day.summaryText)}`);

    const byProject = new Map<
      string,
      { name: string; path: string; entries: DailyWorkReviewDay["entries"] }
    >();
    for (const entry of day.entries) {
      const key = normalizePath(entry.projectPath);
      const name =
        key === UNKNOWN_PROJECT_PATH
          ? zh
            ? "未识别项目"
            : "Unassigned"
          : entry.projectName?.trim() || projectDisplayName(key);
      const existing = byProject.get(key) ?? { name, path: key, entries: [] };
      existing.entries.push(entry);
      byProject.set(key, existing);
    }

    for (const group of byProject.values()) {
      lines.push("");
      const git = gitByDayAndProject.get(`${day.key}::${group.path}`);
      const gitSuffix = git
        ? zh
          ? ` — ${git.commitCount} 次提交 · ${git.filesChanged} 个文件 · +${git.insertions}/-${git.deletions}`
          : ` — ${git.commitCount} commit${git.commitCount === 1 ? "" : "s"} · ${git.filesChanged} files · +${git.insertions}/-${git.deletions}`
        : "";
      lines.push(`## ${clean(group.name)}${gitSuffix}`);
      for (const entry of group.entries) {
        const statusMark =
          entry.status === "completed" || entry.status === "idle"
            ? "[x]"
            : entry.status === "error"
              ? "[!]"
              : "[ ]";
        const detail = entry.detail ? ` — ${clean(entry.detail)}` : "";
        lines.push(`- ${statusMark} **${clean(entry.title)}** (${entry.agent})${detail}`);
      }
      if (git && git.latestSubjects.length > 0) {
        lines.push(zh ? "  - Git 提交：" : "  - Git commits:");
        for (const subject of git.latestSubjects) {
          lines.push(`    - ${clean(subject)}`);
        }
      }
    }

    return lines.join("\n");
  }

  // Range / weekly summary mode
  const first = input.days[input.days.length - 1];
  const last = input.days[0];
  let totalSessions = 0;
  let totalTokens = 0;
  let totalCostUsd = 0;
  let totalCommits = 0;
  let totalInsertions = 0;
  let totalDeletions = 0;

  const projectTotals = new Map<
    string,
    {
      name: string;
      sessions: number;
      commits: number;
      files: number;
      insertions: number;
      deletions: number;
      highlights: string[];
    }
  >();

  for (const day of input.days) {
    totalSessions += day.sessionCount;
    totalTokens += day.totalTokens ?? 0;
    totalCostUsd += day.reportedCost ?? day.estimatedCost ?? 0;

    const seenProjectsInDay = new Set<string>();
    for (const entry of day.entries) {
      const key = normalizePath(entry.projectPath);
      const name =
        key === UNKNOWN_PROJECT_PATH
          ? zh
            ? "未识别项目"
            : "Unassigned"
          : entry.projectName?.trim() || projectDisplayName(key);
      const bucket = projectTotals.get(key) ?? {
        name,
        sessions: 0,
        commits: 0,
        files: 0,
        insertions: 0,
        deletions: 0,
        highlights: [],
      };
      bucket.sessions += 1;
      if (bucket.highlights.length < 4 && entry.title.trim()) {
        bucket.highlights.push(clean(entry.title.trim()));
      }
      if (!seenProjectsInDay.has(key)) {
        seenProjectsInDay.add(key);
        const git = gitByDayAndProject.get(`${day.key}::${key}`);
        if (git) {
          bucket.commits += git.commitCount;
          bucket.files += git.filesChanged;
          bucket.insertions += git.insertions;
          bucket.deletions += git.deletions;
          totalCommits += git.commitCount;
          totalInsertions += git.insertions;
          totalDeletions += git.deletions;
        }
      }
      projectTotals.set(key, bucket);
    }
  }

  const lines: string[] = [];
  lines.push(
    zh
      ? `# 周期 AI 编码工作汇总 (${first.dateLabel} ~ ${last.dateLabel})`
      : `# AI Coding Range Summary (${first.dateLabel} – ${last.dateLabel})`,
  );
  lines.push("");
  const costText = totalCostUsd > 0 ? formatMoney(totalCostUsd, input.locale) : "—";
  lines.push(
    zh
      ? `- **总览**：${input.days.length} 天 · ${totalSessions} 个会话 · ${formatTokensCompact(totalTokens, true)} Token · 估算 ${costText}${totalCommits > 0 ? ` · ${totalCommits} 次 Git 提交 (+${totalInsertions}/-${totalDeletions})` : ""}`
      : `- **Overview**: ${input.days.length} days · ${totalSessions} sessions · ${formatTokensCompact(totalTokens, false)} tokens · est. ${costText}${totalCommits > 0 ? ` · ${totalCommits} git commits (+${totalInsertions}/-${totalDeletions})` : ""}`,
  );

  for (const project of [...projectTotals.values()].sort((a, b) => b.sessions - a.sessions)) {
    lines.push("");
    const gitPart =
      project.commits > 0
        ? zh
          ? ` · ${project.commits} 次提交 (+${project.insertions}/-${project.deletions})`
          : ` · ${project.commits} commits (+${project.insertions}/-${project.deletions})`
        : "";
    lines.push(`## ${clean(project.name)} (${project.sessions}${zh ? " 个会话" : " sessions"}${gitPart})`);
    for (const highlight of project.highlights) {
      lines.push(`- ${highlight}`);
    }
  }

  return lines.join("\n");
}
