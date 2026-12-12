/* global document, navigator, location, URLSearchParams */
const language = new URLSearchParams(location.search).get("lang");
const zh = language ? language === "zh" : navigator.language.startsWith("zh");
const tabs = [...document.querySelectorAll(".choices a")];
const shot = document.querySelector("#shot");
const preview = document.querySelector("#preview");
const viewer = document.querySelector("#viewer");
const media = viewer.querySelector(".media");
const watch = document.querySelector("#watch");
const title = document.querySelector("#viewer-title");
const previews = {
  "session-board": ["Waiting, running and recently completed sessions", "待关注、运行中和刚完成的会话"],
  "session-briefing": ["Session details and handoff controls", "会话详情和交接操作"],
  "quotas-overview": ["Subscription allowances and reset forecasts", "订阅额度和重置时间预测"],
  "analytics-overview": ["Token and cost trends by project", "按项目拆分的用量和费用趋势"],
  "work-review": ["Daily review and Git activity", "工作回顾和 Git 记录"],
  "command-search": ["Keyboard search across projects and local history", "用键盘搜索项目和本地历史"],
};

if (zh) {
  document.documentElement.lang = "zh-CN";
  document.title = "CodePal for macOS · 在一个窗口查看多个编程 Agent";
  document.querySelectorAll("[data-zh]").forEach((node) => { node.textContent = node.dataset.zh; });
  document.querySelectorAll("[data-doc]").forEach((link) => { link.href = link.href.replace(".md", ".zh-CN.md"); });
  document.querySelector("#readme").href = "https://github.com/shamcleren/CodePal/blob/main/README.zh-CN.md";
  Object.assign(document.querySelector("#language"), { textContent: "English", href: "?lang=en", lang: "en" });
  document.querySelector(".choices").setAttribute("aria-label", "产品预览");
  viewer.querySelector("button").setAttribute("aria-label", "关闭");
}

function describe(link) {
  const key = link.pathname.split("/").pop().replace(/(-zh)?\.png$/, "");
  return previews[key][zh ? 1 : 0];
}

function select(tab) {
  tabs.forEach((item) => item.removeAttribute("aria-current"));
  tab.setAttribute("aria-current", "true");
  shot.alt = describe(tab);
  preview.setAttribute("aria-label", (zh ? "放大查看 · " : "Enlarge · ") + shot.alt);
  shot.src = preview.href = tab.href;
}

function show(link) {
  const video = link === watch;
  const element = document.createElement(video ? "video" : "img");
  title.textContent = video ? (zh ? "主分支演示 · 英文" : "Main branch demo") : describe(link);
  if (video) {
    element.controls = true;
    element.playsInline = true;
    element.poster = "./assets/codepal-demo-frame.png";
  } else {
    element.alt = title.textContent;
  }
  element.src = link.href;
  media.replaceChildren(element);
  viewer.showModal();
  viewer.scrollTop = 0;
  media.scrollLeft = 0;
  if (video) element.play().catch(() => {});
}

for (const link of [...tabs, ...document.querySelectorAll("[data-shot]"), preview, watch]) {
  if (zh) link.href = link.href.replace(/\.png$/, "-zh.png");
  link.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (tabs.includes(link)) select(link);
    else show(link);
  });
}

document.querySelector(".choices").addEventListener("keydown", (event) => {
  const index = tabs.indexOf(event.target);
  if (index === -1 || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
  event.preventDefault();
  const next = tabs[(index + (event.key === "ArrowLeft" ? -1 : 1) + tabs.length) % tabs.length];
  next.focus();
  select(next);
});

viewer.addEventListener("close", () => media.replaceChildren());
viewer.addEventListener("click", (event) => {
  if (event.target !== viewer) return;
  const box = viewer.getBoundingClientRect();
  if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) viewer.close();
});
select(tabs[0]);
