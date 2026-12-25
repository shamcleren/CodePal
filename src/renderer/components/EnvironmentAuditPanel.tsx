import { useCallback, useEffect, useState } from "react";
import type {
  CapabilityLevel,
  DataSourceCoverageEntry,
  EnvironmentAuditReport,
} from "../../shared/environmentAuditTypes";
import { useI18n } from "../i18n";

function syncModeLabel(mode: DataSourceCoverageEntry["syncMode"], zh: boolean): string {
  switch (mode) {
    case "hybrid":
      return zh ? "Hook + 监听" : "Hook + Watcher";
    case "watcher":
      return zh ? "文件监听" : "File Watcher";
    case "hook":
      return "Hook";
    case "backfill":
      return zh ? "增量补齐" : "Backfill";
    case "otlp":
      return "OTLP";
  }
}

function hookStatusLabel(status: DataSourceCoverageEntry["hookStatus"], zh: boolean): string {
  switch (status) {
    case "active":
      return zh ? "Hook 就绪" : "Hook active";
    case "overridden":
      return zh ? "宿主接管 · 已自动监听" : "Host override · Auto-watched";
    case "missing":
      return zh ? "无 Hook · 仅文件同步" : "No hook · File sync";
    case "not_applicable":
      return zh ? "无需 Hook" : "No hook needed";
  }
}

function formatSyncTime(ts: number | null | undefined, locale: string): string {
  if (!ts) return "—";
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(ts);
}

function capabilitySymbol(level: CapabilityLevel): string {
  if (level === "full") return "●";
  if (level === "partial") return "◐";
  return "—";
}

function capabilityTitle(level: CapabilityLevel, zh: boolean): string {
  if (level === "full") return zh ? "完整支持" : "Full support";
  if (level === "partial") return zh ? "部分支持" : "Partial support";
  return zh ? "暂不支持" : "Not supported";
}

