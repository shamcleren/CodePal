import { evaluateItem, inOwnerWindow, investment, type ItemRow, type Limits, type OwnerItem } from "./ownerDashboard";

// A product is an Orca repository or folder, not a similarly named checkout.
// Without a stable identifier, keep distinct workspaces separate.
export function productGroups(items:OwnerItem[]) {
  const groups = new Map<string,OwnerItem[]>();
  for (const item of items) {
    if (!item.project || item.mixedProject) continue;
    const key = item.productKey ?? item.project;
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key,list);
  }
  const products = [...groups].map(([key,group])=>{
    const paths = [...new Set(group.map(i=>i.project))].sort();
    const main = paths.find(p=>!p.includes("/orca/workspaces/")) ?? paths[0];
    const name = main.match(/\/orca\/workspaces\/([^/]+)\//)?.[1] ?? main.split("/").at(-1)!;
    return {key,name,paths,items:group};
  });
  const labels = products.map(p=>p.name.toLowerCase());
  return products.map((p,i)=>({...p,name:labels.indexOf(labels[i])===labels.lastIndexOf(labels[i]) ? p.name : p.paths[0]}));
}

export function productSummary(items:OwnerItem[], from:number, now:number, limits:Limits) {
  const rows = items.filter(i=>inOwnerWindow(i,from,now)).map(i=>evaluateItem(i,from,now,limits));
  const count = (test:(r:ItemRow)=>boolean) => rows.filter(test).length;
  const completed = rows.filter(({item:i})=>i.state==="done" && i.closed!==null && i.closed>=from && i.closed<=now);
  const durations = completed.map(({item:i})=>i.closed!-i.created).filter(n=>n>=0).sort((a,b)=>a-b);
  const middle = Math.floor(durations.length/2);
  const medianLeadMs = durations.length ? (durations[middle]+durations[Math.floor((durations.length-1)/2)])/2 : null;
  return {
    matchedItems:rows.length,
    progress:{advanced:count(r=>r.advanced),completed:completed.length,medianLeadMs},
    risk:{needsYou:count(r=>r.decision),stalled:count(r=>r.stalled),oscillating:count(r=>r.oscillating),
      highSpendStuck:count(r=>r.stuck),afterClosure:count(r=>r.continued),
      activeRuns:rows.reduce((n,r)=>n+r.item.runs.filter(run=>run.end===null).length,0)},
    metrics:investment(rows.map(r=>r.item),from,now,limits),
  };
}
