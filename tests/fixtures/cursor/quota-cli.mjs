#!/usr/bin/env node
// A local Cursor CLI fixture. It accepts only the account check and the built-in /usage menu.
import fs from "node:fs";
import process from "node:process";
import console from "node:console";
import { setTimeout } from "node:timers";
import { URL } from "node:url";
const args = process.argv.slice(2).join(" ");
if (args === "--help") {
  console.log("Start the Cursor Agent\nCommands:\n  status|whoami [options]  View authentication status");
} else if (args === "status --format json") {
  console.log(JSON.stringify({ isAuthenticated: true }));
} else if (args === "--mode ask --trust" && process.stdin.isTTY) {
  process.stdin.setRawMode(true);
  process.stdin.setEncoding("utf8");
  let awaitingMcpDecision = process.env.CODEPAL_TEST_CURSOR_MCP_GATE === "1";
  let promptReady = false;
  function showPrompt() {
    console.log("Cursor Agent\x1b[?2004h");
    setTimeout(() => {
      promptReady = true;
      console.log("→ Ask anything");
    }, 350);
  }
  if (awaitingMcpDecision) {
    console.log("⚠ MCP Server Approval Required\n"
      + "▶ [a] Approve all servers\n"
      + "  [c] Continue without approval\n"
      + "  [q] Quit");
    setTimeout(() => { if (awaitingMcpDecision) process.exit(5); }, 4000).unref();
  } else {
    showPrompt();
  }
  let input = "";
  let dropSlash = process.env.CODEPAL_TEST_CURSOR_COLD === "1";
  const description = process.env.CODEPAL_TEST_CURSOR_ACTIVITY === "1"
    ? "Show activity streaks" : "Show plan and on-demand usage";
  const direct = process.env.CODEPAL_TEST_CURSOR_DIRECT === "1";
  function showPicker() {
    if (input === "/" && direct) {
      console.log("→ /usage                    " + description);
    } else if (input === "/") {
      console.log("→ /model [filter]       Select model (Tab to edit)");
    } else if (input === "/usage") {
      console.log("→ /usage                    " + description);
    }
  }
  process.stdin.on("data", (chunk) => {
    if (awaitingMcpDecision) {
      if (chunk !== "c") process.exit(6);
      awaitingMcpDecision = false;
      showPrompt();
      return;
    }
    if (!promptReady) return;
    if (dropSlash && chunk === "/" && input === "") { dropSlash = false; return; }
    if (chunk === "\x7f") { input = input.slice(0, -1); return; }
    input += chunk;
    if (input === "/usage\r" || (direct && input === "/\r")) {
      fs.appendFileSync(new URL("cursor-reads", import.meta.url), "usage\n");
      console.log("Usage • Team\nLoading usage…\nEsc to close");
      const layout = process.env.CODEPAL_TEST_CURSOR_LAYOUT;
      const columns = layout === "split" ? ["Category", "Current", "Usage"]
        : layout === "compact" ? [] : ["Category          Current        Usage"];
      const rows = layout === "split" ? ["Included", "10%", "used", "Auto", "0% used", "API", "100% used"]
        : layout === "compact" ? ["Included: 10% used", "Auto: 0% used", "API: 100% used"]
          : ["Included          10% used       ░░", "  Auto             0% used       ░░", "  API            100% used       ██"];
      setTimeout(() => console.log([
        "Usage • Team                  Resets Jan 16",
        "Monthly plan and on-demand usage",
        ...columns,
        ...rows,
        "On-Demand         $0 / $30       ░░",
        "View in dashboard: cursor.com/dashboard?tab=usage",
        "Esc to close",
      ].join("\n")), 60);
    } else if ("/usage\r".startsWith(input)) {
      showPicker();
    } else process.exit(1);
  });
} else {
  process.exitCode = 1;
}
