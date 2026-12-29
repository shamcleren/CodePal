import {
  createElement,
  Factory,
  Layers3,
  Boxes,
  Pause,
  Play,
  CircleHelp,
  RotateCcw,
  CircleCheck,
  TriangleAlert,
  Clock3,
  X,
  GitBranch,
  ChevronRight,
  ClipboardList,
  Activity,
  Satellite,
  Cpu,
  Orbit,
  Sparkles,
  Braces,
  MousePointer2,
  Component,
  Wrench,
  Plus,
  NotebookPen,
  History,
  UsersRound,
  Send,
} from "lucide";
import { centers, colors, crew, workerFor, Floor, paint } from "./floor.ts";
import {
  products,
  tools,
  last,
  Board,
  summary,
  stages,
  type Event,
  type Memo,
  type Status,
} from "./line.ts";

const icons = {
  Factory,
  Layers3,
  Boxes,
  Pause,
  Play,
  CircleHelp,
  RotateCcw,
  CircleCheck,
  TriangleAlert,
  Clock3,
  X,
  GitBranch,
  ChevronRight,
  ClipboardList,
  Activity,
  Satellite,
  Cpu,
  Orbit,
  Sparkles,
  Braces,
  MousePointer2,
  Component,
  Wrench,
  Plus,
  NotebookPen,
  History,
  UsersRound,
  Send,
};
type Icon = keyof typeof icons;
const glyph = (name: Icon, size = 16) =>
  createElement(icons[name], {
    width: size,
    height: size,
    "stroke-width": 1.85,
    "aria-hidden": "true",
  }).outerHTML;
const color = (n: number) => "#" + n.toString(16).padStart(6, "0");
const status: Record<Status, Icon> = {
  ok: "CircleCheck",
  error: "TriangleAlert",
  waiting: "Clock3",
  working: "Activity",
};
const productIcons: Icon[] = ["Layers3", "Satellite", "Cpu", "Orbit"];
const toolIcons: Icon[] = ["Sparkles", "Braces", "MousePointer2", "Component"];
const safe = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const $ = (s: string) => document.querySelector<HTMLElement>(s)!;
const btn = (act: string, body: string, cls = "", title = "", style = "") =>
  `<button type="button" data-act="${act}" class="${cls}" ${title ? 'title="' + safe(title) + '" aria-label="' + safe(title) + '"' : ""} style="${style}">${body}</button>`;
const chip = (event: Event) =>
  `<span class="badge ${event.kind}">${glyph(status[event.kind], 14)}${summary(event)}</span>`;
const boards = products.map((p) => new Board(p));
const drafts = products.map(() => "");
let selected = 0,
  at = products[0].history.length - 1,
  replay = false,
  timer = 0,
  pending = 0;
