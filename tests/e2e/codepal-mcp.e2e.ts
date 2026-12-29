import { expect, test } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse } from "smol-toml";
import { seedOwner } from "../../src/testSupport/ownerFixture";
import { startActionResponseCollector } from "./helpers/actionResponseServer";
import { launchCodePal } from "./helpers/launchCodePal";
import { canListen } from "./helpers/probeNetwork";

test("connects a scoped MCP from Settings, calls the shipped executable and disconnects",async()=>{
  if (!(await canListen())) test.skip();
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(),"CodePal MCP "));
  seedOwner(path.join(homeDir,"Library","Application Support","Orca"),Date.now());
  const collector = await startActionResponseCollector();
  const codepal = await launchCodePal({homeDir,actionResponseTarget:collector.responseTarget,
    packagedExecutable:process.env.CODEPAL_MCP_PACKAGED});
  try {
    const page = await codepal.app.firstWindow();
    for (const locale of ["zh-CN","en"] as const) {
      const zh=locale==="zh-CN";
      await page.evaluate(locale=>window.codepal.updateAppSettings({locale,display:{theme:locale==="en"?"paper-ops":"graphite-ops"}}),locale);
      await page.reload();
      await page.setViewportSize({width:zh?1100:750,height:800});
      await page.locator(".owner-row").first().waitFor();
      await page.locator(".app-settings-trigger").click();
      await page.locator(".settings-nav").getByRole("button",{name:/Agent Integrations|Agent 接入/}).click();
      const panel = page.locator(".owner-mcp");
      await panel.locator("select").selectOption("/projects/Hourwing");
      if (process.env.CODEPAL_MCP_SHOTS) await page.screenshot({path:path.join(process.env.CODEPAL_MCP_SHOTS,locale+"-connect.png")});
      if (zh) await panel.getByRole("checkbox").check();
      for(const client of ["codex","claude","cursor"]) {
        const row = panel.locator('[data-client="'+client+'"]');
        await row.getByRole("button",{name:/^Connect$|一键接入/}).click();
        await expect(row).toContainText(/已配置|Configured/);
      }
      expect(await panel.evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
      if (process.env.CODEPAL_MCP_SHOTS) await page.screenshot({path:path.join(process.env.CODEPAL_MCP_SHOTS,locale+".png")});
      const cursor=JSON.parse(await fs.readFile(path.join(homeDir,".cursor","mcp.json"),"utf8")).mcpServers["codepal-owner"];
      const claude=JSON.parse(await fs.readFile(path.join(homeDir,".claude.json"),"utf8")).mcpServers["codepal-owner"];
      const codex=parse(await fs.readFile(path.join(homeDir,".codex","config.toml"),"utf8")).mcp_servers;
      expect(codex).toEqual({"codepal-owner":cursor});
      expect(claude).toEqual(cursor);
      const mcp=new Client({name:"e2e",version:"1"});
      try {
        await mcp.connect(new StdioClientTransport({...cursor,cwd:homeDir,env:{...cursor.env,HOME:homeDir}}));
        expect((await mcp.listTools()).tools).toHaveLength(4);
        const reply=await mcp.callTool({name:"codepal_handoff",arguments:{item:2}});
        expect(reply.isError).toBeFalsy();
        const result=JSON.parse((reply.content as {text:string}[])[0].text);
        expect(result.notesIncluded).toBe(zh);
        expect(result.lastWait.text).toBe(zh?"Waiting on #1":undefined);
      } finally {await mcp.close();}
      for(const client of ["codex","claude","cursor"]) {
        const row=panel.locator('[data-client="'+client+'"]');
        await row.getByRole("button",{name:/^Disconnect$|断开/}).click();
        await expect(row.getByRole("button",{name:/^Connect$|一键接入/})).toBeEnabled();
      }
      await page.keyboard.press("Escape");
    }
  } finally {
    await codepal.close();
    await collector.close();
    await fs.rm(homeDir,{recursive:true,force:true});
  }
});
