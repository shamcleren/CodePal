import { describe, expect, it } from "vitest";
import {
  parseOtlpLogsPayload,
  parseOtlpMetricsPayload,
  parseOtlpTracesPayload,
} from "./otlpReceiver";

describe("otlpReceiver parsers", () => {
  it("parses GenAI trace spans with tool duration and token usage", () => {
    const signal = parseOtlpTracesPayload({
      resourceSpans: [
        {
          resource: {
            attributes: [{ key: "service.name", value: { stringValue: "claude-code" } }],
          },
          scopeSpans: [
            {
              spans: [
                {
                  traceId: "abcd1234abcd1234",
                  spanId: "sp01",
                  name: "tool.execute",
                  startTimeUnixNano: "1700000000000000000",
                  endTimeUnixNano: "1700000001500000000",
                  attributes: [
                    { key: "session.id", value: { stringValue: "ses-otel-1" } },
                    { key: "gen_ai.request.model", value: { stringValue: "claude-sonnet-4-6" } },
                    { key: "gen_ai.tool.name", value: { stringValue: "mcp__github__list_prs" } },
                    { key: "gen_ai.usage.input_tokens", value: { intValue: "1000" } },
                    { key: "gen_ai.usage.output_tokens", value: { intValue: 250 } },
                    { key: "gen_ai.usage.cache_read.input_tokens", value: { intValue: 600 } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });

    expect(signal.spanCount).toBe(1);
    expect(signal.events).toHaveLength(1);
    expect(signal.events[0].tool).toBe("claude");
    expect(signal.events[0].sessionId).toBe("ses-otel-1");
    expect(signal.events[0].activityItems?.[0].toolName).toBe("mcp__github__list_prs");
    expect(signal.events[0].activityItems?.[0].meta?.durationMs).toBe(1500);
    expect(signal.tokenWrites).toHaveLength(1);
    expect(signal.tokenWrites[0].inputTokens).toBe(1000);
    expect(signal.tokenWrites[0].cacheReadTokens).toBe(600);
    expect(signal.usageSnapshots[0].tokens?.total).toBe(1850);
  });

  it("parses OTLP logs and metrics counts", () => {
    const logSignal = parseOtlpLogsPayload({
      resourceLogs: [
        {
          resource: { attributes: [{ key: "service.name", value: { stringValue: "gemini-cli" } }] },
          scopeLogs: [
            {
              logRecords: [
                {
                  timeUnixNano: "1700000005000000000",
                  body: { stringValue: "api_request" },
                  attributes: [
                    { key: "session.id", value: { stringValue: "g-1" } },
                    { key: "model", value: { stringValue: "gemini-2.5-pro" } },
                    { key: "input_tokens", value: { intValue: 400 } },
                    { key: "output_tokens", value: { intValue: 80 } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(logSignal.logCount).toBe(1);
    expect(logSignal.events[0].tool).toBe("gemini");
    expect(logSignal.tokenWrites[0].outputTokens).toBe(80);

    expect(
      parseOtlpMetricsPayload({
        resourceMetrics: [{ scopeMetrics: [{ metrics: [{ name: "tokens" }, { name: "cost" }] }] }],
      }),
    ).toBe(2);
  });
});
