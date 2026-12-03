#!/usr/bin/env bash
# Keeps the team's Claude skills (abdallah-skills) on the latest version.
# Runs from the SessionStart hook in .claude/settings.json, at most once a day per clone,
# and never blocks or fails a session: any problem is printed and skipped.
# Run it by hand with --force to update now (docs/CONVENTIONS.md → Claude Code setup).
set -u

MARKETPLACE="abdallah-hatem"
PLUGIN="abdallah-skills@${MARKETPLACE}"

git_dir=$(git rev-parse --git-common-dir 2>/dev/null) || exit 0
stamp="${git_dir}/skills-updated-on"
today=$(date +%Y-%m-%d)

if [ "${1:-}" != "--force" ] && [ "$(cat "$stamp" 2>/dev/null)" = "$today" ]; then
  exit 0
fi

claude_bin=$(command -v claude 2>/dev/null || true)
if [ -z "$claude_bin" ]; then
  # The desktop app ships its own CLI; use the newest one if `claude` isn't on PATH.
  claude_bin=$(ls -d "$HOME/Library/Application Support/Claude/claude-code"/*/*/claude.app/Contents/MacOS/claude 2>/dev/null | tail -1)
fi
if [ -z "$claude_bin" ] || [ ! -x "$claude_bin" ]; then
  echo "skills: claude CLI not found, skipped the daily skills update"
  exit 0
fi

project_version() {
  "$claude_bin" plugin list --json 2>/dev/null | node -e '
    let s = ""; process.stdin.on("data", d => (s += d)).on("end", () => {
      try {
        const p = JSON.parse(s).find(x => x.id === process.argv[1] && x.scope === "project");
        process.stdout.write(p ? p.version : "");
      } catch {}
    });' "$PLUGIN" 2>/dev/null
}

before=$(project_version)

if ! "$claude_bin" plugin marketplace update "$MARKETPLACE" >/dev/null 2>&1; then
  echo "skills: couldn't refresh the ${MARKETPLACE} marketplace (offline?), will retry next session"
  exit 0
fi
if ! "$claude_bin" plugin update "$PLUGIN" --scope project -y >/dev/null 2>&1; then
  echo "skills: update of ${PLUGIN} failed, will retry next session"
  exit 0
fi

after=$(project_version)
echo "$today" > "$stamp"

if [ -n "$after" ] && [ "$before" != "$after" ]; then
  echo "skills: updated ${PLUGIN} ${before:-?} → ${after}; run /reload-plugins or start a new session to use it"
fi
exit 0
