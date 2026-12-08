import { useCallback, useEffect, useState } from "react";
import type { OtlpReceiverSettings, OtlpReceiverStatus } from "../../shared/appSettings";
import { useI18n } from "../i18n";

export function OtlpReceiverPanel({
  settings,
  onUpdate,
}: {
  settings: OtlpReceiverSettings;
  onUpdate: (patch: Partial<OtlpReceiverSettings>) => void;
}) {
  const { locale } = useI18n();
  const zh = locale.startsWith("zh");
  const [status, setStatus] = useState<OtlpReceiverStatus | null>(null);
  const [copied, setCopied] = useState(false);

  const refreshStatus = useCallback(async () => {
    const api = typeof window !== "undefined" ? window.codepal?.getOtlpStatus : undefined;
    if (!api) return;
    try {
      setStatus(await api());
    } catch {
      setStatus(null);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus, settings.enabled, settings.port]);

  const endpoint = status?.endpoint ?? `http://127.0.0.1:${settings.port}`;
  const snippet = [
    `export OTEL_EXPORTER_OTLP_PROTOCOL=http/json`,
    `export OTEL_EXPORTER_OTLP_ENDPOINT=${endpoint}`,
    `export CLAUDE_CODE_ENABLE_TELEMETRY=1`,
  ].join("\n");

  const handleCopySnippet = async () => {
    await window.codepal.writeClipboardText(snippet);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const acceptedTotal =
    (status?.acceptedSpans ?? 0) +
    (status?.acceptedLogs ?? 0) +
    (status?.acceptedMetrics ?? 0);

  return (
    <div
      className="display-panel__subsection-block"
      aria-label={zh ? "本地 OTLP/HTTP 遥测接收器" : "Local OTLP/HTTP Telemetry Receiver"}
    >
      <div className="display-panel__header">
        <div className="display-panel__title">
          {zh ? "本地 OTLP 遥测接收器（可选）" : "Local OTLP Receiver (Opt-in)"}
        </div>
        <div className="display-panel__subtitle">
          {zh
            ? "仅绑定 127.0.0.1，用于接收 Claude Code / OpenTelemetry GenAI 的只读遥测，不代理模型请求。"
            : "Loopback-only (127.0.0.1) OTLP/HTTP JSON ingest for Claude Code & GenAI telemetry. Never proxies model traffic."}
        </div>
      </div>

      <label className="display-panel__toggle">
        <input
          type="checkbox"
          checked={settings.enabled}
          onChange={(event) => onUpdate({ enabled: event.target.checked })}
        />
        <span>
          {settings.enabled
            ? status?.listening
              ? zh
                ? `已监听 ${endpoint}（已接收 ${acceptedTotal} 条）`
                : `Listening on ${endpoint} (${acceptedTotal} accepted)`
              : status?.error
                ? zh
                  ? `启动失败：${status.error}`
                  : `Bind error: ${status.error}`
                : zh
                  ? `正在监听 ${endpoint}`
                  : `Starting on ${endpoint}`
            : zh
              ? `启用本地 OTLP/HTTP 接收（端口 ${settings.port}）`
              : `Enable local OTLP/HTTP ingest (port ${settings.port})`}
        </span>
      </label>

      <div className="display-panel__actions">
        <button
          type="button"
          className="integration-panel__refresh integration-panel__refresh--secondary"
          onClick={() => void handleCopySnippet()}
        >
          {copied
            ? zh
              ? "已复制环境变量"
              : "Copied env snippet"
            : zh
              ? "复制 OTel 环境变量"
              : "Copy OTel env snippet"}
        </button>
        {settings.enabled ? (
          <button
            type="button"
            className="integration-panel__refresh integration-panel__refresh--secondary"
            onClick={() => void refreshStatus()}
          >
            {zh ? "刷新状态" : "Refresh status"}
          </button>
        ) : null}
      </div>
    </div>
  );
}
