import {
  AlertTriangle,
  Archive,
  BookOpen,
  Brain,
  Check,
  HardHat,
  Pin,
  Sparkles,
  Wrench,
  createElement,
} from "lucide";
import {
  CIVIC_KINDS,
  civicActiveCount,
  civicMeta,
  plotOfCivic,
  type CivicKind,
  type CivicState,
} from "../domain/civic";
import { toolBadge, type Project } from "../domain/model";

const esc = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export function civicGlyph(kind: CivicKind, size = 16) {
  const node =
    kind === "library"
      ? BookOpen
      : kind === "memory"
        ? Brain
        : kind === "skills"
          ? Sparkles
          : Wrench;
  return createElement(node, { width: size, height: size, "aria-hidden": "true" })
    .outerHTML;
}

const smallIcon = (node: typeof Pin, size = 13) =>
  createElement(node, { width: size, height: size, "aria-hidden": "true" })
    .outerHTML;

export function civicDrawerView(
  civic: CivicState,
  kind: CivicKind,
  projects: Project[],
  en: boolean,
  accentHex: string,
) {
  const tr = (zh: string, english: string) => (en ? english : zh);
  const meta = civicMeta(kind, en);
  const mounted = civic.mounted[kind];
  const mountPills = projects
    .slice(0, 4)
    .map((p) => {
      const on = mounted.includes(p.id);
      return `<button type="button" class="mountPill ${on ? "on" : ""}" style="--accent:${accentHex}" data-act="mount:${kind}:${esc(p.id)}">${on ? smallIcon(Check, 12) : ""}<span>${esc(p.name)}</span></button>`;
    })
    .join("");

  let body = "";
  if (kind === "library") {
    body = civic.library
      .map(
        (entry) => `<div class="assetCard ${entry.active ? "" : "dimmed"}">
        <div class="assetTop">
          <strong>${esc(en ? entry.titleEn : entry.titleZh)}</strong>
          ${entry.promotedFromBoard ? `<em class="tagNew">${tr("来自公告牌", "From board")}</em>` : ""}
        </div>
        <div class="assetMeta"><span>${esc(entry.source)} · ${esc(entry.scope)}</span>
          <button type="button" class="miniBtn" data-act="toggleLib:${esc(entry.id)}">${entry.active ? tr("已索引", "Indexed") : tr("已暂停", "Paused")}</button>
        </div></div>`,
      )
      .join("");
  } else if (kind === "memory") {
    const sorted = [...civic.memory].sort(
      (a, b) =>
        Number(a.archived) - Number(b.archived) ||
        Number(b.pinned) - Number(a.pinned),
    );
    body = sorted
      .map(
        (item) => `<div class="assetCard ${item.archived ? "dimmed" : ""} ${item.pinned ? "pinned" : ""}">
        <div class="assetTop">
          <em class="tagCat">${esc(en ? item.categoryEn : item.categoryZh)} · ${esc(item.project)}</em>
          <div class="assetBtns">
            <button type="button" class="miniBtn ${item.pinned ? "on" : ""}" data-act="pinMem:${esc(item.id)}" title="${tr("置顶长期记忆", "Pin memory")}">${smallIcon(Pin, 12)}</button>
            <button type="button" class="miniBtn" data-act="archMem:${esc(item.id)}" title="${item.archived ? tr("恢复记忆", "Restore") : tr("归档修剪", "Archive")}">${smallIcon(Archive, 12)}</button>
          </div>
        </div>
        <div class="assetText">${esc(en ? item.summaryEn : item.summaryZh)}</div>
      </div>`,
      )
      .join("");
  } else if (kind === "skills") {
    body = civic.skills
      .map(
        (skill) => `<div class="assetCard ${skill.enabled ? "" : "dimmed"}">
        <div class="assetTop">
          <strong>${esc(skill.name)}</strong>
          ${skill.promotedFromBoard ? `<em class="tagNew">${tr("来自公告牌", "From board")}</em>` : ""}
          <button type="button" class="miniBtn ${skill.enabled ? "on" : ""}" data-act="toggleSkill:${esc(skill.id)}">${skill.enabled ? tr("已装配", "Active") : tr("已关闭", "Off")}</button>
        </div>
        <div class="assetText">${esc(en ? skill.descEn : skill.descZh)}</div>
        <div class="badgeRow">${skill.tools.map((t) => `<i class="guildMini">${toolBadge(t)}</i>`).join("")}</div>
      </div>`,
      )
      .join("");
  } else {
    body = civic.mcp
      .map(
        (srv) => `<div class="assetCard ${srv.enabled ? "" : "dimmed"} ${srv.overhead === "high" ? "warnCard" : ""}">
        <div class="assetTop">
          <strong>${esc(srv.name)}</strong>
          ${srv.overhead === "high" ? `<em class="tagWarn">${smallIcon(AlertTriangle, 11)} ${tr("高开销", "High overhead")}</em>` : ""}
          <button type="button" class="miniBtn ${srv.enabled ? "on" : ""}" data-act="toggleMcp:${esc(srv.id)}">${srv.enabled ? tr("运行中", "Enabled") : tr("已禁用", "Disabled")}</button>
        </div>
        <div class="assetMeta">
          <span>${esc(srv.transport)} · P95 ${srv.p95Ms}ms · ${tr("报错", "err")} ${srv.errorRate}%</span>
        </div>
        <div class="badgeRow">${srv.agents.map((t) => `<i class="guildMini">${toolBadge(t)}</i>`).join("")}</div>
      </div>`,
      )
      .join("");
  }

  return `<div class="civicLead" style="--accent:${accentHex}">
      ${civicGlyph(kind, 20)}
      <div><strong>${esc(meta.subtitle)}</strong><small>${esc(meta.localPath)}</small></div>
    </div>
    <div class="sectionLabel">${tr("挂载到下游产品装配线（点击切换管道）", "Mounted product lines (toggle conduits)")}</div>
    <div class="mountGrid">${mountPills}</div>
    <div class="sectionLabel">${tr("本机资产清单", "Local assets")} · ${civicActiveCount(civic, kind)}</div>
    <div class="assetList">${body}</div>
    <button type="button" class="wide" data-act="plan">${smallIcon(HardHat, 16)} ${tr("调整后排研发基建布局", "Adjust R&D build layout")}</button>`;
}

