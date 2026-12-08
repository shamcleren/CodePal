import { useCallback, useEffect, useState } from "react";
import type {
  CapabilityLevel,
  EnvironmentAuditReport,
} from "../../shared/environmentAuditTypes";
import { useI18n } from "../i18n";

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

  const installedCount = report?.agents.filter((a) => a.installed).length ?? 0;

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

          <div className="env-audit__agents">
            {report.agents.map((agent) => (
              <div
                key={agent.agentId}
                className={`env-audit__agent-card ${agent.installed ? "env-audit__agent-card--installed" : ""}`}
              >
                <div className="env-audit__agent-top">
                  <span className="env-audit__agent-name">{agent.label}</span>
                  <span className="env-audit__agent-state">
                    {agent.installed ? (zh ? "已检测" : "Detected") : zh ? "未发现" : "Not found"}
                  </span>
                </div>
                <div className="env-audit__agent-meta">
                  <span className={agent.highMcpOverhead ? "env-audit__warn" : ""}>
                    MCP: {agent.mcpServerCount}
                  </span>
                  {agent.hooksConfigured !== null ? (
                    <span>
                      {agent.hooksConfigured
                        ? zh ? "Hook 已接入" : "Hooks ready"
                        : zh ? "Hook 未接入" : "Hooks pending"}
                    </span>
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
