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
  console.log("Cursor Agent\x1b[?2004h");
  let promptReady = false;
  setTimeout(() => {
    promptReady = true;
    console.log("→ Ask anything");
  }, 350);
  let input = "";
  let dropSlash = process.env.CODEPAL_TEST_CURSOR_COLD === "1";
  process.stdin.on("data", (chunk) => {
    if (!promptReady) return;
    if (dropSlash && chunk === "/") { dropSlash = false; return; }
    if (chunk === "\x7f") { input = input.slice(0, -1); return; }
    input += chunk;
    if (input === "/") {
      console.log("→ /model [filter]       Select model (Tab to edit)");
    } else if (input === "/usage") {
      const description = process.env.CODEPAL_TEST_CURSOR_ACTIVITY === "1" ? "Show activity streaks" : "Show plan and on-demand usage";
      console.log("→ \x1b[1m/usage\x1b[0m       " + description);
    } else if (input === "/usage\r") {
      fs.appendFileSync(new URL("cursor-reads", import.meta.url), "usage\n");
      console.log("Usage • Team\nLoading usage…\nEsc to close");
      setTimeout(() => console.log([
        "Usage • Team                  Resets Jan 16",
        "Monthly plan and on-demand usage",
        "Category          Current        Usage",
        "Included          10% used       ░░",
        "  Auto             0% used       ░░",
        "  API            100% used       ██",
        "On-Demand         $0 / $30       ░░",
        "View in dashboard: cursor.com/dashboard?tab=usage",
        "Esc to close",
      ].join("\n")), 60);
    } else if (!"/usage\r".startsWith(input)) process.exit(1);
  });
} else {
  process.exitCode = 1;
}
