import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { SessionEvent } from "../session/sessionStore";
import { createCursorSessionWatcher } from "./cursorSessionWatcher";

describe("cursorSessionWatcher", () => {
  let tmpDir: string | null = null;

  afterEach(() => {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
    tmpDir = null;
  });

  it("passively discovers Cursor agent transcripts, resolves project paths, and tracks turn_ended transitions", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-cursor-watch-"));
    const repoDir = path.join(tmpDir, "repo", "demo-plugin");
    fs.mkdirSync(repoDir, { recursive: true });
    const projectsRoot = path.join(tmpDir, ".cursor", "projects");
    const sessionId = "bc3c93fe-8b7a-4225-9330-4a3a2b0ed121";
    const transcriptDir = path.join(projectsRoot, "Users-demo-repo-demo-plugin", "agent-transcripts", sessionId);
    fs.mkdirSync(transcriptDir, { recursive: true });
    const filePath = path.join(transcriptDir, `${sessionId}.jsonl`);

    fs.writeFileSync(
      filePath,
      `${JSON.stringify({
        role: "user",
        message: {
          content: [
            {
              type: "text",
              text: "<timestamp>Wednesday, Dec 23, 2026, 5:54 PM (UTC+8)</timestamp>\n<user_query>\n帮我检查插件状态\n</user_query>",
            },
          ],
        },
      })}\n` +
        `${JSON.stringify({
          role: "assistant",
          message: {
            content: [
              {
                type: "tool_use",
                name: "Read",
                input: { path: path.join(repoDir, "README.md") },
              },
            ],
          },
        })}\n`,
    );

    const events: SessionEvent[] = [];
    const nowMs = Date.now();
    const watcher = createCursorSessionWatcher({
      projectsRoot,
      now: () => nowMs,
      onEvent: (event) => events.push(event),
    });

    expect(await watcher.pollOnce()).toBe(true);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      sessionId,
      tool: "cursor",
      status: "running",
      title: "帮我检查插件状态",
    });
    expect(events[0].activityItems?.map((item) => item.kind)).toEqual(["message", "tool"]);

    // Second poll without changes is a no-op
    expect(await watcher.pollOnce()).toBe(false);

    // Append turn_ended error
    fs.appendFileSync(
      filePath,
      `${JSON.stringify({ type: "turn_ended", status: "error", error: "usage limit reached" })}\n`,
    );
    expect(await watcher.pollOnce()).toBe(true);
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({
      sessionId,
      status: "error",
    });
    expect(events[1].activityItems?.[0]).toMatchObject({
      tone: "error",
      body: "usage limit reached",
    });
  });
});
