import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGeminiSessionWatcher } from "./geminiSessionWatcher";

describe("createGeminiSessionWatcher", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("discovers Gemini CLI session checkpoints and avoids duplicate emissions", async () => {
    const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "codepal-gemini-"));
    dirs.push(tmpRoot);
    const projDir = path.join(tmpRoot, "projhash123");
    const chatsDir = path.join(projDir, "chats");
    mkdirSync(chatsDir, { recursive: true });
    writeFileSync(path.join(projDir, ".project_root"), "/Users/dev/code/demo");
    writeFileSync(
      path.join(chatsDir, "session-2026-06-01.json"),
      JSON.stringify({
        sessionId: "gem-1",
        lastUpdated: new Date().toISOString(),
        messages: [
          { id: "u1", type: "user", content: "Inspect tests" },
          {
            id: "g1",
            type: "gemini",
            model: "gemini-2.5-flash",
            content: "Tests look good",
            tokens: { input: 600, output: 100, cached: 300 },
          },
        ],
      }),
    );

    const onEvent = vi.fn();
    const onUsageSnapshot = vi.fn();
    const onTokenUsage = vi.fn();
    const watcher = createGeminiSessionWatcher({
      tmpRoot,
      onEvent,
      onUsageSnapshot,
      onTokenUsage,
    });

    expect(await watcher.pollOnce()).toBe(true);
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent.mock.calls[0][0].meta?.projectName).toBe("demo");
    expect(onUsageSnapshot).toHaveBeenCalledTimes(1);
    expect(onTokenUsage).toHaveBeenCalledTimes(1);

    expect(await watcher.pollOnce()).toBe(false);
    expect(onEvent).toHaveBeenCalledTimes(1);
  });

  it("fails open when tmp root is absent", async () => {
    const onEvent = vi.fn();
    const watcher = createGeminiSessionWatcher({
      tmpRoot: path.join(os.tmpdir(), "nonexistent-gemini-tmp-xyz"),
      onEvent,
    });
    await expect(watcher.pollOnce()).resolves.toBe(false);
    expect(onEvent).not.toHaveBeenCalled();
  });
});
