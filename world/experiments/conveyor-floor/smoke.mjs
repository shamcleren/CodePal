import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../dist/factory/", import.meta.url));
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({
    locale: "zh-CN",
    viewport: { width: 1440, height: 900 },
  });
  const errors = [];
  page.setDefaultTimeout(5000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (e) => {
    if (e.type() === "error") errors.push(e.text());
  });
  await page.route(/^https?:/, (r) => {
    errors.push(r.request().url());
    return r.abort();
  });
  await page.goto(new URL("../factory.html", import.meta.url).href);
  const by = (action) =>
    page.locator('[data-act="' + action + '"]:visible').first();
  const click = async (action) => {
    const scope = (await page.locator("dialog").isVisible()) ? "dialog " : "";
    await page.locator(scope + '[data-act="' + action + '"]:visible').first().click();
  };
  const text = (s) => page.locator(s).innerText();
  const snap = async (name) => {
    await page.waitForTimeout(320);
    await page.screenshot({ path: dir + name + ".png" });
  };
  assert.equal(await page.locator(".flat").count(), 0);
  assert.equal(await page.locator(".worker").count(), 9);
  assert.equal(await page.locator(".toolpin").count(), 4);
  assert.equal(await page.locator(".product").count(), 4);
  for (const [width, height] of [
    [860, 580],
    [1024, 720],
    [1280, 820],
    [1800, 960],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    const blocked = await page.locator("button:visible").evaluateAll((els) =>
      els
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return (
            r.x < 0 ||
            r.y < 0 ||
            r.right > innerWidth ||
            r.bottom > innerHeight ||
            !el.contains(
              document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
            )
          );
        })
        .map((el) => el.dataset.act),
    );
    assert.deepEqual(
      blocked,
      [],
      String(width) + " clipped or covered controls: " + blocked,
    );
  }
  await snap("line");
  await click("all");
  await snap("all");
  await click("tool:2");
  assert.equal(await page.locator(".person").count(), 3);
  await click("worker:2");
  assert.match(await text("dialog"), /Kit · Cursor/);
  await click("draft");
  await click("preview:3");
  assert.match(await text("dialog"), /Cleo、Pip、Kit/);
  assert.doesNotMatch(await text("dialog"), /Flux|Rex/);
  await snap("board");
  await click("confirm:3");
  await click("get:3:Pip");
  assert.match(await text("dialog"), /Pip 已取回/);
  await click("withdraw:3");
  assert.equal(await by("get:3:Cleo").count(), 0);
  await page.locator("textarea").fill("仅 CodePal 的提案");
  await click("save");
  await click("close");
  await click("board:3");
  assert.doesNotMatch(await text("dialog"), /仅 CodePal 的提案|Kit|Pip/);
  await page.keyboard.press("Escape");
  assert.match(await text("#dock"), /待确认/);
  await snap("orbit");
  await page.keyboard.press("1");
  await click("replay");
  await page.waitForFunction(
    () => document.querySelector(".chosen")?.dataset.act === "event:1",
  );
  await page.waitForTimeout(740);
  await snap("moving");
  await page.waitForFunction(
    () => document.querySelector(".chosen")?.dataset.act === "event:3",
    null,
    { timeout: 7800 },
  );
  assert.match(await text("#dock"), /未通过/);
  await click("pause");
  await click("board:0");
  assert.match(await text("dialog"), /仅 CodePal 的提案/);
  await page.reload();
  await click("board:0");
  assert.doesNotMatch(await text("dialog"), /仅 CodePal 的提案/);
  assert.deepEqual(errors, []);
  console.log(
    "Factory OK: 5 window sizes, 9 workers, 4 project boards, replay, withdraw, reload, no network.",
  );
} finally {
  await browser.close();
}
