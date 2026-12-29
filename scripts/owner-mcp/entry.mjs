import { start } from "./service.mjs";
start().catch(() => {
  console.error("Could not start CodePal MCP. Check the project path and arguments.");
  process.exitCode = 1;
});