export function buildCivicPickerView(
  civic: CivicState,
  plot: number,
  en: boolean,
  civicHex: [string, string, string, string],
) {
  const tr = (zh: string, english: string) => (en ? english : zh);
  const currentKind = civic.plots[plot];
  const cards = CIVIC_KINDS.map((kind, idx) => {
    const meta = civicMeta(kind, en);
    const existingPlot = plotOfCivic(civic, kind);
    const here = existingPlot === plot;
    const status = here
      ? tr("当前所在", "Built here")
      : existingPlot >= 0
        ? tr("迁至此处", "Relocate here")
        : tr("推荐建造", "Build new");
    return `<button type="button" class="civicChoice ${here ? "chosen" : existingPlot < 0 ? "fresh" : ""}" style="--accent:${civicHex[idx]}" data-act="buildCivic:${plot}:${kind}">
      <span class="choiceIcon">${civicGlyph(kind, 18)}</span>
      <span class="choiceBody"><strong>${esc(meta.name)}</strong><small>${esc(meta.subtitle)}</small></span>
      <em class="choiceTag">${status}</em>
    </button>`;
  }).join("");

  return `<p>${tr("后排研发地块用于建造全厂共享的个人基建。建好后可挂载给任意产品线，并承接产品公告牌的沉淀。", "Rear R&D plots host shared personal infrastructure. Mount built facilities to product lines and archive verified board notes.")}</p>
    <div class="civicChoices">${cards}</div>
    ${currentKind ? `<button type="button" class="wide subtle" data-act="demolish:${plot}">${tr("拆除恢复空地", "Clear plot")}</button>` : ""}`;
}
