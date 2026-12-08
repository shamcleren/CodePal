import http from "node:http";
import path from "node:path";
import type { OtlpReceiverStatus } from "../../shared/appSettings";
import type { SessionEvent } from "../session/sessionStore";
import type { ActivityItem } from "../../shared/sessionTypes";
import type { TokenUsageWrite, UsageSnapshot } from "../../shared/usageTypes";

export type { OtlpReceiverStatus };

type OtlpKeyValue = {
  key?: string;
  value?: {
    stringValue?: string;
    intValue?: string | number;
    doubleValue?: number;
    boolValue?: boolean;
  };
};

type OtlpSpan = {
  traceId?: string;
  spanId?: string;
  name?: string;
  startTimeUnixNano?: string | number;
  endTimeUnixNano?: string | number;
  attributes?: OtlpKeyValue[];
  status?: { code?: number | string; message?: string };
};

type OtlpLogRecord = {
  timeUnixNano?: string | number;
  severityText?: string;
  body?: { stringValue?: string };
  attributes?: OtlpKeyValue[];
};

export type OtlpParsedSignal = {
  events: SessionEvent[];
  usageSnapshots: UsageSnapshot[];
  tokenWrites: TokenUsageWrite[];
  spanCount: number;
  logCount: number;
  metricCount: number;
};

const MAX_BODY_BYTES = 2 * 1024 * 1024;

function extractAttributes(list: OtlpKeyValue[] | undefined): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (!Array.isArray(list)) return out;
  for (const item of list) {
    const key = typeof item?.key === "string" ? item.key.trim() : "";
    if (!key || !item.value) continue;
    if (typeof item.value.stringValue === "string") out[key] = item.value.stringValue;
    else if (typeof item.value.intValue === "number") out[key] = item.value.intValue;
    else if (typeof item.value.intValue === "string") {
      const n = Number(item.value.intValue);
      out[key] = Number.isFinite(n) ? n : item.value.intValue;
    } else if (typeof item.value.doubleValue === "number") out[key] = item.value.doubleValue;
    else if (typeof item.value.boolValue === "boolean") out[key] = item.value.boolValue;
  }
  return out;
}

