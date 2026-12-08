import { describe, expect, it } from "vitest";
import type { SessionRecord } from "../../shared/sessionTypes";
import {
  formatTraySessionTitle,
  formatTraySessionTooltipLine,
  summarizeTraySessions,
} from "./trayStatusTitle";

function makeSession(overrides: Partial<SessionRecord>): SessionRecord {
  return {
    id: "s1",
    tool: "claude",
    status: "running",
    updatedAt: 10_000,
    activityItems: [],
    ...overrides,
  };
}

describe("trayStatusTitle", () => {
  it("formats compact macOS menu bar titles for attention and running counts", () => {
    expect(formatTraySessionTitle({ running: 0, attention: 0 })).toBe("");
    expect(formatTraySessionTitle({ running: 2, attention: 0 })).toBe(" ●2");
    expect(formatTraySessionTitle({ running: 0, attention: 1 })).toBe(" !1");
    expect(formatTraySessionTitle({ running: 3, attention: 2 })).toBe(" !2 ●3");
  });

  it("counts waiting, errored, and same-workspace colliding sessions in attention", () => {
    const summary = summarizeTraySessions(
      [
        makeSession({ id: "s1", status: "running", projectPath: "/repo/a", tool: "claude" }),
        makeSession({ id: "s2", status: "running", projectPath: "/repo/a", tool: "codex" }),
        makeSession({ id: "s3", status: "waiting", projectPath: "/repo/b", tool: "cursor" }),
      ],
      10_000,
    );
    expect(summary.running).toBe(2);
    expect(summary.attention).toBe(3);
  });

  it("formats bilingual tooltip lines", () => {
    expect(formatTraySessionTooltipLine({ running: 2, attention: 1 }, "zh-CN")).toBe(
      "会话：2 个运行中 · 1 个待关注",
    );
    expect(formatTraySessionTooltipLine({ running: 2, attention: 1 }, "en")).toBe(
      "Sessions: 2 running · 1 need attention",
    );
    expect(formatTraySessionTooltipLine({ running: 0, attention: 0 }, "en")).toBeNull();
  });
});
