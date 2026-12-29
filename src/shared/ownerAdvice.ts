import { formatCompactCount } from "./compactNumber";
import type { ResolvedLocale } from "./i18nTypes";
import { decisionQueues, hour, type ItemRow, type OwnerItem } from "./ownerDashboard";

export type AdviceGroup = "pending" | "stuck" | "shared" | "continued";
export type Advice = {
  item: OwnerItem;
  group: AdviceGroup;
  priority: "now" | "check" | "info";
  fact: string;
  action: string;
  guide: string;
  blocked?: OwnerItem[];
  hints?: OwnerItem[];
};

// Only structured observations determine priority. Free text is never interpreted as an instruction.
export function ownerAdvice(rows: ItemRow[], all: OwnerItem[], now: number, locale: ResolvedLocale) {
  const l = (zh: string, en: string) => locale === "zh-CN" ? zh : en;
  const q = decisionQueues(rows, all);
  const out: Advice[] = [];
  for (const {item} of q.pending) {
    out.push({item, group:"pending", priority:"now",
      fact:l("正在等你答复", "Waiting for your answer"),
      action:l("在 Orca 回复待答问题", "Reply in Orca"),
      guide:l("先看待答问题和验收条件。信息不足时，请负责人列出可选方案和各自代价。",
        "Check the question and acceptance criteria. Ask for options and trade-offs if evidence is missing.")});
  }
  for (const {item,streak} of rows.filter(r => r.signals.includes("failures")).sort((a,b) => b.streak-a.streak)) {
    out.push({item, group:"stuck", priority:"now",
      fact:l(`最近结束的 ${streak} 次执行连续失败`, `Last ${streak} finished runs failed`),
      action:l("先查失败原因，暂缓重试", "Review failures before retrying"),
      guide:l("对比最近两次执行记录里的报错。若原因相同，先在 Orca 暂停重复派工，明确修正点后再试。",
        "Compare recent errors. If the cause repeats, pause retries in Orca until a specific fix is ready.")});
  }
  for (const {upstream:item,blocked,hints} of q.shared.slice().sort((a,b) => b.blocked.length-a.blocked.length)) {
    const n = blocked.length;
    out.push({item, group:"shared", priority:n >= 2 ? "now" : n ? "check" : "info", blocked, hints,
      fact:[n && l(`${n} 项确认依赖`, `${n} confirmed dependencies`),
        hints.length && l(`${hints.length} 项仅提及，未确认`, `${hints.length} unverified mentions`)].filter(Boolean).join(" · "),
      action:n ? l("优先确认上游交付时间", "Confirm the upstream delivery date")
        : l("先核实依赖，无需催办", "Verify links before escalating"),
      guide:n ? l("逐项查看已确认的依赖。若下游确实在等这项交付，先协调上游，再安排下游复验。",
        "Open the confirmed dependents. If they are waiting for this delivery, coordinate it first, then schedule verification.")
        : l("点开下方提及它的事项，查看等待说明。若只是引用编号，可忽略这条提醒。",
          "Read the linked wait notes. Ignore this if the item was only mentioned for context.")});
  }
  const numbers = new Set(all.map(i => i.number));
  for (const r of q.stuck) {
    if (r.signals.includes("failures")) continue;
    const d = r.lifetime.dispatches;
    const age = Math.floor((now-r.lastProgress)/hour);
    const evidence = r.oscillating ? l(`时段内暂停后恢复 ${r.cycles} 次`, `${r.cycles} resumptions in range`)
      : l(`${age} 小时未记录阶段推进`, `No milestone recorded for ${age}h`);
    const usage = r.lifetime.tokens ? " · " + formatCompactCount(r.lifetime.tokens,locale) + " Token" : "";
    const links = [...new Set([...r.item.dependencies,...r.item.references])]
      .filter(n => n !== r.item.number && numbers.has(n)).slice(0,2).map(n => "#" + n).join(l("、",", "));
    const waitingAction = links
      ? l(`先核实是否在等 ${links}`, `Check whether ${links} must finish first`)
      : l("确认恢复条件，暂缓追加派工", "Check restart conditions before dispatching");
    out.push({item:r.item, group:"stuck", priority:"check",
      fact:l(`累计派工 ${d} 次`, `${d} lifetime dispatches`) + usage + " · " + evidence,
      action:r.item.state === "waiting" ? waitingAction
        : r.oscillating ? l("复盘最近两轮，再决定是否继续", "Compare the last two rounds before continuing")
        : l("核对最近交付，决定是否缩小范围", "Check deliverables and review scope"),
      guide:r.item.state === "waiting" ? l("先查最新等待说明。若已约定停止条件，等到有新证据或方案获批，再考虑恢复。不要因消耗高就重复派工。",
        "Read the latest wait note. If a stop condition is in effect, wait for fresh evidence or an approved approach before resuming.")
        : r.oscillating ? l("从状态时间轴找最近两次等待的原因，再看会话回顾。若仍卡在同一验收条件且没有新证据，暂停重复派工，换方案再试。",
        "Compare recent wait reasons and session results. If the same criterion still fails with no new evidence, pause repeated work and change approach.")
        : l("查看最近一次执行的产出。已有交付就更新事项状态。仍无结果时，先约定一个可验证的小目标和停止条件。",
          "Check the latest deliverable. Update the item if work landed. Otherwise agree on a smaller goal and a stop condition.")});
  }
  for (const r of q.continued) {
    const m = r.afterClose!;
    const starts = m.dispatches;
    const activity = [starts && l(`新增 ${starts} 次派工`, `${starts} new dispatches`),
      m.active && l(`运行 ${Math.ceil(m.active/60000)} 分钟`, `${Math.ceil(m.active/60000)} min active`),
      m.tokens && formatCompactCount(m.tokens,locale) + " Token"].filter(Boolean).join(" · ");
    out.push({item:r.item, group:"continued", priority:starts ? "check" : "info",
      fact:l("关闭后", "After closure · ") + activity,
      action:starts ? l("核对后续工作归属", "Check where follow-up work belongs")
        : l("检查是否正常收尾", "Check for normal wrap-up"),
      guide:starts ? l("对照关闭时间和后续派工记录。新需求请另建事项，正常收尾可忽略。只有重复执行旧目标时才考虑叫停。",
        "Check titles marked “Dispatched after closure”. Track new scope separately. Ignore normal wrap-up and intervene only if old work is repeating.")
        : l("所选时段内没有关闭后的新派工。核对执行结束时间，正常跨过关闭时点可忽略。",
          "No new post-closure dispatch in range. Ignore a run that simply finished after closure.")});
  }
  const rank = {now:0, check:1, info:2};
  return out.sort((a,b) => rank[a.priority]-rank[b.priority]);
}

export function uniqueAdvice(list: Advice[]) {
  const seen = new Set<string>();
  return list.filter(({item}) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}
