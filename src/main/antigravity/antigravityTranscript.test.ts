import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHistoryStore } from "../history/historyStore";
import {
  antigravityTranscriptPath,
  createAntigravityTranscriptSync,
  importAntigravityTranscripts,
  readAntigravityTranscript,
} from "./antigravityTranscript";

const CID = "0b6c1f2e-1111-4222-8333-444455556666";
const tempDirs: string[] = [];

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-ag-transcript-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function line(entry: Record<string, unknown>) {
  return `${JSON.stringify(entry)}\n`;
}

const userLine = line({
  step_index: 0,
  type: "USER_INPUT",
  created_at: "2026-05-01T10:00:00Z",
  content: "<USER_REQUEST>\n  Fix the build\n</USER_REQUEST>\n<ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>",
});
const plannerLine = line({
  step_index: 1,
  type: "PLANNER_RESPONSE",
  created_at: "2026-05-01T10:00:05Z",
  model: "gemini-3-pro",
  content: "Let me look.",
  tool_calls: [
    { name: "run_command", args: { CommandLine: JSON.stringify("npm run build") } },
    { name: "view_file", args: { AbsolutePath: JSON.stringify("/tmp/a.ts"), StartLine: "3" } },
  ],
});
const firstResult = line({
  step_index: 2,
  type: "GENERIC",
  created_at: "2026-05-01T10:00:06Z",
  content: "Created At: 2026-05-01T10:00:06Z\nCompleted At: 2026-05-01T10:00:09Z\nbuild ok",
});
const secondResult = line({
  step_index: 3,
  type: "GENERIC",
  status: "ERROR",
  created_at: "2026-05-01T10:00:10Z",
  content: "file not found",
});

function writeTranscript(root: string, content: string) {
  const file = antigravityTranscriptPath(root, CID);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

describe("readAntigravityTranscript", () => {
  it("turns prompts, replies, tool calls and FIFO-matched results into activity items", () => {
    const file = writeTranscript(tempDir(), userLine + plannerLine + firstResult + secondResult);
    const read = readAntigravityTranscript(file, CID);

    expect(read.firstPrompt).toBe("Fix the build");
    expect(read.model).toBe("gemini-3-pro");
    expect(read.nextOffset).toBe(fs.statSync(file).size);
    expect(read.items.map((item) => [item.id, item.kind, item.toolPhase ?? null, item.body])).toEqual([
      [`antigravity:${CID}:0:user`, "message", null, "Fix the build"],
      [`antigravity:${CID}:1:assistant`, "message", null, "Let me look."],
      [`antigravity:${CID}:1:call:0`, "tool", "call", "npm run build"],
      [`antigravity:${CID}:1:call:1`, "tool", "call", JSON.stringify({ AbsolutePath: "/tmp/a.ts", StartLine: 3 }, null, 2)],
      [`antigravity:${CID}:2:result`, "tool", "result", "build ok"],
      [`antigravity:${CID}:3:result`, "tool", "result", "file not found"],
    ]);
    expect(read.items[4]).toMatchObject({
      toolName: "run_command",
      meta: { callId: `antigravity:${CID}:1:0` },
      timestamp: Date.parse("2026-05-01T10:00:09Z"),
    });
    expect(read.items[5]).toMatchObject({ toolName: "view_file", tone: "error", meta: { callId: `antigravity:${CID}:1:1` } });
    expect(read.lastTimestamp).toBe(Date.parse("2026-05-01T10:00:10Z"));
  });

  it("only advances the offset past lines whose tool calls already have results", () => {
    const file = writeTranscript(tempDir(), userLine + plannerLine + firstResult);
    const read = readAntigravityTranscript(file, CID);
    expect(read.nextOffset).toBe(Buffer.byteLength(userLine));

    fs.appendFileSync(file, secondResult);
    const resumed = readAntigravityTranscript(file, CID, read.nextOffset);
    expect(resumed.items.at(-1)).toMatchObject({ toolName: "view_file", toolPhase: "result" });
    expect(resumed.nextOffset).toBe(fs.statSync(file).size);
  });

  it("ignores a trailing partial line until it is complete", () => {
    const file = writeTranscript(tempDir(), userLine + plannerLine.slice(0, 20));
    const read = readAntigravityTranscript(file, CID);
    expect(read.items).toHaveLength(1);
    expect(read.nextOffset).toBe(Buffer.byteLength(userLine));
  });
});

describe("createAntigravityTranscriptSync", () => {
  it("emits only new items for the hooked session and persists the offset", () => {
    const home = tempDir();
    const file = writeTranscript(path.join(home, ".gemini", "antigravity"), userLine);
    const emitted: Array<[string, number]> = [];
    const stored = new Map<string, number>();
    const sync = createAntigravityTranscriptSync({
      homeDir: home,
      onItems: (sessionId, read) => emitted.push([sessionId, read.items.length]),
      getOffset: (cid) => stored.get(cid) ?? 0,
      setOffset: (cid, offset) => stored.set(cid, offset),
    });

    sync.syncNow(CID);
    fs.appendFileSync(file, plannerLine + firstResult + secondResult);
    sync.syncNow(CID);
    sync.syncNow(CID);
    sync.dispose();

    expect(emitted).toEqual([
      [`antigravity:${CID}`, 1],
      [`antigravity:${CID}`, 5],
    ]);
    expect(stored.get(CID)).toBe(fs.statSync(file).size);
  });
});

describe("importAntigravityTranscripts", () => {
  it("backfills transcript items into history once", () => {
    const root = tempDir();
    writeTranscript(root, userLine + plannerLine + firstResult + secondResult);
    const store = createHistoryStore({
      dbPath: path.join(tempDir(), "history.sqlite"),
      now: () => Date.parse("2026-05-02T00:00:00Z"),
    });
    try {
      expect(importAntigravityTranscripts(store, [root])).toBe(6);
      expect(importAntigravityTranscripts(store, [root])).toBe(0);

      expect(store.getRecentSessions({ maxAgeMs: 7 * 86_400_000, limit: 10 })).toEqual([
        expect.objectContaining({ id: `antigravity:${CID}`, title: "Fix the build", status: "completed" }),
      ]);
      expect(store.getSessionHistoryPage({ sessionId: `antigravity:${CID}`, limit: 50 }).items).toHaveLength(6);
    } finally {
      store.close();
    }
  });
});
