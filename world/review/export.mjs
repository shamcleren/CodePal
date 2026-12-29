import { chromium } from "playwright";
import { strict as assert } from "node:assert";
import { readFile, writeFile, copyFile, mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";
import process from "node:process";

const name = "CodePal-Foundry-R03",
  dir = resolve("dist", name);
await mkdir("out", { recursive: true });
await mkdir(dir + "/images", { recursive: true });
const images = [
  "overview",
  "worker",
  "product",
  "handoff",
  "build",
  "civic",
  "power",
  "polar",
];
for (const key of images)
  await copyFile("dist/" + key + ".png", dir + "/images/" + key + ".png");
for (const file of ["index.html", "feedback.md"])
  await copyFile("review/" + file, dir + "/" + file);
await copyFile("dist/preview.html", dir + "/play.html");
const licenses = await Promise.all(
  ["three", "lucide"].map(
    async (lib) =>
      lib + "\n" + (await readFile("node_modules/" + lib + "/LICENSE", "utf8")),
  ),
);
await writeFile(
  dir + "/LICENSES.txt",
  licenses.join("\n") + "\nCodePal\n" + (await readFile("../LICENSE", "utf8")),
);
await writeFile(
  dir + "/README.txt",
  "CodePal 2.0 · 钢铁港装配城邦　R03\n\n请完整解压到本地，双击 index.html。建议使用桌面版 Chrome 或 Safari。\n\n想直接试玩可打开 play.html，支持 WebGL 2 的浏览器即可。刷新页面将重置演练。\n无法运行 3D 时，可使用 Design.pdf 和 images 目录中的 8 张截图。\n评审页底部可以填写并下载 R03 反馈，也可编辑 feedback.md 后自行发回。\n\n本包只有模拟数据，无需联网、安装客户端或登录。\n",
);
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1400, height: 1000 },
    locale: "zh-CN",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.route(/^https?:/, (route) => {
    errors.push(route.request().url());
    return route.abort();
  });
  await page.goto(pathToFileURL(dir + "/index.html").href);
  assert.equal(await page.locator("img").count(), 8);
  assert.ok(
    await page
      .locator("img")
      .evaluateAll((nodes) =>
        nodes.every((i) => i.complete && i.naturalWidth > 0),
      ),
  );
  await page.emulateMedia({ media: "print" });
  const check = await page.locator(".page").evaluateAll((pages) =>
    pages.map((p) => {
      const inner = p.querySelector(".inner");
      const last = inner.querySelector("footer");
      const rest = [...inner.children].filter((el) => el !== last);
      return Math.round(
        last.getBoundingClientRect().top -
          Math.max(...rest.map((el) => el.getBoundingClientRect().bottom)),
      );
    }),
  );
  process.stdout.write("Footer clearance " + check.join(", ") + "\n");
  assert.ok(check.every((space) => space > 0));
  await page.pdf({
    path: dir + "/Design.pdf",
    preferCSSPageSize: true,
    printBackground: true,
    tagged: true,
  });
  await page.emulateMedia({ media: "screen" });
  for (const i of [0, 2, 3, 4, 5, 7])
    await page
      .locator(".page")
      .nth(i)
      .screenshot({ path: "out/slide-" + (i + 1) + ".png" });
  await page.locator("textarea").nth(2).fill("仅用于 R03 自测");
  const downloading = page.waitForEvent("download", { timeout: 5000 });
  await page.locator("#download").click();
  const download = await downloading;
  assert.match(await readFile(await download.path(), "utf8"), /仅用于 R03 自测/);

  // Verify standalone review play.html resets cleanly and isolates local snapshot mode
  await page.goto(pathToFileURL(dir + "/play.html").href);
  const act = (id) =>
    page
      .locator('[data-act="' + id + '"]:visible')
      .first()
      .click({ timeout: 5000 });
  await page.locator('#bar [data-act="openBoard:CodePal"]').click();
  await act("publish:CodePal:0");
  await act("archive:CodePal:0");
  assert.equal(await page.locator(".ticket.shared").count(), 2);
  await page.locator('#bar [data-act="mode:build"]').click();
  await act("civicPlot:2");
  await act("buildCivic:2:skills");
  assert.match(await page.locator("aside header").innerText(), /技能塔/);
  await page.reload();
  await page.locator('#bar [data-act="openBoard:CodePal"]').click();
  assert.equal(await page.locator(".ticket.shared").count(), 1);
  await act("source");
  assert.equal(await page.locator('[data-act="local"]').count(), 0);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
const contents = [
  "README.txt",
  "index.html",
  "play.html",
  "Design.pdf",
  "feedback.md",
  "LICENSES.txt",
  ...images.map((k) => "images/" + k + ".png"),
];
for (const filename of contents) {
  const body = await readFile(dir + "/" + filename);
  assert.doesNotMatch(
    body.toString("latin1"),
    /\/Users\/|file:\/\/\/|CODEPAL_USER_DATA_DIR|sourceMappingURL/,
  );
}
execFileSync(
  "zip",
  [
    "-X",
    "-q",
    "-FS",
    name + ".zip",
    ...contents.map((file) => name + "/" + file),
  ],
  { cwd: "dist" },
);
process.stdout.write("Offline R03 review pack OK\n");
