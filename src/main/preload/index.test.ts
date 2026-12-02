import { beforeEach, describe, expect, it, vi } from "vitest";

const exposeInMainWorld = vi.fn();
const invoke = vi.fn();
const on = vi.fn();
const removeListener = vi.fn();

vi.mock("electron", () => ({
  contextBridge: {
    exposeInMainWorld,
  },
  ipcRenderer: {
    invoke,
    on,
    removeListener,
  },
}));

describe("preload history bridge", () => {
  beforeEach(() => {
    vi.resetModules();
    exposeInMainWorld.mockReset();
    invoke.mockReset();
    on.mockReset();
    removeListener.mockReset();
  });

  it("exposes history IPC methods to the renderer bridge", async () => {
    await import("./index");

    expect(exposeInMainWorld).toHaveBeenCalledTimes(1);
    const api = exposeInMainWorld.mock.calls[0]?.[1] as Record<string, unknown>;

    expect(typeof api.getHistoryDiagnostics).toBe("function");
    expect(typeof api.getSessionHistoryPage).toBe("function");
    expect(typeof api.getSessionHistorySummaries).toBe("function");
    expect(typeof api.clearHistoryStore).toBe("function");

    (api.getHistoryDiagnostics as () => Promise<unknown>)();
    (api.getSessionHistoryPage as (input: unknown) => Promise<unknown>)({
      sessionId: "session-1",
      limit: 25,
    });
    (api.getSessionHistorySummaries as (input: unknown) => Promise<unknown>)({
      maxAgeMs: 86_400_000,
      limit: 50,
    });
    (api.clearHistoryStore as () => Promise<unknown>)();

    expect(invoke).toHaveBeenNthCalledWith(1, "codepal:get-history-diagnostics");
    expect(invoke).toHaveBeenNthCalledWith(2, "codepal:get-session-history-page", {
      sessionId: "session-1",
      limit: 25,
    });
    expect(invoke).toHaveBeenNthCalledWith(3, "codepal:get-session-history-summaries", {
      maxAgeMs: 86_400_000,
      limit: 50,
    });
    expect(invoke).toHaveBeenNthCalledWith(4, "codepal:clear-history-store");
  });

  it("exposes onFocusSession listener", async () => {
    await import("./index");

    const api = exposeInMainWorld.mock.calls[0]?.[1] as Record<string, unknown>;
    const handler = vi.fn();

    (api.onFocusSession as (handler: (sessionId: string) => void) => () => void)(handler);

    expect(on).toHaveBeenCalledWith("codepal:focus-session", expect.any(Function));
  });

  it("exposes jumpToSessionTarget on the bridge", async () => {
    await import("./index");

    const api = exposeInMainWorld.mock.calls[0]?.[1] as Record<string, unknown>;

    expect(typeof api.jumpToSessionTarget).toBe("function");
  });

  it("exposes read-only quota controls without exposing gateway IPC", async () => {
    await import("./index");
    const api = exposeInMainWorld.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(api.startProviderGateway).toBeUndefined();
    expect(api.getProviderGatewayStatus).toBeUndefined();
    expect(api.generateLlmReport).toBeUndefined();
    (api.getQuotaMenuPins as () => Promise<unknown>)();
    const pins = [{ provider: "codex", windowId: "codex:primary", label: "Codex 5h" }];
    (api.setQuotaMenuPins as (value: unknown) => Promise<unknown>)(pins);
    (api.openCursorUsageDashboard as () => Promise<unknown>)();
    expect(invoke).toHaveBeenNthCalledWith(1, "codepal:get-quota-menu-pins");
    expect(invoke).toHaveBeenNthCalledWith(2, "codepal:set-quota-menu-pins", pins);
    expect(invoke).toHaveBeenNthCalledWith(3, "codepal:open-cursor-usage-dashboard");
  });
});
