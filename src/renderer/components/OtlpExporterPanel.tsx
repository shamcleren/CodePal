import { useCallback, useEffect, useState } from "react";
import {
  resolveOtlpTracesEndpoint,
  type OtlpExporterSettings,
  type OtlpExporterStatus,
} from "../../shared/appSettings";
import { useI18n } from "../i18n";

export function OtlpExporterPanel({
  settings,
  onUpdate,
}: {
  settings: OtlpExporterSettings;
  onUpdate: (patch: Partial<OtlpExporterSettings>) => void;
}) {
  const { locale } = useI18n();
  const zh = locale.startsWith("zh");
  const [endpoint, setEndpoint] = useState(settings.endpoint);
  const [publicKey, setPublicKey] = useState(settings.publicKey);
  const [secretKey, setSecretKey] = useState(settings.secretKey);
  const [status, setStatus] = useState<OtlpExporterStatus | null>(null);
  const [busy, setBusy] = useState<"test" | "sync" | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    setEndpoint(settings.endpoint);
    setPublicKey(settings.publicKey);
    setSecretKey(settings.secretKey);
  }, [settings.endpoint, settings.publicKey, settings.secretKey]);

  const refreshStatus = useCallback(async () => {
    const api = typeof window !== "undefined" ? window.codepal?.getOtlpExporterStatus : undefined;
    if (!api) return;
    try {
      setStatus(await api());
    } catch {
      setStatus(null);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus, settings.enabled, settings.endpoint]);

  const draftPatch = (): Partial<OtlpExporterSettings> => ({
    endpoint: endpoint.trim(),
    publicKey: publicKey.trim(),
    secretKey: secretKey.trim(),
  });

  const hasUnsavedDraft =
    endpoint.trim() !== settings.endpoint ||
    publicKey.trim() !== settings.publicKey ||
    secretKey.trim() !== settings.secretKey;

  const commitDraft = () => {
    if (hasUnsavedDraft) {
      onUpdate(draftPatch());
    }
  };

  const handleTest = async () => {
    const api = window.codepal?.testOtlpExporter;
    if (!api) return;
    commitDraft();
    setBusy("test");
    setFeedback(null);
    try {
      const res = await api({
        ...settings,
        ...draftPatch(),
      });
      if (res.ok) {
        setFeedback({
          kind: "ok",
          text: zh
            ? `连接成功（HTTP ${res.statusCode ?? 200}）· ${res.resolvedEndpoint}`
            : `Connected (HTTP ${res.statusCode ?? 200}) · ${res.resolvedEndpoint}`,
        });
      } else {
        setFeedback({
          kind: "error",
          text: res.error ?? (zh ? "连接失败" : "Connection failed"),
        });
      }
    } catch (error) {
      setFeedback({
        kind: "error",
        text: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusy(null);
      void refreshStatus();
    }
  };

  const handleSync = async () => {
    const api = window.codepal?.syncOtlpExporter;
    if (!api) return;
    commitDraft();
    setBusy("sync");
    setFeedback(null);
    try {
      const res = await api({
        limit: 20,
        settings: {
          ...settings,
          ...draftPatch(),
        },
      });
      if (res.ok) {
        setFeedback({
          kind: "ok",
          text: zh
            ? `已扫描 ${res.sessionsScanned} 个会话，上报 ${res.exportedTraces} 条 Trace（${res.exportedSpans} 个 Span）`
            : `Scanned ${res.sessionsScanned} sessions, exported ${res.exportedTraces} traces (${res.exportedSpans} spans)`,
        });
      } else {
        setFeedback({
          kind: "error",
          text: res.error ?? (zh ? "同步失败" : "Sync failed"),
        });
      }
    } catch (error) {
      setFeedback({
        kind: "error",
        text: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusy(null);
      void refreshStatus();
    }
  };

  const resolvedPreview = resolveOtlpTracesEndpoint(endpoint);

  return (
    <div
      className="display-panel__subsection-block"
      aria-label={zh ? "Langfuse / OTLP 后台导出（可选）" : "Langfuse / OTLP Background Export (Opt-in)"}
    >
      <div className="display-panel__header">
        <div className="display-panel__title">
          {zh ? "Langfuse / OTLP 后台导出（可选）" : "Langfuse / OTLP Export (Opt-in)"}
        </div>
        <div className="display-panel__subtitle">
          {zh
            ? "开启后异步将各 Agent 的完整会话回合、工具调用、子 Agent 与 Token/费用推送到指定的 Langfuse 或 OTLP 后台，不代理模型请求、失败静默降级。"
            : "Asynchronously exports sessions, tool spans, subagents, and token usage to your Langfuse or OTLP collector without proxying model traffic."}
        </div>
      </div>

      <label className="display-panel__toggle">
        <input
          type="checkbox"
          checked={settings.enabled}
          onChange={(event) => {
            onUpdate({
              ...draftPatch(),
              enabled: event.target.checked,
            });
          }}
        />
        <span>
          {settings.enabled
            ? status?.configured
              ? zh
                ? `后台导出已开启（已上报 ${status.exportedTraces} Trace / ${status.exportedSpans} Span）`
                : `Background export active (${status.exportedTraces} traces / ${status.exportedSpans} spans)`
              : zh
                ? "后台导出已开启（请填写下方地址）"
                : "Background export enabled (enter endpoint below)"
            : zh
              ? "开启后台 OTLP / Langfuse 自动上报"
              : "Enable background OTLP / Langfuse export"}
        </span>
      </label>

      <div className="otlp-exporter-form">
        <label className="otlp-exporter-form__field">
          <span className="otlp-exporter-form__label">
            {zh ? "Langfuse / OTLP 地址" : "Langfuse / OTLP Endpoint"}
          </span>
          <input
            type="url"
            className="otlp-exporter-form__input"
            value={endpoint}
            placeholder="http://127.0.0.1:3000"
            onChange={(event) => setEndpoint(event.target.value)}
            onBlur={commitDraft}
          />
          {resolvedPreview ? (
            <span className="otlp-exporter-form__hint">{resolvedPreview}</span>
          ) : null}
        </label>

        <div className="otlp-exporter-form__row">
          <label className="otlp-exporter-form__field">
            <span className="otlp-exporter-form__label">Public Key</span>
            <input
              type="text"
              className="otlp-exporter-form__input"
              value={publicKey}
              placeholder="pk-lf-..."
              onChange={(event) => setPublicKey(event.target.value)}
              onBlur={commitDraft}
            />
          </label>

          <label className="otlp-exporter-form__field">
            <span className="otlp-exporter-form__label">Secret Key</span>
            <input
              type="password"
              className="otlp-exporter-form__input"
              value={secretKey}
              placeholder="sk-lf-..."
              onChange={(event) => setSecretKey(event.target.value)}
              onBlur={commitDraft}
            />
          </label>
        </div>

        <label className="display-panel__toggle">
          <input
            type="checkbox"
            checked={settings.redactSecrets}
            onChange={(event) =>
              onUpdate({
                ...draftPatch(),
                redactSecrets: event.target.checked,
              })
            }
          />
          <span>
            {zh
              ? "上报前自动脱敏 API Key / Token（默认关闭，保留完整内容）"
              : "Redact API keys & tokens before export (off by default)"}
          </span>
        </label>
      </div>

      {feedback ? (
        <div
          className={`otlp-exporter-form__feedback otlp-exporter-form__feedback--${feedback.kind}`}
          role="status"
        >
          {feedback.text}
        </div>
      ) : status?.lastError ? (
        <div className="otlp-exporter-form__feedback otlp-exporter-form__feedback--error" role="status">
          {status.lastError}
        </div>
      ) : null}

      <div className="display-panel__actions">
        <button
          type="button"
          className="integration-panel__refresh integration-panel__refresh--secondary"
          disabled={busy !== null || !resolvedPreview}
          onClick={() => void handleTest()}
        >
          {busy === "test"
            ? zh
              ? "测试中…"
              : "Testing…"
            : zh
              ? "测试连接"
              : "Test connection"}
        </button>
        <button
          type="button"
          className="integration-panel__refresh integration-panel__refresh--secondary"
          disabled={busy !== null || !resolvedPreview}
          onClick={() => void handleSync()}
        >
          {busy === "sync"
            ? zh
              ? "同步中…"
              : "Syncing…"
            : zh
              ? "同步近期会话"
              : "Sync recent sessions"}
        </button>
      </div>
    </div>
  );
}
