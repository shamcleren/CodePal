import { describe, expect, it } from "vitest";
import type { SessionRecord } from "./sessionTypes";
import { resolveSessionCapabilities } from "./capabilityResolver";

function baseSession(overrides: Partial<SessionRecord> = {}): SessionRecord {
  return {
    id: "s1",
    tool: "claude",
    status: "running",
    updatedAt: Date.now(),
    ...overrides,
  };
}

describe("resolveSessionCapabilities", () => {
  describe("jump", () => {
    it("is supported when externalApproval has a jumpTarget", () => {
      const session = baseSession({
        externalApproval: {
          kind: "approval_required",
          title: "Test",
          message: "Test",
          sourceTool: "claude",
          updatedAt: Date.now(),
          jumpTarget: {
            agent: "claude",
            fallbackBehavior: "activate_app",
          },
        },
      });
      const caps = resolveSessionCapabilities(session);
      expect(caps.jump.support).toBe("supported");
    });

    it("is supported when terminalContext has a tmux pane", () => {
      const session = baseSession({
        terminalContext: { app: "tmux", tmuxPane: "%1" },
      });
      const caps = resolveSessionCapabilities(session);
      expect(caps.jump.support).toBe("supported");
    });

    it("is supported when terminalContext has a tty", () => {
      const session = baseSession({
        terminalContext: { tty: "/dev/ttys001" },
      });
      const caps = resolveSessionCapabilities(session);
      expect(caps.jump.support).toBe("supported");
    });

    it("is unsupported when no terminal context or jump target", () => {
      const session = baseSession();
      const caps = resolveSessionCapabilities(session);
      expect(caps.jump.support).toBe("unsupported");
    });

    it("is best_effort for native desktop agents like Antigravity and Cursor", () => {
      const ag = resolveSessionCapabilities(baseSession({ tool: "antigravity", projectPath: "/repo/demo" }));
      expect(ag.jump.support).toBe("best_effort");
      expect(ag.openRepo.support).toBe("supported");

      const cursor = resolveSessionCapabilities(baseSession({ tool: "cursor" }));
      expect(cursor.jump.support).toBe("best_effort");
    });

    it("is supported for Codex sessions with a valid thread UUID and best_effort otherwise", () => {
      const precise = resolveSessionCapabilities(
        baseSession({
          tool: "codex",
          id: "019d5259-c667-7f20-8671-cfef325536d3",
        }),
      );
      expect(precise.jump.support).toBe("supported");
      expect(precise.jump.confidence).toBe("high");

      const prefixed = resolveSessionCapabilities(
        baseSession({
          tool: "codex",
          id: "codex:019d5259-c667-7f20-8671-cfef325536d3",
        }),
      );
      expect(prefixed.jump.support).toBe("supported");

      const nonUuid = resolveSessionCapabilities(
        baseSession({
          tool: "codex",
          id: "codex-synthetic-session",
        }),
      );
      expect(nonUuid.jump.support).toBe("best_effort");
    });

    it("resolves JetBrains app name dynamically from meta.editorName", () => {
      const idea = resolveSessionCapabilities(
        baseSession({
          tool: "jetbrains",
          meta: { editorName: "JetBrainsIntelliJIDEA" },
        }),
      );
      expect(idea.jump.support).toBe("best_effort");
      expect(idea.jump.reason).toContain("IntelliJ IDEA");
    });

    it("enables best_effort jump for live CLI sessions with a valid projectPath", () => {
      const liveClaude = resolveSessionCapabilities(
        baseSession({
          tool: "claude",
          status: "running",
          projectPath: "/Users/dev/codepal",
        }),
      );
      expect(liveClaude.jump.support).toBe("best_effort");

      const doneClaude = resolveSessionCapabilities(
        baseSession({
          tool: "claude",
          status: "completed",
          projectPath: "/Users/dev/codepal",
        }),
      );
      expect(doneClaude.jump.support).toBe("unsupported");
    });
  });

  describe("sendMessage", () => {
    it("is unsupported even when terminal delivery would be technically possible", () => {
      const session = baseSession({
        terminalContext: { tmuxPane: "%1" },
      });
      const caps = resolveSessionCapabilities(session);
      expect(caps.sendMessage.support).toBe("unsupported");
      expect(caps.sendMessage.reason).toContain("disabled");
    });

    it("is unsupported when terminalContext exists but reply is disabled", () => {
      const session = baseSession({
        terminalContext: { app: "Terminal" },
      });
      const caps = resolveSessionCapabilities(session);
      expect(caps.sendMessage.support).toBe("unsupported");
      expect(caps.sendMessage.reason).toContain("disabled");
    });

    it("is unsupported when no terminal context", () => {
      const session = baseSession();
      const caps = resolveSessionCapabilities(session);
      expect(caps.sendMessage.support).toBe("unsupported");
    });
  });

  describe("openRepo", () => {
    it("is supported when workspacePath is in jumpTarget", () => {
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
      const caps = resolveSessionCapabilities(session);
      expect(caps.openRepo.support).toBe("supported");
    });

    it("is best_effort otherwise", () => {
      const session = baseSession();
      const caps = resolveSessionCapabilities(session);
      expect(caps.openRepo.support).toBe("best_effort");
    });
  });
});
