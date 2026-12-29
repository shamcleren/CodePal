#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
fixture=$(mktemp -d "$PWD/out/test.XXXXXX")
sqlite3 "$fixture/history.sqlite" <<'SQL'
CREATE TABLE sessions(id,project_name,project_path,status,tool,updated_at,has_pending_actions);
CREATE TABLE quota_samples(provider,window_id,label,remaining_percent,sampled_at,reset_at);
INSERT INTO sessions VALUES("s0","Fixture","/fixture","running","codex",unixepoch()*1000,0);
INSERT INTO quota_samples VALUES("codex","5h","5h",37,unixepoch()*1000,(unixepoch()+7200)*1000);
SQL
before=$(shasum "$fixture/history.sqlite")
CODEPAL_USER_DATA_DIR="$fixture" "dist/CodePal World.app/Contents/MacOS/Foundry" --smoke-test
test "$before" = "$(shasum "$fixture/history.sqlite")"
