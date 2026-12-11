import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCodeBuddySessionWatcher } from "./codebuddySessionWatcher";

const transcriptFixturePath = path.resolve(
  __dirname,
  "../../../tests/fixtures/codebuddy/transcript-basic.jsonl",
);
const transcriptFixture = fs.readFileSync(transcriptFixturePath, "utf8");

describe("createCodeBuddySessionWatcher", () => {
  let tmpDir: string | null = null;

  afterEach(() => {
    vi.restoreAllMocks();
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = null;
    }
  });

  it("reads CodeBuddy transcript lines incrementally and emits assistant messages", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-codebuddy-"));
    const projectDir = path.join(tmpDir, "Users-demo-codepal");
    fs.mkdirSync(projectDir, { recursive: true });
    const filePath = path.join(projectDir, "transcript-basic.jsonl");

    fs.writeFileSync(filePath, `${transcriptFixture.split("\n")[0]}\n`);

    const onEvent = vi.fn();
    const watcher = createCodeBuddySessionWatcher({
      projectsRoot: tmpDir,
      onEvent,
      initialBootstrapLookbackMs: Number.POSITIVE_INFINITY,
    });

    await watcher.pollOnce();
    await watcher.pollOnce();

    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent.mock.calls[0]?.[0]).toMatchObject({
      sessionId: "transcript-basic",
      tool: "codebuddy",
      status: "running",
      task: "帮我看一下当前仓库的问题",
    });

    fs.appendFileSync(filePath, `${transcriptFixture.split("\n")[1]}\n`);

    await watcher.pollOnce();

    expect(onEvent).toHaveBeenCalledTimes(2);
    expect(onEvent.mock.calls[1]?.[0]).toMatchObject({
      sessionId: "transcript-basic",
      status: "completed",
      activityItems: [
        expect.objectContaining({
          kind: "message",
          source: "assistant",
          body: "我先检查一下仓库结构和最近变更。",
        }),
      ],
    });
  });

  it("backfills tool result names from earlier CodeBuddy tool calls", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-codebuddy-"));
    const projectDir = path.join(tmpDir, "Users-demo-codepal");
    fs.mkdirSync(projectDir, { recursive: true });
    const filePath = path.join(projectDir, "transcript-basic.jsonl");

    fs.writeFileSync(filePath, "");

    const onEvent = vi.fn();
    const watcher = createCodeBuddySessionWatcher({
      projectsRoot: tmpDir,
      onEvent,
      initialBootstrapLookbackMs: Number.POSITIVE_INFINITY,
    });

    for (const line of transcriptFixture.trim().split("\n")) {
      fs.appendFileSync(filePath, `${line}\n`);
      await watcher.pollOnce();
    }

    expect(onEvent).toHaveBeenCalledTimes(4);
    expect(onEvent.mock.calls[3]?.[0]).toMatchObject({
      task: "# CodePal",
      activityItems: [
        expect.objectContaining({
          title: "Read",
          toolName: "Read",
          toolPhase: "result",
          meta: expect.objectContaining({
            callId: "toolu_read_1",
          }),
        }),
      ],
    });
  });

  it("reads CodeBuddy CN app ui_messages and emits user and assistant messages", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-codebuddy-ui-"));
    const tasksRoot = path.join(tmpDir, "tasks");
    const taskDir = path.join(tasksRoot, "1759217450870");
    fs.mkdirSync(taskDir, { recursive: true });
    const filePath = path.join(taskDir, "ui_messages.json");
    fs.writeFileSync(
      filePath,
      JSON.stringify([
        {
          ts: 1759217450933,
          type: "say",
          say: "text",
          text: "给我一句话",
          conversationHistoryIndex: -1,
        },
        {
          ts: 1759217454811,
          type: "say",
          say: "text",
          text: "你好！",
          partial: false,
          conversationHistoryIndex: 0,
        },
        {
          ts: 1759217455426,
          type: "ask",
          ask: "followup",
          text: JSON.stringify({
            question: "",
            conversationId: "c-8619-1759217450870",
          }),
          partial: false,
          conversationHistoryIndex: 0,
        },
      ]),
    );

    const onEvent = vi.fn();
    const watcher = createCodeBuddySessionWatcher({
      projectsRoot: path.join(tmpDir, "projects"),
      appTasksRoot: tasksRoot,
      onEvent,
      initialBootstrapLookbackMs: Number.POSITIVE_INFINITY,
    });

    await watcher.pollOnce();

    expect(onEvent).toHaveBeenCalledTimes(3);
    expect(onEvent.mock.calls[0]?.[0]).toMatchObject({
      sessionId: "c-8619-1759217450870",
      tool: "codebuddy",
      status: "running",
      task: "给我一句话",
      activityItems: [
        expect.objectContaining({
          kind: "message",
          source: "user",
          body: "给我一句话",
        }),
      ],
    });
    expect(onEvent.mock.calls[1]?.[0]).toMatchObject({
      sessionId: "c-8619-1759217450870",
      tool: "codebuddy",
      status: "running",
      task: "你好！",
      activityItems: [
        expect.objectContaining({
          kind: "message",
          source: "assistant",
          body: "你好！",
        }),
      ],
    });
    expect(onEvent.mock.calls[2]?.[0]).toMatchObject({
      sessionId: "c-8619-1759217450870",
      tool: "codebuddy",
      status: "completed",
    });
  });

  it("keeps a stable ui session id when conversationId appears in a later poll", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-codebuddy-ui-late-conv-"));
    const tasksRoot = path.join(tmpDir, "tasks");
    const taskDir = path.join(tasksRoot, "1760151605769");
    fs.mkdirSync(taskDir, { recursive: true });
    const filePath = path.join(taskDir, "ui_messages.json");
    fs.writeFileSync(
      filePath,
      JSON.stringify([
        {
          ts: 1760151605798,
          type: "say",
          say: "text",
          text: "给我一句话",
          conversationHistoryIndex: -1,
        },
        {
          ts: 1760151610567,
          type: "say",
          say: "text",
          text: "你好！",
          partial: false,
          conversationHistoryIndex: 0,
        },
      ]),
    );

    const onEvent = vi.fn();
    const watcher = createCodeBuddySessionWatcher({
      projectsRoot: path.join(tmpDir, "projects"),
      appTasksRoot: tasksRoot,
      onEvent,
      initialBootstrapLookbackMs: Number.POSITIVE_INFINITY,
    });

    await watcher.pollOnce();

    fs.writeFileSync(
      filePath,
      JSON.stringify([
        {
          ts: 1760151605798,
          type: "say",
          say: "text",
          text: "给我一句话",
          conversationHistoryIndex: -1,
        },
        {
          ts: 1760151610567,
          type: "say",
          say: "text",
          text: "你好！",
          partial: false,
          conversationHistoryIndex: 0,
        },
        {
          ts: 1760151612000,
          type: "ask",
          ask: "followup",
          text: JSON.stringify({
            question: "",
            conversationId: "c-10425-1760151605769",
          }),
          partial: false,
          conversationHistoryIndex: 1,
        },
        {
          ts: 1760151613000,
          type: "say",
          say: "text",
          text: "再补一句。",
          partial: false,
          conversationHistoryIndex: 1,
        },
      ]),
    );

    await watcher.pollOnce();

    expect(onEvent.mock.calls[0]?.[0]).toMatchObject({
      sessionId: "codebuddy-ui:1760151605769",
    });
    expect(onEvent.mock.calls[1]?.[0]).toMatchObject({
      sessionId: "codebuddy-ui:1760151605769",
    });
    expect(onEvent.mock.calls[2]?.[0]).toMatchObject({
      sessionId: "codebuddy-ui:1760151605769",
      status: "completed",
    });
    expect(onEvent.mock.calls[3]?.[0]).toMatchObject({
      sessionId: "codebuddy-ui:1760151605769",
      activityItems: [
        expect.objectContaining({
          source: "assistant",
          body: "再补一句。",
        }),
      ],
    });
  });

  it("reads CodeBuddy IDE history transcripts and emits user and assistant content from message files", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-codebuddy-ide-history-"));
    const historyRoot = path.join(tmpDir, "CodeBuddyExtension", "Data");
    const conversationDir = path.join(
      historyRoot,
      "user-1",
      "CodeBuddyIDE",
      "user-1",
      "history",
      "workspace-1",
      "030c49b34692413a8cd7b1c9817b0d57",
    );
    const messagesDir = path.join(conversationDir, "messages");
    fs.mkdirSync(messagesDir, { recursive: true });
    fs.writeFileSync(
      path.join(conversationDir, "index.json"),
      JSON.stringify(
        {
          messages: [
            {
              id: "f16ad1bf452f46b183cf43914fb40fec",
              type: "text",
              role: "user",
              isComplete: true,
            },
            {
              id: "7fa30d20b1fb4a149c248f70b53b912b",
              type: "text",
              role: "assistant",
              isComplete: true,
            },
          ],
          requests: [
            {
              id: "2c15675026434c36b91e06d2837784b2",
              type: "craft",
              messages: [
                "f16ad1bf452f46b183cf43914fb40fec",
                "7fa30d20b1fb4a149c248f70b53b912b",
              ],
              state: "complete",
              startedAt: 1775569531215,
            },
          ],
        },
        null,
        2,
      ),
    );
    fs.writeFileSync(
      path.join(messagesDir, "f16ad1bf452f46b183cf43914fb40fec.json"),
      JSON.stringify({
        role: "user",
        message: JSON.stringify({
          role: "user",
          content: [
            {
              type: "text",
              text: "<user_query>\n欢迎使用 CodePal\n</user_query>",
            },
          ],
        }),
        id: "f16ad1bf452f46b183cf43914fb40fec",
        extra: JSON.stringify({
          sourceContentBlocks: [{ type: "text", text: "欢迎使用 CodePal" }],
        }),
      }),
    );
    fs.writeFileSync(
      path.join(messagesDir, "7fa30d20b1fb4a149c248f70b53b912b.json"),
      JSON.stringify({
        role: "assistant",
        message: JSON.stringify({
          role: "assistant",
          content: [
            {
              type: "reasoning",
              text: "用户让我直接说欢迎使用 CodePal。",
            },
            {
              type: "text",
              text: "谢谢！我是CodePal，很高兴为您服务。请问有什么可以帮您的？",
            },
          ],
        }),
        id: "7fa30d20b1fb4a149c248f70b53b912b",
      }),
    );

    const onEvent = vi.fn();
    const watcher = createCodeBuddySessionWatcher({
      projectsRoot: path.join(tmpDir, "projects"),
      appHistoryRoot: historyRoot,
      onEvent,
      initialBootstrapLookbackMs: Number.POSITIVE_INFINITY,
    });

    await watcher.pollOnce();

    expect(onEvent).toHaveBeenCalledTimes(3);
    expect(onEvent).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        sessionId: "030c49b34692413a8cd7b1c9817b0d57",
        tool: "codebuddy",
        status: "running",
        task: "欢迎使用 CodePal",
        activityItems: [
          expect.objectContaining({
            kind: "message",
            source: "user",
            body: "欢迎使用 CodePal",
          }),
        ],
      }),
    );
    expect(onEvent).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        sessionId: "030c49b34692413a8cd7b1c9817b0d57",
        tool: "codebuddy",
        status: "running",
        task: "欢迎使用 CodePal",
        activityItems: [
          expect.objectContaining({
            kind: "message",
            source: "assistant",
            body: "谢谢！我是CodePal，很高兴为您服务。请问有什么可以帮您的？",
          }),
        ],
      }),
    );
    expect(onEvent).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        sessionId: "030c49b34692413a8cd7b1c9817b0d57",
        tool: "codebuddy",
        status: "completed",
      }),
    );
  });

  it("skips unchanged message files and picks up late data and request completion", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-codebuddy-history-updates-"));
    const conversation = path.join(tmpDir, "history", "workspace", "session");
    const messages = path.join(conversation, "messages");
    const index = path.join(conversation, "index.json");
    fs.mkdirSync(messages, { recursive: true });
    const userFile = path.join(messages, "user.json");
    const draftFile = path.join(messages, "draft.json");
    const lateFile = path.join(messages, "late.json");
    const message = (role: string, text: string, model: string) => JSON.stringify({
      role, message: JSON.stringify({ content: [{ type: "text", text }] }),
      extra: JSON.stringify({ requestId: "request", model }),
    });
    const updateRequest = (state: string) => fs.writeFileSync(index, JSON.stringify({
      messages: [{ id: "user" }, { id: "draft" }, { id: "late" }],
      requests: [{ id: "request", messages: ["user", "draft", "late"], state }],
    }));
    updateRequest("running");
    fs.writeFileSync(userFile, message("user", "问一个问题", "original-model"));
    fs.writeFileSync(draftFile, "{");

    const onEvent = vi.fn();
    const readFile = vi.spyOn(fs.promises, "readFile");
    const watcher = createCodeBuddySessionWatcher({ projectsRoot: "", appHistoryRoot: tmpDir, onEvent });
    await Promise.all([watcher.pollOnce(), watcher.pollOnce()]);
    expect(onEvent).toHaveBeenCalledTimes(1);
    readFile.mockClear();
    await watcher.pollOnce();
    expect(readFile).not.toHaveBeenCalled();

    fs.writeFileSync(draftFile, message("assistant", "补全的回复", "original-model"));
    fs.writeFileSync(lateFile, message("assistant", "晚到的回复", "original-model"));
    await watcher.pollOnce();
    expect(onEvent).toHaveBeenCalledTimes(3);

    fs.writeFileSync(userFile, message("user", "问一个问题", "revised-model"));
    updateRequest("complete");
    await watcher.pollOnce();
    expect(onEvent).toHaveBeenLastCalledWith(expect.objectContaining({
      status: "completed", meta: expect.objectContaining({ model: "revised-model" }),
    }));
    await watcher.pollOnce();
    expect(onEvent).toHaveBeenCalledTimes(4);
  });

  it("extracts token usage from CodeBuddy IDE history request usage", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "codepal-codebuddy-ide-usage-"));
    const historyRoot = path.join(tmpDir, "CodeBuddyExtension", "Data");
    const projectDir = path.join(tmpDir, "workspace", "CodeBuddyProject");
    fs.mkdirSync(projectDir, { recursive: true });
    const conversationDir = path.join(
      historyRoot,
      "user-1",
      "CodeBuddyIDE",
      "user-1",
      "history",
      "workspace-1",
      "usage-session",
    );
    const messagesDir = path.join(conversationDir, "messages");
    fs.mkdirSync(messagesDir, { recursive: true });
    fs.writeFileSync(
      path.join(conversationDir, "index.json"),
      JSON.stringify(
        {
          messages: [
            {
              id: "message-1",
              type: "text",
              role: "user",
              isComplete: true,
            },
          ],
          requests: [
            {
              id: "request-1",
              messages: ["message-1"],
              state: "complete",
              startedAt: 1775569531215,
              usage: {
                inputTokens: 157067,
                outputTokens: 1326,
                totalTokens: 158393,
                lastTokens: 48042,
              },
            },
          ],
        },
        null,
        2,
      ),
    );
    const messagePath = path.join(messagesDir, "message-1.json");
    fs.writeFileSync(
      messagePath,
      JSON.stringify({
        role: "user",
        message: JSON.stringify({
          role: "user",
          content: [
            {
              type: "text",
              text: `<user_info>\nWorkspace Folder: ${projectDir}\n</user_info>\n\n<user_query>\n你好\n</user_query>`,
            },
          ],
        }),
        extra: JSON.stringify({
          requestId: "request-1",
          modelId: "hy3-preview-agent-ioa",
          modelName: "Hy3 preview",
          sourceContentBlocks: [{ type: "text", text: "你好" }],
        }),
      }),
    );
    fs.utimesSync(messagePath, new Date(1775569531000), new Date(1775569531000));

    const onEvent = vi.fn();
    const onTokenUsage = vi.fn();
    const onUsageSnapshot = vi.fn();
    const watcher = createCodeBuddySessionWatcher({
      projectsRoot: path.join(tmpDir, "projects"),
      appHistoryRoot: historyRoot,
      onEvent,
      onTokenUsage,
      onUsageSnapshot,
      initialBootstrapLookbackMs: Number.POSITIVE_INFINITY,
    });

    await watcher.pollOnce();

    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "update",
        sessionId: "usage-session",
        tool: "codebuddy",
        status: "running",
        activityItems: [
          expect.objectContaining({
            kind: "message",
            source: "user",
            body: "你好",
            meta: {
              model: "Hy3 preview",
            },
          }),
        ],
      }),
    );
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "update",
        sessionId: "usage-session",
        tool: "codebuddy",
        status: "completed",
        meta: expect.objectContaining({
          request_id: "request-1",
          model: "Hy3 preview",
          workspacePath: projectDir,
        }),
      }),
    );
    expect(onTokenUsage).toHaveBeenCalledTimes(1);
    expect(onTokenUsage).toHaveBeenCalledWith({
      sessionId: "usage-session",
      agent: "codebuddy",
      model: "Hy3 preview",
      timestamp: 1775569531215,
      inputTokens: 157067,
      outputTokens: 1326,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      reasoningTokens: 0,
      sourceKind: "codebuddy-history",
      sourceKey: "usage-session:request-1",
      projectPath: projectDir,
      projectName: "CodeBuddyProject",
    });
    expect(onUsageSnapshot).toHaveBeenCalledWith({
      agent: "codebuddy",
      sessionId: "usage-session",
      source: "session-derived",
      updatedAt: 1775569531215,
      tokens: {
        input: 157067,
        output: 1326,
        total: 158393,
        cachedInput: 0,
        reasoningOutput: 0,
      },
      context: {
        used: 48042,
      },
      meta: {
        model: "Hy3 preview",
      },
    });
  });
});