export function EnvironmentAuditPanel() {
  const { locale } = useI18n();
  const zh = locale.startsWith("zh");
  const [report, setReport] = useState<EnvironmentAuditReport | null>(null);
  const [loading, setLoading] = useState(false);

  const loadAudit = useCallback(async () => {
    const api = typeof window !== "undefined" ? window.codepal?.getEnvironmentAudit : undefined;
    if (!api) return;
    setLoading(true);
    try {
      const next = await api();
      setReport(next);
    } catch {
      setReport(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  if (!report && !loading) return null;

  const installedAgents = report?.agents.filter((a) => a.installed) ?? [];
  const installedCount = installedAgents.length;
  const activeDataSources = (report?.dataSources ?? []).filter((src) => src.exists || (src.syncedTokenRows ?? 0) > 0);
  const orcaSources = activeDataSources.filter((src) => src.host === "orca");

  return (
    <div className="display-panel__subsection-block env-audit" aria-label={zh ? "本地 Agent 环境与 MCP 只读审计" : "Read-only Agent Environment & MCP Audit"}>
      <div className="env-audit__header">
        <div>
          <div className="display-panel__title">
            {zh ? "Agent 环境与 MCP 只读审计" : "Agent Environment & MCP Audit"}
          </div>
          <div className="display-panel__subtitle">
            {zh
              ? "纯只读扫描本机配置文件，绝不读取或展示任何密钥、Token 或环境变量值。"
              : "Strictly read-only scan of local agent configs. Secret env values, headers, and tokens are never read or displayed."}
          </div>
        </div>
        <button
          type="button"
          className="integration-panel__refresh integration-panel__refresh--secondary"
          disabled={loading}
          onClick={() => void loadAudit()}
        >
          {loading ? (zh ? "扫描中…" : "Scanning…") : zh ? "重新扫描" : "Rescan"}
        </button>
      </div>

      {report ? (
        <>
          <div className="env-audit__summary">
            <span>
              {zh
                ? `已检测 ${installedCount} / ${report.agents.length} 个工具`
                : `${installedCount} / ${report.agents.length} agents detected`}
            </span>
            {activeDataSources.length > 0 ? (
              <>
                <span>·</span>
                <span>
                  {zh
                    ? `${activeDataSources.length} 个活跃数据源`
                    : `${activeDataSources.length} active data source(s)`}
                  {orcaSources.length > 0
                    ? zh
                      ? `（含 ${orcaSources.reduce((sum, s) => sum + s.directoryCount, 0)} 个 Orca 隔离目录）`
                      : ` (incl. ${orcaSources.reduce((sum, s) => sum + s.directoryCount, 0)} Orca isolated dir(s))`
                    : ""}
                </span>
              </>
            ) : null}
            <span>·</span>
            <span>
              {zh
                ? `共 ${report.totalMcpServers} 个去重 MCP Server`
                : `${report.totalMcpServers} unique MCP servers`}
            </span>
            {report.duplicateMcpServers > 0 ? (
              <>
                <span>·</span>
                <span>
                  {zh
                    ? `${report.duplicateMcpServers} 个跨工具复用`
                    : `${report.duplicateMcpServers} shared across agents`}
                </span>
              </>
            ) : null}
            {report.highOverheadAgents.length > 0 ? (
              <span className="env-audit__warn">
                {zh
                  ? `⚠ 高上下文开销风险（≥8 MCP）：${report.highOverheadAgents.join(", ")}`
                  : `⚠ High context overhead (≥8 MCPs): ${report.highOverheadAgents.join(", ")}`}
              </span>
            ) : null}
          </div>

          {installedAgents.length > 0 ? (
            <div className="env-audit__agents">
              {installedAgents.map((agent) => (
                <div
                  key={agent.agentId}
                  className="env-audit__agent-card env-audit__agent-card--installed"
                >
                  <div className="env-audit__agent-top">
                    <span className="env-audit__agent-name">{agent.label}</span>
                    <span className="env-audit__agent-state">
                      {zh ? "自动监听中" : "Auto-watched"}
                    </span>
                  </div>
                  <div className="env-audit__agent-meta">
                    <span className={agent.highMcpOverhead ? "env-audit__warn" : ""}>
                      MCP: {agent.mcpServerCount}
                    </span>
                    {agent.hooksConfigured === true ? (
                      <span>{zh ? "Hook 增强已开" : "Hook active"}</span>
                    ) : null}
                    {agent.instructionFiles.length > 0 ? (
                      <span title={agent.instructionFiles.join(", ")}>
                        {zh ? "规则文件" : "Rules"}: {agent.instructionFiles.length}
                      </span>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {activeDataSources.length > 0 ? (
            <div className="env-audit__table-wrap">
              <div className="env-audit__section-label">
                {zh ? "数据源与覆盖自证（实时监听 / 历史回填）" : "Data Sources & Coverage Verification"}
              </div>
              <table className="env-audit__table">
                <thead>
                  <tr>
                    <th>{zh ? "数据源" : "Source"}</th>
                    <th>{zh ? "宿主" : "Host"}</th>
                    <th>{zh ? "扫描路径" : "Scanned Path"}</th>
                    <th className="env-audit__center">{zh ? "目录/文件" : "Dirs / Files"}</th>
                    <th>{zh ? "同步方式" : "Sync"}</th>
                    <th className="env-audit__center">{zh ? "已入库" : "Synced"}</th>
                    <th>{zh ? "最近同步" : "Last Sync"}</th>
                  </tr>
                </thead>
                <tbody>
                  {activeDataSources.map((src) => (
                    <tr key={src.id}>
                      <td>
                        <strong>{src.label}</strong>
                        {src.note ? (
                          <div className="env-audit__source-note">
                            {zh && src.hookStatus === "overridden"
                              ? "宿主已覆写 settings.json Hook，CodePal 通过增量文件监听与历史回填自动兜底同步。"
                              : src.note}
                          </div>
                        ) : null}
                      </td>
                      <td>
                        <span className={`env-audit__host-badge env-audit__host-badge--${src.host}`}>
                          {src.hostLabel}
                        </span>
                      </td>
                      <td className="env-audit__mono" title={src.displayPath}>
                        {src.displayPath}
                      </td>
                      <td className="env-audit__center env-audit__muted">
                        {src.directoryCount > 1
                          ? `${src.directoryCount} / ${src.conversationFileCount}`
                          : src.conversationFileCount > 0
                            ? `${src.conversationFileCount}`
                            : src.exists ? "✓" : "—"}
                      </td>
                      <td>
                        <div>{syncModeLabel(src.syncMode, zh)}</div>
                        <div className="env-audit__muted">{hookStatusLabel(src.hookStatus, zh)}</div>
                      </td>
                      <td className="env-audit__center env-audit__muted">
                        {src.syncedSessionCount !== undefined || src.syncedTokenRows !== undefined
                          ? `${src.syncedSessionCount ?? "—"} / ${src.syncedTokenRows !== undefined ? src.syncedTokenRows.toLocaleString(locale) : "—"}`
                          : "—"}
                      </td>
                      <td className="env-audit__muted">{formatSyncTime(src.lastSyncedAt, locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {report.mcpServers.length > 0 ? (
            <div className="env-audit__table-wrap">
              <div className="env-audit__section-label">
                {zh ? "已发现 MCP Server（脱敏视图）" : "Discovered MCP Servers (Redacted)"}
              </div>
              <table className="env-audit__table">
                <thead>
                  <tr>
                    <th>{zh ? "名称" : "Server"}</th>
                    <th>{zh ? "协议" : "Transport"}</th>
                    <th>{zh ? "入口摘要" : "Target"}</th>
                    <th>{zh ? "已配置工具" : "Agents"}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.mcpServers.map((server) => (
                    <tr key={server.name}>
                      <td>{server.name}</td>
                      <td>{server.transport}</td>
                      <td className="env-audit__mono" title={server.targetSummary}>
                        {server.targetSummary}
                      </td>
                      <td>{server.agents.join(", ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          <div className="env-audit__table-wrap">
            <div className="env-audit__section-label">
              {zh ? "Agent 能力覆盖矩阵（● 完整 / ◐ 部分 / — 无）" : "Agent Capability Coverage Matrix (● Full / ◐ Partial / — None)"}
            </div>
            <table className="env-audit__table">
              <thead>
                <tr>
                  <th>Agent</th>
                  <th className="env-audit__center">{zh ? "实时" : "Live"}</th>
                  <th className="env-audit__center">{zh ? "记录" : "Logs"}</th>
                  <th className="env-audit__center">{zh ? "额度" : "Quota"}</th>
                  <th className="env-audit__center">{zh ? "用量" : "Usage"}</th>
                  <th className="env-audit__center">Trace</th>
                  <th className="env-audit__center">{zh ? "跳转" : "Jump"}</th>
                  <th>{zh ? "接入机制" : "Mechanism"}</th>
                </tr>
              </thead>
              <tbody>
                {report.capabilityMatrix.map((row) => (
                  <tr key={row.agentId}>
                    <td>{row.label}</td>
                    <td className="env-audit__center" title={capabilityTitle(row.liveSession, zh)}>
                      {capabilitySymbol(row.liveSession)}
                    </td>
                    <td className="env-audit__center" title={capabilityTitle(row.transcript, zh)}>
                      {capabilitySymbol(row.transcript)}
                    </td>
                    <td className="env-audit__center" title={capabilityTitle(row.quota, zh)}>
                      {capabilitySymbol(row.quota)}
                    </td>
                    <td className="env-audit__center" title={capabilityTitle(row.usage, zh)}>
                      {capabilitySymbol(row.usage)}
                    </td>
                    <td className="env-audit__center" title={capabilityTitle(row.trace, zh)}>
                      {capabilitySymbol(row.trace)}
                    </td>
                    <td className="env-audit__center" title={capabilityTitle(row.jump, zh)}>
                      {capabilitySymbol(row.jump)}
                    </td>
                    <td className="env-audit__muted">{row.mechanism}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
}
