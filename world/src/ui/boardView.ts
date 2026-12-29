import {
  BookOpen,
  Check,
  Download,
  FileText,
  RefreshCw,
  Share2,
  Sparkles,
  createElement,
} from "lucide";
import type { ProductBoard } from "../domain/board";
import { plotOfCivic, type CivicState } from "../domain/civic";
import type { Resident } from "../domain/life";
import { effortName, shortBayName } from "../domain/model";

const esc = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export function boardView(
  board: ProductBoard,
  allProjectIds: string[],
  civic: CivicState,
  crew: Resident[],
  en: boolean,
  face: (r: Resident) => string,
) {
  const tr = (zh: string, english: string) => (en ? english : zh);
  const glyph = (node: typeof Check, size = 14) =>
    createElement(node, { width: size, height: size, "aria-hidden": "true" })
      .outerHTML;
  const resident = (id: string) => crew.find((r) => r.id === id);
  const reader = resident(board.reader) ?? resident(board.members[0]);
  const hasLibrary = plotOfCivic(civic, "library") >= 0;
  const hasSkills = plotOfCivic(civic, "skills") >= 0;

  const switcher = `<div class="prodSwitcher">${allProjectIds
    .map(
      (pid) =>
        `<button type="button" class="prodTab ${pid === board.projectId ? "on" : ""}" data-act="openBoard:${esc(pid)}">${esc(pid)}</button>`,
    )
    .join("")}</div>`;

  const card = (i: number) => {
    const note = board.notes[i];
    const r = resident(note.source);
    if (!r) return "";
    const own = reader && r.id === reader.id;
    const seen = reader ? note.retrievedBy.has(reader.id) : false;
    const label = note.published ? tr("已发布", "Shared") : tr("草稿", "Draft");
    let action = "";
    if (!note.published)
      action = `<button class="publish" data-act="publish:${esc(board.projectId)}:${i}">${glyph(Share2)} ${tr("发布摘要", "Share")}</button>`;
    else if (own)
      action = `<span>${glyph(FileText)} ${tr("本人来源", "Source")}</span>`;
    else if (seen && reader)
      action = `<span class="received">${glyph(Check)} ${esc(reader.name)} ${tr("已取回", "retrieved")}</span>`;
    else
      action = `<button class="fetch" data-act="retrieve:${esc(board.projectId)}:${i}">${glyph(Download)} ${tr("模拟取回", "Retrieve")}</button>`;

    const promote = note.published
      ? `<div class="promoteRow">
          ${
            note.archivedToLibrary
              ? `<button class="chip done" data-act="openCivic:library">${glyph(Check, 12)} ${tr("已入图书馆", "Archived")}</button>`
              : `<button class="chip" data-act="archive:${esc(board.projectId)}:${i}" title="${hasLibrary ? tr("沉淀到后排图书馆", "Archive to Library") : tr("需先建造图书馆", "Build Library first")}">${glyph(BookOpen, 12)} ${hasLibrary ? tr("存入图书馆", "To Library") : tr("建图书馆", "Build Lib")}</button>`
          }
          ${
            note.distilledToSkill
              ? `<button class="chip done" data-act="openCivic:skills">${glyph(Check, 12)} ${tr("已提炼 Skill", "Distilled")}</button>`
              : `<button class="chip" data-act="distill:${esc(board.projectId)}:${i}" title="${hasSkills ? tr("提炼为跨工具 Skill 规则", "Distill into Skill") : tr("需先建造技能塔", "Build Skill Spire first")}">${glyph(Sparkles, 12)} ${hasSkills ? tr("提炼 Skill", "To Skill") : tr("建技能塔", "Build Spire")}</button>`
          }
        </div>`
      : "";

    const spec = [
      shortBayName(r.bay),
      r.shortModel,
      r.effort !== "none" ? effortName(r.effort, en) : "",
    ]
      .filter(Boolean)
      .join(" · ");

    return `<div class="ticket ${note.published ? "shared" : ""}">
      <div class="step"><strong>${esc(en ? note.topicEn : note.topicZh)}</strong><small>${label}</small></div>
      <div class="owner"><button title="${tr("跟随", "Follow")} ${esc(r.name)}" data-act="r:${crew.indexOf(r)}">${face(r)}<span>${esc(r.name)}<small>${esc(spec)}</small></span></button></div>
      <div class="deliverable">${esc(en ? note.detailEn : note.detailZh)}</div>
      <div class="noteAction">${action}</div>
      ${promote}</div>`;
  };

  return `${switcher}
  <div class="headline"><span>${esc(en ? board.scopeEn : board.scopeZh)}</span>
  <button data-act="replay:${esc(board.projectId)}">${glyph(RefreshCw)} ${tr("重置", "Reset")}</button></div>
  <div class="reader"><small>${tr("读取方", "Reader")}</small>${board.members
    .map((id, k) => {
      const m = resident(id);
      if (!m) return "";
      return `<button title="${esc(m.name)}" aria-label="${esc(m.name)}" aria-pressed="${reader?.id === id}" data-act="reader:${esc(board.projectId)}:${k}">${face(m)}</button>`;
    })
    .join("")}
  <strong>${esc(reader?.name ?? "")}</strong></div>
  <div class="parallel">${board.notes.map((_, i) => card(i)).join("")}</div>
  <div class="caption">${tr("按产品严格隔离：仅本产品供货车间成员可查。取回不等于采用，入馆/提炼只更新本机资产。", "Scoped strictly per product. Retrieval does not imply adoption; archiving updates local assets only.")}</div>`;
}
