import { chromium } from "playwright";
import { strict as assert } from "node:assert";
import { fileURLToPath, URL } from "node:url";
import process from "node:process";

const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({
    locale: "zh-CN",
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.route(/^https?:/, (r) => {
    errors.push(r.request().url());
    return r.abort();
  });
  await page.goto(new URL("../dist/index.html", import.meta.url).href);
  page.setDefaultTimeout(6000);
  const click = async (id) =>
    page
      .locator('[data-act="' + id + '"]:visible')
      .first()
      .click();
  const nav = async (id) =>
    page
      .locator('#bar [data-act="' + id + '"]:visible')
      .first()
      .click();
  const shot = async (name) => {
    await page.waitForTimeout(340);
    await page.screenshot({
      path: fileURLToPath(new URL("../dist/" + name + ".png", import.meta.url)),
    });
  };

  // 1. Default Foundry R03 3-tier assembly-line panorama
  await shot("overview");
  assert.deepEqual(errors, []);
  assert.equal(await page.locator(".faces button").count(), 9);
  const pinsText = await page.locator("#pins").innerText();
  assert.match(pinsText, /Claude/);
  assert.match(pinsText, /CodePal/);
  assert.match(pinsText, /图书馆/);

  // 2. Worker inspection: Cleo (Claude bay, Anthropic Flagship Opus, XHigh double-halo crown)
  await click("r:0"); // Cleo is demo-1 inside claude bay (first bay in population order!)
  await page.waitForTimeout(950);
  await click("toggleLog");
  await shot("worker");
  const workerText = await page.locator("aside").innerText();
  assert.match(workerText, /Cleo/);
  assert.match(workerText, /Opus 4\.6/);
  assert.match(workerText, /XHigh/);
  assert.match(workerText, /跳回原生工具/);
  await click("jump:0");
  assert.match(await page.locator("#hint").innerText(), /Ghostty/);
  await click("home");

  // 3. Per-product Overview (CodePal dock -> overview tab showing cross-bay workers & commits)
  await click("product:CodePal");
  await page.waitForTimeout(850);
  await shot("product");
  const prodText = await page.locator("aside").innerText();
  assert.match(prodText, /CodePal · 产品总览/);
  assert.match(prodText, /5 commits/);
  assert.match(prodText, /Cleo/);
  assert.match(prodText, /Pip/);
  assert.match(prodText, /Kit/);

  // 4. Per-product Bulletin Board -> publish Cleo's scroll policy, retrieve by Pip (golden cross-bay arc), archive to Library (cyan promotion arc)
  await click("prodTab:board");
  await page.waitForTimeout(700);
  await click("publish:CodePal:0");
  await click("retrieve:CodePal:0");
  assert.match(await page.locator(".received").innerText(), /Pip/);
  await click("archive:CodePal:0");
  await page.waitForTimeout(550);
  await shot("handoff");
  assert.match(await page.locator(".ticket.shared").first().innerText(), /已入图书馆/);

  // Switch to Atlas independent product board and verify isolation
  await click("openBoard:Atlas");
  assert.match(await page.locator("aside header").innerText(), /Atlas · 产品公告牌/);
  assert.match(await page.locator("aside").innerText(), /最小只读桥接契约/);
  await click("close");

  // 5. Rear R&D Civic Infrastructure: Build Skill Spire on plot 2 & Memory Vault on plot 1
  await nav("mode:build");
  await click("civicPlot:2");
  await page.waitForTimeout(550);
  await shot("build");
  await click("buildCivic:2:skills");
  await page.waitForTimeout(900);
  await shot("civic");
  assert.match(await page.locator("aside header").innerText(), /技能塔/);
  await click("mount:skills:Orbit");

  // Distill CodePal note into newly built Skill Spire
  await page.locator('#bar [data-act^="openBoard:"]:visible').first().click();
  await click("openBoard:CodePal");
  await click("distill:CodePal:0");
  await click("openCivic:skills");
  assert.match(await page.locator("aside").innerText(), /scroll-anchor-guard/);

  // Build Memory Vault on plot 1 so all 4 civic buildings are built
  await nav("mode:build");
  await click("civicPlot:1");
  await click("buildCivic:1:memory");
  assert.match(await page.locator("aside header").innerText(), /记忆馆/);

  // 6. Upstream Agent Bay Power Tower view (Claude bay: 18% burn alert + 2 heavy Opus workers)
  await click("bay:claude");
  await page.waitForTimeout(850);
  await shot("power");
  const bayText = await page.locator("aside").innerText();
  assert.match(bayText, /Claude Code · 车间/);
  assert.match(bayText, /18%/);
  assert.match(bayText, /2 名旗舰/);

  // 7. Polar Light Theme full panorama with all 4 R&D buildings + 5 agent bays + 4 products
  await click("home");
  await click("skin");
  await click("theme:polar");
  await page.setViewportSize({ width: 1024, height: 720 });
  await page.waitForTimeout(850);
  await shot("polar");

  // 8. Visual Legend + Global Search (by effort "xhigh" and by skill "verify-gate")
  await nav("legend");
  assert.match(await page.locator("aside").innerText(), /涂装颜色/);
  await click("search");
  await page.locator("#query").fill("xhigh");
  await page.locator("#query").press("Enter");
  assert.match(await page.locator("aside header").innerText(), /Cleo/);
  await click("search");
  await page.locator("#query").fill("verify-gate");
  await page.locator("#query").press("Enter");
  assert.match(await page.locator("aside header").innerText(), /技能塔/);

  // Eco persistence
  await click("eco");
  await page.reload();
  assert.equal(await page.locator(".cell").count(), 4);
  assert.match(await page.locator("#pins").innerText(), /技能塔/);
  assert.match(await page.locator("#pins").innerText(), /记忆馆/);
  assert.deepEqual(errors, []);
  process.stdout.write("World R03 smoke passed\n");
} finally {
  await browser.close();
}