function nanoToMs(value: string | number | undefined, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 1e15 ? Math.floor(value / 1e6) : value;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const trimmed = value.trim();
    if (trimmed.length > 13) {
      const ms = Number(trimmed.slice(0, trimmed.length - 6));
      if (Number.isFinite(ms)) return ms;
    }
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function strAttr(attrs: Record<string, string | number | boolean>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const val = attrs[key];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return undefined;
}

function numAttr(attrs: Record<string, string | number | boolean>, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const val = attrs[key];
    if (typeof val === "number" && Number.isFinite(val)) return val;
    if (typeof val === "string") {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
}

function resolveAgentId(attrs: Record<string, string | number | boolean>): string {
  const raw = (
    strAttr(attrs, "codepal.agent", "service.name", "gen_ai.system", "gen_ai.provider.name") ?? "otel"
  ).toLowerCase();
  if (raw.includes("claude")) return "claude";
  if (raw.includes("codex")) return "codex";
  if (raw.includes("cursor")) return "cursor";
  if (raw.includes("gemini")) return "gemini";
  if (raw.includes("opencode")) return "opencode";
  if (raw.includes("codebuddy")) return "codebuddy";
  return raw.replace(/[^a-z0-9_-]/g, "") || "otel";
}

export function parseOtlpTracesPayload(payload: unknown, nowMs = Date.now()): OtlpParsedSignal {
  const result: OtlpParsedSignal = {
    events: [],
    usageSnapshots: [],
    tokenWrites: [],
    spanCount: 0,
    logCount: 0,
    metricCount: 0,
  };
  if (!payload || typeof payload !== "object") return result;
  const resourceSpans = (payload as { resourceSpans?: unknown[] }).resourceSpans;
  if (!Array.isArray(resourceSpans)) return result;

  for (const rs of resourceSpans) {
    if (!rs || typeof rs !== "object") continue;
    const resourceObj = rs as {
      resource?: { attributes?: OtlpKeyValue[] };
      scopeSpans?: Array<{ spans?: OtlpSpan[] }>;
    };
    const resourceAttrs = extractAttributes(resourceObj.resource?.attributes);
    for (const ss of resourceObj.scopeSpans ?? []) {
      for (const span of ss.spans ?? []) {
        result.spanCount += 1;
        const attrs = { ...resourceAttrs, ...extractAttributes(span.attributes) };
        const agent = resolveAgentId(attrs);
        const sessionId =
          strAttr(attrs, "session.id", "gen_ai.conversation.id", "conversation.id") ??
          (span.traceId ? `otel-${span.traceId.slice(0, 16)}` : `otel-${nowMs}`);
        const model = strAttr(attrs, "gen_ai.response.model", "gen_ai.request.model", "model");
        const projectPath = strAttr(attrs, "codepal.project_path", "cwd", "project.path");
        const projectName = projectPath ? path.basename(projectPath) : undefined;
        const startMs = nanoToMs(span.startTimeUnixNano, nowMs);
        const endMs = nanoToMs(span.endTimeUnixNano, startMs);
        const durationMs = endMs >= startMs ? endMs - startMs : undefined;
        const isError =
          span.status?.code === 2 ||
          span.status?.code === "STATUS_CODE_ERROR" ||
          Boolean(strAttr(attrs, "error.type"));
        const toolName = strAttr(attrs, "gen_ai.tool.name", "tool.name");

        const activityItems: ActivityItem[] = [];
        if (toolName) {
          activityItems.push({
            id: `otel:span:${span.spanId ?? `${startMs}-${result.spanCount}`}`,
            kind: "tool",
            source: "tool",
            toolName,
            toolPhase: "result",
            title: toolName,
            body: span.status?.message ?? "",
            timestamp: endMs,
            tone: isError ? "error" : "completed",
            meta: durationMs !== undefined ? { durationMs } : undefined,
          });
        } else if (span.name) {
          activityItems.push({
            id: `otel:span:${span.spanId ?? `${startMs}-${result.spanCount}`}`,
            kind: "note",
            source: "system",
            title: span.name,
            body: span.status?.message ?? "",
            timestamp: endMs,
            tone: isError ? "error" : "completed",
          });
        }

        result.events.push({
          type: "otlp_span",
          sessionId,
          tool: agent,
          status: isError ? "error" : "completed",
          task: span.name ?? toolName ?? "OTLP span",
          timestamp: endMs,
          meta: {
            ...(model ? { model } : {}),
            ...(projectPath ? { cwd: projectPath, projectPath, projectName } : {}),
            otlp: true,
          },
          ...(activityItems.length > 0 ? { activityItems } : {}),
        });

        const inputTokens = numAttr(attrs, "gen_ai.usage.input_tokens", "input_tokens");
        const outputTokens = numAttr(attrs, "gen_ai.usage.output_tokens", "output_tokens");
        const cacheReadTokens = numAttr(
          attrs,
          "gen_ai.usage.cache_read.input_tokens",
          "cache_read_tokens",
        );
        const cacheCreationTokens = numAttr(
          attrs,
          "gen_ai.usage.cache_creation.input_tokens",
          "cache_creation_tokens",
        );
        const costUsd = numAttr(attrs, "gen_ai.usage.cost", "cost_usd");

        if (
          (inputTokens ?? 0) > 0 ||
          (outputTokens ?? 0) > 0 ||
          (cacheReadTokens ?? 0) > 0 ||
          (cacheCreationTokens ?? 0) > 0
        ) {
          result.usageSnapshots.push({
            agent,
            sessionId,
            source: "session-derived",
            updatedAt: endMs,
            ...(model ? { title: model, meta: { model } } : {}),
            tokens: {
              input: inputTokens,
              output: outputTokens,
              cachedInput: cacheReadTokens,
              total: (inputTokens ?? 0) + (outputTokens ?? 0) + (cacheReadTokens ?? 0),
            },
            ...(costUsd !== undefined ? { cost: { reported: costUsd, currency: "USD" } } : {}),
          });
          result.tokenWrites.push({
            sessionId,
            agent,
            model,
            timestamp: endMs,
            inputTokens: inputTokens ?? 0,
            outputTokens: outputTokens ?? 0,
            cacheReadTokens: cacheReadTokens ?? 0,
            cacheCreationTokens: cacheCreationTokens ?? 0,
            sourceKind: "otlp-span",
            sourceKey: `otlp:span:${span.traceId ?? sessionId}:${span.spanId ?? endMs}`,
            ...(projectPath ? { projectPath, projectName } : {}),
          });
        }
      }
    }
  }
  return result;
}

export function parseOtlpLogsPayload(payload: unknown, nowMs = Date.now()): OtlpParsedSignal {
  const result: OtlpParsedSignal = {
    events: [],
    usageSnapshots: [],
    tokenWrites: [],
    spanCount: 0,
    logCount: 0,
    metricCount: 0,
  };
  if (!payload || typeof payload !== "object") return result;
  const resourceLogs = (payload as { resourceLogs?: unknown[] }).resourceLogs;
  if (!Array.isArray(resourceLogs)) return result;

  for (const rl of resourceLogs) {
    if (!rl || typeof rl !== "object") continue;
    const resourceObj = rl as {
      resource?: { attributes?: OtlpKeyValue[] };
      scopeLogs?: Array<{ logRecords?: OtlpLogRecord[] }>;
    };
    const resourceAttrs = extractAttributes(resourceObj.resource?.attributes);
    for (const sl of resourceObj.scopeLogs ?? []) {
      for (const rec of sl.logRecords ?? []) {
        result.logCount += 1;
        const attrs = { ...resourceAttrs, ...extractAttributes(rec.attributes) };
        const agent = resolveAgentId(attrs);
        const sessionId =
          strAttr(attrs, "session.id", "gen_ai.conversation.id") ?? `otel-log-${agent}`;
        const model = strAttr(attrs, "model", "gen_ai.request.model", "gen_ai.response.model");
        const ts = nanoToMs(rec.timeUnixNano, nowMs);
        const inputTokens = numAttr(attrs, "input_tokens", "gen_ai.usage.input_tokens");
        const outputTokens = numAttr(attrs, "output_tokens", "gen_ai.usage.output_tokens");
        const cacheReadTokens = numAttr(
          attrs,
          "cache_read_tokens",
          "gen_ai.usage.cache_read.input_tokens",
        );
        const cacheCreationTokens = numAttr(
          attrs,
          "cache_creation_tokens",
          "gen_ai.usage.cache_creation.input_tokens",
        );
        const bodyText = rec.body?.stringValue?.trim();
        const isError = (rec.severityText ?? "").toUpperCase().includes("ERR");

        if (bodyText || strAttr(attrs, "event.name")) {
          result.events.push({
            type: "otlp_log",
            sessionId,
            tool: agent,
            status: isError ? "error" : "completed",
            task: strAttr(attrs, "event.name") ?? bodyText?.slice(0, 120) ?? "OTLP log",
            timestamp: ts,
            meta: { ...(model ? { model } : {}), otlp: true },
          });
        }

        if (
          (inputTokens ?? 0) > 0 ||
          (outputTokens ?? 0) > 0 ||
          (cacheReadTokens ?? 0) > 0 ||
          (cacheCreationTokens ?? 0) > 0
        ) {
          result.tokenWrites.push({
            sessionId,
            agent,
            model,
            timestamp: ts,
            inputTokens: inputTokens ?? 0,
            outputTokens: outputTokens ?? 0,
            cacheReadTokens: cacheReadTokens ?? 0,
            cacheCreationTokens: cacheCreationTokens ?? 0,
            sourceKind: "otlp-log",
            sourceKey: `otlp:log:${sessionId}:${ts}:${result.logCount}`,
          });
        }
      }
    }
  }
  return result;
}

export function parseOtlpMetricsPayload(payload: unknown): number {
  if (!payload || typeof payload !== "object") return 0;
  const resourceMetrics = (payload as { resourceMetrics?: unknown[] }).resourceMetrics;
  if (!Array.isArray(resourceMetrics)) return 0;
  let count = 0;
  for (const rm of resourceMetrics) {
    if (!rm || typeof rm !== "object") continue;
    const scopeMetrics = (rm as { scopeMetrics?: Array<{ metrics?: unknown[] }> }).scopeMetrics;
    for (const sm of scopeMetrics ?? []) {
      count += Array.isArray(sm.metrics) ? sm.metrics.length : 0;
    }
  }
  return count;
}

export function createOtlpReceiver(options: {
  onSignal: (signal: OtlpParsedSignal) => void;
}) {
  let server: http.Server | null = null;
  let status: OtlpReceiverStatus = {
    enabled: false,
    listening: false,
    endpoint: "http://127.0.0.1:43180",
    port: 43180,
    acceptedSpans: 0,
    acceptedLogs: 0,
    acceptedMetrics: 0,
  };

  function readRequestBody(req: http.IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let total = 0;
      req.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total > MAX_BODY_BYTES) {
          reject(new Error("PAYLOAD_TOO_LARGE"));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      req.on("error", reject);
    });
  }

  function handleRequest(req: http.IncomingMessage, res: http.ServerResponse) {
    const urlPath = (req.url ?? "/").split("?")[0];
    if (req.method === "GET" && urlPath === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, ...status }));
      return;
    }

    if (req.method !== "POST") {
      res.writeHead(405, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "method_not_allowed" }));
      return;
    }

    if (urlPath !== "/v1/traces" && urlPath !== "/v1/logs" && urlPath !== "/v1/metrics") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not_found" }));
      return;
    }

    void readRequestBody(req)
      .then((raw) => {
        let parsed: unknown;
        try {
          parsed = raw.trim() ? JSON.parse(raw) : {};
        } catch {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "invalid_json" }));
          return;
        }

        if (urlPath === "/v1/traces") {
          const signal = parseOtlpTracesPayload(parsed);
          status.acceptedSpans += signal.spanCount;
          if (signal.spanCount > 0) status.lastEventAt = Date.now();
          options.onSignal(signal);
        } else if (urlPath === "/v1/logs") {
          const signal = parseOtlpLogsPayload(parsed);
          status.acceptedLogs += signal.logCount;
          if (signal.logCount > 0) status.lastEventAt = Date.now();
          options.onSignal(signal);
        } else if (urlPath === "/v1/metrics") {
          const metricCount = parseOtlpMetricsPayload(parsed);
          status.acceptedMetrics += metricCount;
          if (metricCount > 0) status.lastEventAt = Date.now();
        }

        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ partialSuccess: {} }));
      })
      .catch((error: unknown) => {
        const message = (error as Error).message;
        if (message === "PAYLOAD_TOO_LARGE") {
          res.writeHead(413, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "payload_too_large" }));
          return;
        }
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "internal_error" }));
      });
  }

  async function stop(): Promise<void> {
    if (!server) {
      status = { ...status, listening: false };
      return;
    }
    const current = server;
    server = null;
    await new Promise<void>((resolve) => {
      current.close(() => resolve());
    });
    status = { ...status, listening: false };
  }

  async function applyConfig(config: { enabled: boolean; port: number }): Promise<OtlpReceiverStatus> {
    const port = config.port;
    const endpoint = `http://127.0.0.1:${port}`;
    if (!config.enabled) {
      await stop();
      status = {
        ...status,
        enabled: false,
        listening: false,
        port,
        endpoint,
        error: undefined,
      };
      return getStatus();
    }

    if (server && status.listening && status.port === port) {
      status = { ...status, enabled: true, endpoint, error: undefined };
      return getStatus();
    }

    await stop();
    const nextServer = http.createServer(handleRequest);
    try {
      await new Promise<void>((resolve, reject) => {
        nextServer.once("error", reject);
        nextServer.listen(port, "127.0.0.1", () => {
          nextServer.off("error", reject);
          resolve();
        });
      });
      server = nextServer;
      status = {
        ...status,
        enabled: true,
        listening: true,
        port,
        endpoint,
        error: undefined,
      };
    } catch (error) {
      try {
        nextServer.close();
      } catch {
        // ignore
      }
      status = {
        ...status,
        enabled: true,
        listening: false,
        port,
        endpoint,
        error: (error as Error).message,
      };
    }
    return getStatus();
  }

  function getStatus(): OtlpReceiverStatus {
    return { ...status };
  }

  return {
    applyConfig,
    stop,
    getStatus,
  };
}
