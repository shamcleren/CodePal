import { describe, expect, it, vi } from "vitest";
import type { SessionRecord } from "../../shared/sessionTypes";
import { createActionBroker, type ActionBrokerSessionStore } from "./actionBroker";

function baseSession(overrides: Partial<SessionRecord> = {}): SessionRecord {
  return {
    id: "s1",
    tool: "claude",
    status: "completed",
    updatedAt: Date.now(),
    ...overrides,
  };
}

function createMockStore(session?: SessionRecord): ActionBrokerSessionStore {
  return {
    getSession: vi.fn(() => session ?? null),
  };
}

function createMockJumpService() {
  return { jumpTo: vi.fn().mockResolvedValue({ ok: true, mode: "precise" }) };
}

function createMockTerminalTextSender() {
  return { send: vi.fn().mockResolvedValue({ ok: true }) };
}

function createMockOpenPath() {
  return vi.fn().mockResolvedValue("");
}

describe("ActionBroker", () => {
  describe("executeAction", () => {
    it("returns error when session not found", async () => {
      const broker = createActionBroker({
        sessionStore: createMockStore(undefined),
        jumpService: createMockJumpService(),
        terminalTextSender: createMockTerminalTextSender(),
        openPath: createMockOpenPath(),
      });

      const result = await broker.executeAction("missing", "jump");
      expect(result).toEqual({
        ok: false,
        action: "jump",
        sessionId: "missing",
        error: "Session not found",
      });
    });
  });

  describe("jump", () => {
    it("succeeds when session has a jump target", async () => {
      const jumpService = createMockJumpService();
      const session = baseSession({
        externalApproval: {
          kind: "approval_required",
          title: "Test",
          message: "Test",
          sourceTool: "claude",
          updatedAt: Date.now(),
          jumpTarget: {
            agent: "claude",
            appName: "Claude",
            fallbackBehavior: "activate_app",
          },
        },
      });

      const broker = createActionBroker({
        sessionStore: createMockStore(session),
        jumpService,
        terminalTextSender: createMockTerminalTextSender(),
        openPath: createMockOpenPath(),
      });

      const result = await broker.executeAction("s1", "jump");
      expect(result.ok).toBe(true);
      expect(jumpService.jumpTo).toHaveBeenCalled();
    });

    it("derives jump target from terminalContext when no externalApproval", async () => {
      const jumpService = createMockJumpService();
      const session = baseSession({
        terminalContext: { tmuxPane: "%1", app: "tmux" },
      });

      const broker = createActionBroker({
        sessionStore: createMockStore(session),
        jumpService,
        terminalTextSender: createMockTerminalTextSender(),
        openPath: createMockOpenPath(),
      });

      const result = await broker.executeAction("s1", "jump");
      expect(result.ok).toBe(true);
      expect(jumpService.jumpTo).toHaveBeenCalledWith(
        expect.objectContaining({ tmuxPane: "%1", fallbackBehavior: "activate_app" }),
      );
    });

    it("fails when no jump target is available", async () => {
      const session = baseSession();
      const broker = createActionBroker({
        sessionStore: createMockStore(session),
        jumpService: createMockJumpService(),
        terminalTextSender: createMockTerminalTextSender(),
        openPath: createMockOpenPath(),
      });

      const result = await broker.executeAction("s1", "jump");
      expect(result.ok).toBe(false);
      expect(result.error).toBeDefined();
    });

    it("activates native desktop agent app and workspace for Antigravity sessions", async () => {
      const jumpService = createMockJumpService();
      const session = baseSession({
        tool: "antigravity",
        projectPath: "/Users/dev/starlight-nest",
      });
      const broker = createActionBroker({
        sessionStore: createMockStore(session),
        jumpService,
        terminalTextSender: createMockTerminalTextSender(),
        openPath: createMockOpenPath(),
      });

      const result = await broker.executeAction("s1", "jump");
      expect(result.ok).toBe(true);
      expect(jumpService.jumpTo).toHaveBeenCalledWith(
        expect.objectContaining({
          agent: "antigravity",
          appName: "Antigravity",
          workspacePath: "/Users/dev/starlight-nest",
          sessionId: "s1",
          fallbackBehavior: "activate_app",
        }),
      );
    });

    it("passes Codex thread UUID as conversationId and sessionId for precise deep-link jump", async () => {
      const jumpService = createMockJumpService();
      const threadId = "019d5259-c667-7f20-8671-cfef325536d3";
      const session = baseSession({
        id: threadId,
        tool: "codex",
        projectPath: "/Users/dev/codepal",
      });
      const broker = createActionBroker({
        sessionStore: createMockStore(session),
        jumpService,
        terminalTextSender: createMockTerminalTextSender(),
        openPath: createMockOpenPath(),
      });

      const result = await broker.executeAction(threadId, "jump");
      expect(result.ok).toBe(true);
      expect(jumpService.jumpTo).toHaveBeenCalledWith(
        expect.objectContaining({
          agent: "codex",
          appName: "Codex",
          workspacePath: "/Users/dev/codepal",
          sessionId: threadId,
          conversationId: threadId,
          fallbackBehavior: "activate_app",
        }),
      );
    });

    it("normalizes terminalContext.app via appNameForOpen and resolves JetBrains editorName", async () => {
      const jumpService = createMockJumpService();
      const vscodeSession = baseSession({
        tool: "claude",
        projectPath: "/Users/dev/codepal",
        terminalContext: { app: "vscode", tty: "/dev/ttys002" },
      });
      const broker1 = createActionBroker({
        sessionStore: createMockStore(vscodeSession),
        jumpService,
        terminalTextSender: createMockTerminalTextSender(),
        openPath: createMockOpenPath(),
      });
      await broker1.executeAction("s1", "jump");
      expect(jumpService.jumpTo).toHaveBeenLastCalledWith(
        expect.objectContaining({
          appName: "Visual Studio Code",
          tty: "/dev/ttys002",
        }),
      );

      const jetbrainsSession = baseSession({
        tool: "jetbrains",
        projectPath: "/Users/dev/backend",
        meta: { editorName: "JetBrainsWebStorm" },
      });
      const broker2 = createActionBroker({
        sessionStore: createMockStore(jetbrainsSession),
        jumpService,
        terminalTextSender: createMockTerminalTextSender(),
        openPath: createMockOpenPath(),
      });
      await broker2.executeAction("s1", "jump");
      expect(jumpService.jumpTo).toHaveBeenLastCalledWith(
        expect.objectContaining({
          agent: "jetbrains",
          appName: "WebStorm",
          workspacePath: "/Users/dev/backend",
        }),
      );
    });

    it("builds a live CLI jump target when running Claude has a workspacePath but no terminalContext", async () => {
      const jumpService = createMockJumpService();
      const session = baseSession({
        tool: "claude",
        status: "running",
        projectPath: "/Users/dev/codepal",
      });
      const broker = createActionBroker({
        sessionStore: createMockStore(session),
        jumpService,
        terminalTextSender: createMockTerminalTextSender(),
        openPath: createMockOpenPath(),
      });

      const result = await broker.executeAction("s1", "jump");
      expect(result.ok).toBe(true);
      expect(jumpService.jumpTo).toHaveBeenCalledWith(
        expect.objectContaining({
          agent: "claude",
          workspacePath: "/Users/dev/codepal",
          sessionId: "s1",
        }),
      );
    });
  });

  describe("sendMessage", () => {
    it("delegates to terminal text sender", async () => {
      const terminalTextSender = createMockTerminalTextSender();
      const session = baseSession({
        terminalContext: { tmuxPane: "%1" },
      });

      const broker = createActionBroker({
        sessionStore: createMockStore(session),
        jumpService: createMockJumpService(),
        terminalTextSender,
        openPath: createMockOpenPath(),
      });

      const result = await broker.executeAction("s1", "sendMessage", { text: "hello" });
      expect(result.ok).toBe(true);
      expect(terminalTextSender.send).toHaveBeenCalledWith(session, "hello");
    });

    it("fails when no text is provided", async () => {
      const broker = createActionBroker({
        sessionStore: createMockStore(baseSession()),
        jumpService: createMockJumpService(),
        terminalTextSender: createMockTerminalTextSender(),
        openPath: createMockOpenPath(),
      });

      const result = await broker.executeAction("s1", "sendMessage");
      expect(result.ok).toBe(false);
      expect(result.error).toBe("No message text");
    });
  });

  describe("openRepo", () => {
    it("opens workspacePath from jumpTarget", async () => {
      const openPath = createMockOpenPath();
      const session = baseSession({
        externalApproval: {
          kind: "approval_required",
          title: "Test",
          message: "Test",
          sourceTool: "claude",
          updatedAt: Date.now(),
          jumpTarget: {
            agent: "claude",
            workspacePath: "/Users/dev/project",
            fallbackBehavior: "activate_app",
          },
        },
      });

      const broker = createActionBroker({
        sessionStore: createMockStore(session),
        jumpService: createMockJumpService(),
        terminalTextSender: createMockTerminalTextSender(),
        openPath,
      });

      const result = await broker.executeAction("s1", "openRepo");
      expect(result.ok).toBe(true);
      expect(openPath).toHaveBeenCalledWith("/Users/dev/project");
    });

    it("fails when no workspacePath is available", async () => {
      const session = baseSession();
      const broker = createActionBroker({
        sessionStore: createMockStore(session),
        jumpService: createMockJumpService(),
        terminalTextSender: createMockTerminalTextSender(),
        openPath: createMockOpenPath(),
      });

      const result = await broker.executeAction("s1", "openRepo");
      expect(result.ok).toBe(false);
      expect(result.error).toBe("No repository path available");
    });

    it("surfaces Electron shell.openPath error strings as failures", async () => {
      const openPath = vi.fn().mockResolvedValue("Failed to open path");
      const session = baseSession({ projectPath: "/Users/dev/missing" });
      const broker = createActionBroker({
        sessionStore: createMockStore(session),
        jumpService: createMockJumpService(),
        terminalTextSender: createMockTerminalTextSender(),
        openPath,
      });

      const result = await broker.executeAction("s1", "openRepo");
      expect(result.ok).toBe(false);
      expect(result.error).toBe("Failed to open path");
    });
  });
});