let paused = matchMedia("(prefers-reduced-motion: reduce)").matches;
let returnFocus = "";
const current = () => products[selected];
const event = () => current().history[at];
const total = (i: number) => boards[i].list().filter((m) => m.shared).length;
const who = (id: number) => products[id].team;
$("#app").innerHTML = `
  <header></header>
  <section id="stage">
    <canvas aria-label="钢铁港装配厂，后排为四种工具工作台，中间为会话工人，前排为项目产品"></canvas>
    <div class="vignette"></div><div id="pins"></div>
    <div id="legend"></div>
  </section>
  <section id="dock"></section>
  <dialog aria-labelledby="dialog-title"></dialog>
`;
const modal = $("dialog") as HTMLDialogElement;
let floor: Floor | undefined;
try {
  floor = new Floor($("canvas") as HTMLCanvasElement, $("#pins"));
  floor.pause(paused);
  floor.onPick = command;
} catch (error) {
  console.warn("3D unavailable", error);
  $("#stage").classList.add("flat");
}
function header() {
  $("header").innerHTML =
    `<div class="brand">${glyph("Layers3", 26)}<b>CodePal</b><i></i><span>钢铁港</span></div>
  <nav>${btn("all", glyph("Factory", 17) + "全厂", selected < 0 ? "on" : "", "全厂总览 · 0")}
  ${products.map((p, i) => btn("pick:" + i, `<i class="spot"></i>${p.id}`, selected === i ? "on" : "", p.id + " · " + (i + 1), "--ink:" + color(p.color))).join("")}</nav>
  <div class="controls"><span class="sim"><i class="spot"></i>模拟</span>
  ${btn("pause", glyph(paused ? "Play" : "Pause"), "icon", paused ? "继续动画" : "暂停动画")}
  ${btn("help", glyph("CircleHelp", 18), "icon", "操作说明")}</div>`;
}
function pins() {
  const anchor = (
    x: number,
    y: number,
    z: number,
    inner: string,
    cls: string,
    ink: number,
  ) =>
    `<div class="pin ${cls}" style="--ink:${color(ink)}" data-xyz="${x},${y},${z}">${inner}</div>`;
  const toolsView = tools
    .map((name, i) => {
      const staff = crew.filter((c) => c.station === i);
      const attached =
        selected === -1 ||
        staff.some(
          (m) =>
            m.id === selected &&
            current()
              .history.slice(0, at + 1)
              .some((e) => e.actor === m.actor),
        );
      return anchor(
        centers[i],
        5.62,
        -3.04,
        btn(
          "tool:" + i,
          `<span class="toolmark">${glyph(toolIcons[i], 17)}</span><b>${name}</b><small>${glyph("UsersRound", 12)}${staff.length}</small>`,
          "plate",
          name + " 工作台",
        ),
        "toolpin" + (attached ? "" : " muted"),
        colors[i],
      );
    })
    .join("");
  const robots = crew
    .map((m, i) => {
      const active = m.id === selected;
      const actor = active && event().actor === m.actor;
      const highlight =
        actor || (selected === -1 && last(products[m.id]).actor === m.actor);
      const e = active ? event() : last(products[m.id]);
      const flagged = highlight && e.kind !== "ok";
      const face = btn(
        "worker:" + i,
        `<i class="spot"></i>${m.name}`,
        "name",
        m.name + " · " + m.tool + " / " + products[m.id].id,
      );
      const beacon = flagged
        ? anchor(
            m.x,
            3.02,
            0.45,
            btn("worker:" + i, glyph(status[e.kind], 17), "warning", e.title),
            "flag",
            paint[e.kind],
          )
        : "";
      return (
        anchor(
          m.x,
          0.28,
          1.36,
          face,
          "worker" + (actor ? " here" : active || selected < 0 ? "" : " muted"),
          products[m.id].color,
        ) + beacon
      );
    })
    .join("");
  const docks = products
    .map((p, i) => {
      const e = last(p);
      return anchor(
        centers[i],
        -0.39,
        9.42,
        btn(
          "pick:" + i,
          `${glyph(productIcons[i], 17)}<b>${p.id}</b><span class="${e.kind}">${glyph(status[e.kind], 13)}</span>`,
          "dockname",
          p.id + " · " + e.title,
        ) +
          btn(
            "board:" + i,
            glyph("ClipboardList", 14) + total(i),
            "notice",
            p.id + " 项目公告牌",
          ),
        "product" + (selected === i ? " focus" : ""),
        p.color,
      );
    })
    .join("");
  $("#pins").innerHTML = toolsView + robots + docks;
  $("#legend").innerHTML = floor
    ? `<span>${glyph("Wrench", 14)}工作台 · Agent</span><span>${glyph("UsersRound", 14)}工人 · Session</span><span>${glyph("Boxes", 14)}产品 · 项目</span>`
    : "当前浏览器未启用 WebGL 2 · 使用工位索引";
}
function dock() {
  const el = $("#dock");
  if (selected < 0) {
    el.innerHTML = `<div class="overview"><div><strong>全厂总览</strong><small>4 台设备 · 9 个会话</small></div>
      ${products.map((p, i) => btn("pick:" + i, `<b>${glyph(productIcons[i], 16)}${p.id} ${chip(last(p))}</b><span>${last(p).title}</span>`, "overviewItem", "", "--ink:" + color(p.color))).join("")}</div>`;
    return;
  }
  const p = current(),
    e = event(),
    isNow = at === p.history.length - 1;
  el.style.setProperty("--product", color(p.color));
  const markers = p.history
    .map((entry, i) => {
      const m = workerFor(p, i);
      return btn(
        "event:" + i,
        `<time>${entry.at}</time><span class="dot ${entry.kind}">${glyph(status[entry.kind], 15)}</span>
      <b>${m.name}</b><em>${stages[entry.phase]}</em><span class="instrument" style="color:${color(colors[m.station])}">${glyph(toolIcons[m.station], 14)}</span>`,
        (i === at ? "chosen " : "") + (i > at ? "future" : ""),
        m.tool + " · " + entry.title,
      );
    })
    .join("");
  el.innerHTML = `
    <div class="summary">
      <div class="lot">${glyph(productIcons[selected], 20)} <b>${p.id}</b> <code>${replay || !isNow ? "历史" : p.lot}</code></div>
      <strong>${p.feature}</strong>
      <small>${glyph("GitBranch", 13)}${p.branch}</small>
    </div>
    <div class="record">
      <div class="headline"><span class="via">${workerFor(p, at).tool} / ${workerFor(p, at).name}</span>${chip(e)}${btn("evidence", safe(e.title) + glyph("ChevronRight", 15), "explain", "查看记录与依据")}
        <div class="replay">
          ${isNow && !replay ? "" : btn("latest", "最新", "text")}
          ${btn("replay", glyph(replay ? "Pause" : "RotateCcw", 14) + (replay ? "暂停" : "回放"), "text", "回放已有记录")}
        </div>
      </div>
      <div class="timeline">${markers}</div>
    </div>
    <div class="act">
      ${btn("board:" + selected, glyph("ClipboardList", 17) + "项目公告牌 <b>" + total(selected) + "</b>", "primary")}
      ${btn("draft", glyph("NotebookPen", 15) + (boards[selected].list().some((m) => m.origin === at) ? "查看对应公告" : "将记录存为草稿"), "secondary")}
    </div>`;
}
function draw(move = false) {
  header();
  pins();
  dock();
  floor?.show(selected, at, move);
}
function stop() {
  clearTimeout(timer);
  replay = false;
}
function pick(pid: number, index?: number) {
  stop();
  selected = pid;
  at = index ?? (pid < 0 ? 0 : current().history.length - 1);
  draw(index !== undefined);
}
function step() {
  if (!replay || document.hidden) return;
  if (at >= current().history.length - 1) {
    stop();
    dock();
    return;
  }
  at++;
  draw(true);
  timer = window.setTimeout(step, 2100);
}
function open(title: string, content: string, kind: string) {
  if (replay) {
    stop();
    dock();
  }
  if (!modal.open)
    returnFocus = (document.activeElement as HTMLElement)?.dataset.act ?? "";
  modal.dataset.kind = kind;
  modal.innerHTML = `<div class="modalHead"><h2 id="dialog-title">${title}</h2>${btn("close", glyph("X", 18), "icon", "关闭")}</div>${content}`;
  if (!modal.open) modal.showModal();
}
function close() {
  pending = 0;
  modal.close();
  if (returnFocus)
    document
      .querySelector<HTMLButtonElement>('[data-act="' + returnFocus + '"]')
      ?.focus({ preventScroll: true });
}
function evidence() {
  const p = current(),
    e = event(),
    m = workerFor(p, at);
  open(
    glyph(toolIcons[m.station], 20) + " " + m.name + " · " + m.tool,
    `
    <div class="scope">${p.id} / ${p.lot}　·　${e.at}　·　${p.branch}</div>
    <div class="reading">${chip(e)}<h3>${e.title}</h3><p>${e.detail}</p><code>${e.proof}</code></div>
    ${btn("draft", glyph("ClipboardList", 17) + (boards[selected].list().some((n) => n.origin === at) ? "查看对应公告" : "存为项目公告草稿"), "primary")}
    <p class="fine">模拟记录。原生会话的回复与审批留在 ${m.tool}。</p>`,
    "evidence",
  );
}
function station(i: number) {
  const entries = crew
    .map((m, n) => ({ m, n }))
    .filter(({ m }) => m.station === i);
  open(
    glyph(toolIcons[i], 19) + tools[i] + " 工作台",
    `
    <p class="fine">该工具有 ${entries.length} 个独立会话。选择工人，追踪对应项目的最近记录。</p>
    ${entries
      .map(({ m, n }) => {
        const p = products[m.id],
          e = p.history.findLast((item) => item.actor === m.actor)!;
        return btn(
          "worker:" + n,
          `<b><i class="spot"></i>${m.name} <span>${p.id} · ${p.lot}</span></b><span>${e.at} · ${e.title}</span>`,
          "person",
          "",
          "--ink:" + color(p.color),
        );
      })
      .join("")}`,
    "station",
  );
}
function card(m: Memo) {
  const receipts = [...m.receipts].join("、");
  const readers = current().team.filter(
    ([name]) => name !== m.author && !m.receipts.has(name),
  );
  const source =
    m.origin === null
      ? ""
      : btn(
          "source:" + m.origin,
          glyph("History", 13) + current().history[m.origin].at + " 记录",
          "text",
        );
  const preview = pending === m.id;
  return `<article id="memo${m.id}">
    <div class="meta"><b>${m.author}</b> · ${m.type} ${source}<span>${m.shared ? "已发布" : "私有草稿"}</span></div>
    <p>${safe(m.body)}</p>
    ${receipts ? `<div class="receipt">${glyph("CircleCheck", 13)} ${receipts} 已取回 · 未确认采用</div>` : ""}
    ${
      m.shared
        ? `<div class="actions">${readers.length ? "模拟取回" : ""}${readers.map(([name, tool]) => btn("get:" + m.id + ":" + name, name, "tag", name + " · " + tool)).join("")}
      ${btn("withdraw:" + m.id, "撤回", "text")}</div>`
        : preview
          ? `<div class="consent">仅向 ${current().id} / ${current().lot} 的 ${who(
              selected,
            )
              .map(([n]) => n)
              .join(
                "、",
              )} 开放此摘要。不会发送指令。<div class="actions">${btn("confirm:" + m.id, "确认发布", "tag")}${btn("cancel", "取消", "text")}</div></div>`
          : btn("preview:" + m.id, glyph("Send", 13) + "预览发布范围", "tag")
    }
  </article>`;
}
function board(target = 0) {
  const p = current();
  open(
    glyph("ClipboardList", 20) + p.id + " 项目公告牌",
    `
    <div class="scope">${p.lot} · ${p.branch}</div>
    <p class="fine">仅本项目的 ${who(selected)
      .map(([n]) => n)
      .join("、")} 可取回已发布摘要。提案仍需确认。</p>
    <form><textarea aria-label="新提案" placeholder="写一条项目提案…" maxlength="220">${safe(drafts[selected])}</textarea>
    ${btn("save", glyph("Plus", 15) + "存草稿", "tag")}</form>
    <div class="boardItems">${boards[selected].list().map(card).join("")}</div>
    <p class="fine">离线演练 · 刷新后重置。撤回会停止后续取回，保留已有记录。</p>`,
    "board",
  );
  if (target) {
    const item = $("#memo" + target);
    item.scrollIntoView({ block: "nearest" });
    item.classList.add("recent");
  } else modal.scrollTop = 0;
}
function help() {
  open(
    glyph("Factory", 21) + "钢铁港装配厂",
    `
    <div class="reading">
      <h3>工作台是工具</h3><p>点上排台牌，查看同一个 Code Agent 同时服务的多个会话。工位固定，分工随记录变化。</p>
      <h3>工人是 Session</h3><p>帽子颜色对应项目。点名字能找到该工人最近一次留下的工程记录。</p>
      <h3>产品是项目</h3><p>点前排产品追踪参与者。回放只重现已记录的贡献，报错和待确认会亮灯，不产生交付。公告按项目隔离。</p>
      <code>0 全厂　1–4 产品　← → 事件　空格 回放　Esc 返回</code>
    </div><p class="fine">本地模拟数据 · 刷新页面重置。没有连接原生 Agent。</p>`,
    "help",
  );
}
function command(action: string) {
  const [op, arg, extra] = action.split(":"),
    n = Number(arg);
  if (!["preview", "confirm"].includes(op)) pending = 0;
  switch (op) {
    case "all":
      pick(-1);
      break;
    case "pick":
      pick(n);
      break;
    case "tool":
      station(n);
      break;
    case "worker": {
      const w = crew[n];
      if (modal.open) close();
      pick(
        w.id,
        products[w.id].history.findLastIndex((e) => e.actor === w.actor),
      );
      evidence();
      break;
    }
    case "event":
      pick(selected, n);
      break;
    case "latest":
      pick(selected);
      break;
    case "board":
      if (n !== selected) pick(n);
      board();
      break;
    case "draft": {
      const m = boards[selected].fromEvent(at);
      board(m.id);
      break;
    }
    case "save": {
      const m = boards[selected].draft(drafts[selected]);
      if (m) {
        drafts[selected] = "";
        board(m.id);
      } else $("textarea").focus();
      break;
    }
    case "preview":
      pending = n;
      board(n);
      break;
    case "confirm":
      if (pending === n) {
        boards[selected].publish(n);
        pending = 0;
        board(n);
        pins();
        floor?.place();
        dock();
      }
      break;
    case "cancel":
      board();
      break;
    case "withdraw":
      boards[selected].withdraw(n);
      board(n);
      pins();
      floor?.place();
      dock();
      break;
    case "get":
      boards[selected].retrieve(n, extra);
      board(n);
      break;
    case "source":
      close();
      pick(selected, n);
      evidence();
      break;
    case "evidence":
      evidence();
      break;
    case "pause":
      paused = !paused;
      floor?.pause(paused);
      if (paused) stop();
      header();
      dock();
      break;
    case "replay":
      if (selected === -1) break;
      if (replay) {
        stop();
        dock();
        break;
      }
      if (at === current().history.length - 1) at = 0;
      replay = true;
      draw(true);
      timer = window.setTimeout(step, 2100);
      break;
    case "help":
      help();
      break;
    case "close":
      close();
      break;
  }
}
document.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  const action = target.closest<HTMLButtonElement>("button")?.dataset.act;
  if (action) command(action);
  else if (target === modal) {
    const r = modal.getBoundingClientRect();
    if (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    )
      close();
  }
});
modal.oncancel = (e) => {
  e.preventDefault();
  close();
};
modal.oninput = (e) => {
  if (e.target instanceof HTMLTextAreaElement)
    drafts[selected] = e.target.value;
};
window.addEventListener("keydown", (e) => {
  if (modal.open || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
  if (/^[0-4]$/.test(e.key)) pick(Number(e.key) - 1);
  if (e.key === "Escape") pick(-1);
  if (selected < 0) return;
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    e.preventDefault();
    pick(
      selected,
      Math.max(
        0,
        Math.min(
          current().history.length - 1,
          at + (e.key === "ArrowRight" ? 1 : -1),
        ),
      ),
    );
  }
  if (e.key === " " && !(e.target instanceof HTMLButtonElement)) {
    e.preventDefault();
    command("replay");
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && replay) {
    stop();
    dock();
  }
});
draw();
