import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createOpenCodeSessionWatcher } from "./opencodeSessionWatcher";

describe("createOpenCodeSessionWatcher", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("polls OpenCode storage and deduplicates unchanged polls and token writes", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "codepal-opencode-"));
    dirs.push(root);
    const now = Date.now();

    mkdirSync(path.join(root, "session", "proj1"), { recursive: true });
    mkdirSync(path.join(root, "message", "ses_1"), { recursive: true });
    mkdirSync(path.join(root, "part", "msg_1"), { recursive: true });

    writeFileSync(
      path.join(root, "session", "proj1", "ses_1.json"),
      JSON.stringify({
        id: "ses_1",
        directory: "/Users/dev/app",
        title: "Fix sidebar",
        time: { created: now - 5000, updated: now },
      }),
    );
    writeFileSync(
      path.join(root, "message", "ses_1", "msg_1.json"),
      JSON.stringify({
        id: "msg_1",
        sessionID: "ses_1",
        role: "assistant",
        modelID: "claude-sonnet-4-5",
        time: { created: now - 2000, completed: now },
        tokens: { input: 500, output: 150, cache: { read: 200, write: 0 } },
      }),
    );
    writeFileSync(
      path.join(root, "part", "msg_1", "part_1.json"),
      JSON.stringify({ id: "part_1", type: "text", text: "Sidebar fixed." }),
    );

    const onEvent = vi.fn();
    const onUsageSnapshot = vi.fn();
    const onTokenUsage = vi.fn();
    const watcher = createOpenCodeSessionWatcher({
      storageRoot: root,
      onEvent,
      onUsageSnapshot,
      onTokenUsage,
    });

    const first = await watcher.pollOnce();
    expect(first).toBe(true);
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onUsageSnapshot).toHaveBeenCalledTimes(1);
    expect(onTokenUsage).toHaveBeenCalledTimes(1);

    // Second poll without changes does not re-emit
    const second = await watcher.pollOnce();
    expect(second).toBe(false);
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onTokenUsage).toHaveBeenCalledTimes(1);
  });

  it("fails open when storage directory does not exist", async () => {
    const onEvent = vi.fn();
    const watcher = createOpenCodeSessionWatcher({
      storageRoot: path.join(os.tmpdir(), "nonexistent-opencode-dir-xyz"),
      onEvent,
    });
    await expect(watcher.pollOnce()).resolves.toBe(false);
    expect(onEvent).not.toHaveBeenCalled();
  });
});
