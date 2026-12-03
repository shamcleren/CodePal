import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { promisify, stripVTControlCharacters } from "node:util";
import { CURSOR_QUOTA_LABELS, type AccountQuotaReading, type AccountQuotaWindow } from "../../shared/accountQuotaTypes";

const run = promisify(execFile);
const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const categories: Record<string, keyof typeof CURSOR_QUOTA_LABELS> = {
  Included: "included-total", Total: "included-total", Auto: "cursor-models", API: "other-models",
  "Cursor Models": "cursor-models", "Other Models": "other-models", Weekly: "weekly",
};

export function parseCursorUsageScreen(screen: string, now = Date.now()): AccountQuotaReading {
  const unavailable: AccountQuotaReading = { status: "unavailable", windows: [] };
  const lines = stripVTControlCharacters(screen).split(/[\r\n]+/).map((line) => line.trim()).filter(Boolean);
  // An activity heatmap, prompt text, or a partially repainted table is not an account reading.
  const headerIndex = lines.findLastIndex((line, index) => /^Usage(?:\s+[•·]\s+|\s*$)/.test(line)
    && !lines.slice(Math.max(0, index - 2), index).includes("Category"));
  const table = lines.slice(headerIndex + 1);
  const compact = table.some((line) => /^(?:Included|Total|Auto|API|Cursor Models|Other Models|Weekly):\s+\d/.test(line));
  const combinedColumns = table.findIndex((line) => /^Category\s+Current\s+Usage$/.test(line));
  const splitColumns = table.findIndex((line, index) => line === "Category" && table[index + 1] === "Current" && table[index + 2] === "Usage");
  const columns = compact
    ? table.findIndex((line) => /^(?:Included|Total|Auto|API|Cursor Models|Other Models|Weekly):/.test(line)) - 1
    : combinedColumns >= 0 ? combinedColumns : splitColumns >= 0 ? splitColumns + 2 : -1;
  const end = table.findIndex((line, index) => index > columns && /(?:Press )?Esc(?:ape)? to close\b/i.test(line));
  if (headerIndex < 0 || columns < 0 || end <= columns) return unavailable;

  const header = [lines[headerIndex], ...table.slice(0, Math.max(columns, 0) + 1)].join(" ");
  const plan = /^Usage(?:\s+[•·]\s+([a-z][a-z0-9 +.-]{0,40}?)(?:\s{2,}|\s+Resets\b|$)|\s*$)/i.exec(lines[headerIndex]);
  const separatePlan = /^[A-Z][A-Za-z0-9 +.-]{0,40}$/.exec(table[1] ?? "")?.[0];
  const planName = plan?.[1]?.trim() || (table[0] === "•" ? separatePlan : undefined);
  const date = /\bResets\s+([A-Z][a-z]{2})\s+(\d{1,2})\b/.exec(header);
  const month = date ? months.indexOf(date[1]) + 1 : 0;
  const day = Number(date?.[2]);
  const resetDay = month && day > 0 && day <= new Date(Date.UTC(2000, month, 0)).getUTCDate() ? { month, day } : undefined;
  const weekly = table.slice(0, columns).some((line) => /^Weekly plan\b/i.test(line));
  const windows = new Map<string, AccountQuotaWindow>();
  const rows = table.slice(columns + 1, end);
  for (const [index, line] of rows.entries()) {
    const row = /^(Included|Total|Auto|API|Cursor Models|Other Models|Weekly):?(?:\s+(\d+(?:\.\d+)?)%(?:\s+(used|remaining)\b)?)?(?:\s|$)/.exec(line);
    const following = row?.[2] ? undefined : /^(\d+(?:\.\d+)?)%(?:\s+(used|remaining)\b)?/.exec(rows[index + 1] ?? "");
    const amount = row?.[2] ?? following?.[1];
    const direction = row?.[3] ?? following?.[2] ?? (/^\s*(used|remaining)\b/.exec(rows[index + (row?.[2] ? 1 : 2)])?.[1]);
    if (!row || !amount || !direction || Number(amount) > 100) continue;
    const id = weekly && categories[row[1]] === "included-total" ? "weekly" : categories[row[1]];
    windows.set(id, {
      id, label: CURSOR_QUOTA_LABELS[id],
      remainingPercent: direction === "used" ? 100 - Number(amount) : Number(amount), resetDay,
    });
  }
  const ordered = Object.keys(CURSOR_QUOTA_LABELS).flatMap((id) => windows.get(id) ?? []);
  return ordered.length ? { status: "ready", windows: ordered, checkedAt: now, plan: planName } : unavailable;
}

