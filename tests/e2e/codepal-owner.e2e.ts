import { expect, test } from "@playwright/test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHistoryStore } from "../../src/main/history/historyStore";
import { seedOwner } from "../../src/testSupport/ownerFixture";
import { startActionResponseCollector } from "./helpers/actionResponseServer";
import { launchCodePal } from "./helpers/launchCodePal";
import { canListen } from "./helpers/probeNetwork";

test("owner dashboard uses local dispatch evidence and persists local decisions", async () => {
  if (!(await canListen())) test.skip();
  const collector = await startActionResponseCollector();
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(),"codepal-owner-"));
  const support = path.join(homeDir,"Library","Application Support");
  const now = Date.now();
  seedOwner(path.join(support,"Orca"),now);
  const store = createHistoryStore({dbPath:path.join(support,"CodePal","history.sqlite")});
  store.writeUsageSessionSummary({ sessionId:"thread",agent:"codex",title:"Preview",timestamp:now });
  store.upsertModelPricing({modelId:"owner-test-model",displayName:"Owner test model",
    inputPerMillion:"5",outputPerMillion:"30",cacheReadPerMillion:"0.50",cacheCreationPerMillion:"0"});
  store.writeTokenUsage({sessionId:"thread",agent:"codex",model:"owner-test-model",timestamp:now-16_000_000,
    inputTokens:36000,outputTokens:902,cacheReadTokens:122400,cacheCreationTokens:310,sourceKind:"e2e",sourceKey:"owner"});
  store.close();
  const codepal = await launchCodePal({homeDir,actionResponseTarget:collector.responseTarget});
  const shots = process.env.CODEPAL_OWNER_SHOTS;
  try {
    const page = await codepal.app.firstWindow();
    for (const locale of ["zh-CN","en"] as const) {
      const zh = locale === "zh-CN";
      await page.evaluate(locale => window.codepal.updateAppSettings({ locale, display:{theme: locale==="en" ? "paper-ops" : "graphite-ops"} }),locale);
      await page.reload();
      await page.setViewportSize({width:zh?1120:820,height:780});
      const nav = page.locator(".workspace-nav__item");
      await expect(nav).toHaveCount(3);
      await expect(nav.first()).toHaveText(zh ? "工作台" : "Workbench");
      await expect(page.locator('[data-view="owner"]')).toHaveAttribute("aria-pressed","true");
      await expect(page.locator('[data-queue="shared"] strong')).toHaveText("1");
      await page.locator('[data-queue="shared"]').click();
      await expect(page.locator('[data-list="shared"]')).toContainText("#3");
      await page.locator('[data-queue="shared"]').click();
      const rows = page.locator(".owner-row");
      await expect(rows).toHaveCount(4);
      // USD 0.26826 converts before rounding. Converting the displayed $0.27 would give ¥1.94.
      const amount = zh ? "¥1.93" : "$0.27";
      const currency = zh ? "CNY" : "USD";
      await expect(page.locator(".owner-head")).toContainText("Token / " + currency);
      await expect(page.locator(".owner-overview summary")).toContainText(amount);
      await expect(rows.first()).toContainText(amount);
      await expect(rows.first()).toContainText("Freeze preview");
      await expect(rows.first()).toContainText("2 / 1 / 2");
      await expect(rows.nth(1)).toContainText(/未采集|Missing/);
      expect(await page.locator(".owner-page").evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
      if (shots) await page.screenshot({path:path.join(shots,locale+".png")});
      await page.locator(".owner-chain summary").click();
      await expect(page.locator(".owner-chain")).toContainText("#3");
      await page.locator(".owner-chain summary").click();
      await page.locator("[data-filter=decision]").click();
      await expect(rows).toHaveCount(1);
      await rows.first().click();
      const detail = page.locator(".owner-detail");
      await expect(detail).toContainText("Approve the version");
      await expect(detail).toContainText("owner-test-model");
      await expect(detail.locator(".owner-models th").last()).toContainText(currency);
      await expect(detail.locator(".owner-models td").last()).toContainText(amount);
      await expect(detail.locator("p").first()).toContainText(amount);
      if (zh) await detail.getByRole("button",{name:"砍范围"}).click();
      await expect(detail.getByRole("button",{name:/砍范围|Cut scope/})).toHaveAttribute("aria-pressed","true");
      await detail.getByRole("button",{name:/执行记录|Executions/}).click();
      await expect(detail).toContainText("gpt-astra");
      await expect(detail.locator("ol")).toContainText(amount);
      if (shots) await page.screenshot({path:path.join(shots,locale+"-detail.png")});
      await detail.getByRole("button",{name:/会话回顾|Session review/}).click();
      await expect(page.locator(".workbench-item")).toContainText("#1");
      await expect(page.locator(".workbench-bar select")).toHaveValue("/projects/Hourwing");
      await expect(page.locator(".work-review")).toBeVisible();
      await page.locator('[data-view="sessions"]').click();
      await expect(page.locator(".workbench-item")).toContainText("#1");
      await page.locator('[data-view="owner"]').click();
      await expect(rows).toHaveCount(1);
      await page.locator(".workbench-item").click();
      await expect(rows).toHaveCount(3);
      await page.locator(".workbench-bar select").selectOption("");
      await expect(rows).toHaveCount(4);
      await page.locator("[data-filter=all]").click();
      await page.getByRole("button",{name:"7d"}).click();
      await expect(rows).toHaveCount(5);
      await page.locator(".owner-toolbar select").selectOption("retries");
      await page.locator(".owner-toolbar button").nth(1).click();
      await expect(rows).toHaveCount(2);
      await rows.first().click();
      await expect(rows).toHaveCount(4);
      await page.getByRole("button",{name:/阈值与口径|Rules & limits/}).click();
      await page.locator('input[name="cycles"]').fill("3");
      await page.locator(".owner-settings button").click();
      await expect(page.locator("[data-filter=oscillating] strong")).toHaveText("0");
      await page.getByRole("button",{name:/刷新|Refresh/,exact:true}).first().click();
      await expect(rows).toHaveCount(4);
    }
  } finally {
    await codepal.close();
    await collector.close();
    await fs.rm(homeDir,{recursive:true,force:true});
  }
});
