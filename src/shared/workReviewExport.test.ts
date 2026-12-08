import { describe, expect, it } from "vitest";
import type { DailyWorkReviewDay } from "../renderer/dailyWorkReview";
import { buildWorkReviewMarkdown } from "./workReviewExport";

const sampleDay: DailyWorkReviewDay = {
  key: "2026-06-10",
  dateLabel: "2026/6/10",
  weekdayLabel: "周三",
  relativeLabel: "今天",
  isToday: true,
  sessionCount: 2,
  completedCount: 1,
  ongoingCount: 1,
  managedCount: 0,
  observedCount: 2,
  agents: ["claude", "codex"],
  totalTokens: 150_000,
  estimatedCost: 1.85,
  summaryText: "2 items: 1 completed, 1 in progress",
  completed: [],
  ongoing: [],
  entries: [
    {
      id: "e1",
      sessionId: "s1",
      agent: "claude",
      title: "Fix token=secret123456789012345 in quota runtime",
      detail: "Unified Claude quota",
      status: "completed",
      source: "observed",
      availability: "current",
      projectPath: "/Users/alice/code/CodePal",
      projectName: "CodePal",
      timestamp: 1_781_000_000_000,
    },
    {
      id: "e2",
      sessionId: "s2",
      agent: "codex",
      title: "Add FTS5 search",
      detail: "",
      status: "running",
      source: "observed",
      availability: "current",
      projectPath: "/Users/alice/code/CodePal",
      projectName: "CodePal",
      timestamp: 1_781_000_100_000,
    },
  ],
};

describe("workReviewExport", () => {
  it("builds a daily standup Markdown with Git commits and redacts secrets", () => {
    const md = buildWorkReviewMarkdown({
      days: [sampleDay],
      mode: "day",
      gitActivity: [
        {
          projectPath: "/Users/alice/code/CodePal",
          dayKey: "2026-06-10",
          commitCount: 3,
          filesChanged: 9,
          insertions: 310,
          deletions: 42,
          latestSubjects: ["Add quota pacing", "Add FTS5 index"],
        },
      ],
      redactSensitive: true,
      homeDir: "/Users/alice",
      locale: "zh-CN",
    });

    expect(md).toContain("# 每日 AI 编码工作日报");
    expect(md).toContain("3 次提交 · 9 个文件 · +310/-42");
    expect(md).toContain("token=[REDACTED]");
    expect(md).not.toContain("secret123456789012345");
    expect(md).toContain("Add quota pacing");
  });

  it("builds a multi-day range summary Markdown", () => {
    const md = buildWorkReviewMarkdown({
      days: [sampleDay],
      mode: "range",
      gitActivity: [
        {
          projectPath: "/Users/alice/code/CodePal",
          dayKey: "2026-06-10",
          commitCount: 2,
          filesChanged: 4,
          insertions: 120,
          deletions: 15,
          latestSubjects: ["Ship Wave 1"],
        },
      ],
      locale: "en",
    });

    expect(md).toContain("# AI Coding Range Summary");
    expect(md).toContain("2 git commits (+120/-15)");
    expect(md).toContain("## CodePal (2 sessions");
  });
});