// macOS ships Expect. Give Cursor a real terminal and submit only the recognized built-in menu item.
// Expect owns the PTY and closes it on success, timeout or cancellation. The transcript stays in memory.
const usageDialog = String.raw`
log_user 0
set timeout 30
set stty_init "rows 36 columns 112"
spawn -noecho $env(CODEPAL_CURSOR_CLI) --mode ask --trust
set cursor_pid [exp_pid]
fconfigure $spawn_id -encoding utf-8
proc finish {code} {
  global cursor_pid
  catch {exec /bin/kill -TERM $cursor_pid}
  catch {close}
  exit $code
}
trap {finish 1} {SIGTERM SIGINT SIGHUP}
match_max 131072
proc screen_until {pattern {need_input_mode 0} {modal ""}} {
  global timeout spawn_id
  set buffer ""
  expect {
    -re {(?s).+} {
      append buffer $expect_out(0,string)
      if {[string length $buffer] > 131072} {return ""}
      regsub -all {\033\[[0-?]*[ -/]*[@-~]} $buffer "" screen
      if {$modal ne "" && [regexp -- $modal $screen]} {return $screen}
      if {[regexp -- $pattern $screen] && (!$need_input_mode || [string first "\033\[?2004h" $buffer] >= 0)} {return $screen}
      exp_continue -continue_timer
    }
    timeout {return ""}
    eof {return ""}
  }
}
# Only the known non-approval action is allowed. This modal precedes the
# normal input mode. Never approve servers or retry on an unknown prompt.
set mcpDecline {(?s)MCP Server Approval Required.*\[c\][ \t]+Continue without approval.*\[q\][ \t]+Quit}
set readyPrompt {(?i)Plan, search, build anything|[→›❯>] +(?:Ask|Type|Describe|Send) +[^\r\n]+|(?:sign|log) in to cursor}
set welcome [screen_until $readyPrompt 1 $mcpDecline]
if {[regexp -- $mcpDecline $welcome]} {
  send -- "c"
  set welcome [screen_until $readyPrompt 1 $mcpDecline]
  if {[regexp -- $mcpDecline $welcome]} {finish 1}
}
if {$welcome eq ""} {finish 1}
if {[regexp -nocase {(sign|log) in to cursor} $welcome]} {finish 3}
# The prompt paints before its input handler is ready. Send one slash to open
# the picker, then wait for the selected command with its description.
after 500
send -- "/"
set timeout 3
set usagePicker {[→›❯>] +/usage[ \t]+(?:Show plan and on-demand usage|Show activity streaks)}
set picker {[→›❯>] +/[a-z][a-z0-9-]*[^\r\n]{0,48}[ \t]{2,}[[:alpha:]]}
set menu [screen_until "(?:$usagePicker)|(?:$picker)"]
if {$menu eq ""} {
  # A cold CLI can miss the first slash while attaching its input handler.
  send -- "/"
  set timeout 3
  set menu [screen_until "(?:$usagePicker)|(?:$picker)"]
  if {$menu eq ""} {finish 1}
}
after 300
set selected $menu
if {![regexp -- $usagePicker $selected]} {
  set send_slow {1 0.03}
  send -s -- "usage"
  set timeout 8
  set selected [screen_until $usagePicker]
  if {$selected eq ""} {finish 1}
}
if {![regexp {[→›❯>] +/usage[ \t]+Show plan and on-demand usage} $selected]} {finish 4}
send -- "\r"
# A loading frame can already say "Esc to close". Wait for the actual table and its closing hint.
set timeout 15
set report [screen_until {(?is)(?:Category\s+Current\s+Usage.*(?:Included|Total|Auto|API|Cursor Models|Other Models|Weekly)\s+[0-9.]+%\s+(?:used|remaining)|(?:Included|Total|Auto|API|Cursor Models|Other Models|Weekly):[ \t]+[0-9.]+%\s+(?:used|remaining)).*Esc(?:ape)? to close}]
if {$report eq ""} {finish 1}
puts -nonewline $report
finish 0
`;

export async function readCursorUsageScreen(binary: string, workspace: string, env: NodeJS.ProcessEnv, signal?: AbortSignal) {
  // --trust applies only to this dedicated CodePal directory, never the user's repository.
  await mkdir(workspace, { recursive: true, mode: 0o700 });
  const { stdout } = await run("/usr/bin/expect", ["-c", usageDialog], {
    cwd: workspace, env: { ...env, TERM: "xterm-256color", LC_ALL: "en_US.UTF-8",
      CODEPAL_CURSOR_CLI: binary, CODEPAL_CURSOR_QUOTA_LOOKUP: "1" },
    signal, timeout: 65_000, maxBuffer: 256 * 1024,
  });
  return parseCursorUsageScreen(stdout);
}
