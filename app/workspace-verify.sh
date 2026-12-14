#!/usr/bin/env bash
# In-container self-check of the installed workspace (also safe to run over ssh).
#   su - app -c 'bash /app/workspace-verify.sh'
# Prints versions, `ga doctor --require-browser` summary, and runs the ga state
# machine once on a throwaway project (ga start -> ga next) which is then removed.
set -uo pipefail

WS="${1:-/data/workspace}"
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-/ms-playwright}"
export GA_ROOT="${GA_ROOT:-/opt/ga}"
cd "$WS" || { echo "workspace missing: $WS"; exit 1; }

echo "== versions =="
echo "node:   $(node --version 2>&1 | head -1)"
echo "claude: $(claude --version 2>&1 | head -1)"
echo "dsh:    $(dsh --version 2>&1 | head -1)"
if [ -x node_modules/.bin/ga ]; then
  echo "ga:     workspace cli present (node_modules/.bin/ga)"
else
  echo "ga:     workspace cli MISSING (node_modules/.bin/ga)"
fi

echo "== ga where =="
npx --no-install ga where 2>&1 | head -3

echo "== ga doctor --require-browser =="
npx --no-install ga doctor --require-browser --json > /tmp/ga-doctor.json 2>/tmp/ga-doctor.err
echo "doctor exit: $?"
node -e '
const fs = require("fs");
try {
  const r = JSON.parse(fs.readFileSync("/tmp/ga-doctor.json", "utf8"));
  const skills = Object.fromEntries(Object.entries(r.skills || {}).map(([k, v]) => [k, Boolean(v && (v.workingEntry ?? v.ok))]));
  console.log(JSON.stringify({
    ok: r.ok,
    localPackage: r.localPackage && { ok: r.localPackage.ok, version: r.localPackage.version },
    browser: r.browser && { ok: r.browser.ok, version: r.browser.version },
    python: r.python ? { ok: r.python.ok } : undefined,
    skills,
  }));
} catch (e) { console.log("doctor json unreadable: " + e.message); }
' 2>/dev/null || head -c 400 /tmp/ga-doctor.err

echo "== skills + instructions installed =="
ls -d AGENTS.md CLAUDE.md GEMINI.md .claude/skills .agents/skills .codebuddy/skills 2>&1 | tr '\n' ' '; echo
echo "skills: $(ls .claude/skills 2>/dev/null | wc -l) in .claude/skills, $(ls .agents/skills 2>/dev/null | wc -l) in .agents/skills"

echo "== ga state machine selftest (ga start -> ga next, cleaned up) =="
rm -rf "$WS/.ga-selftest"
if npx --no-install ga start "$WS/.ga-selftest" "Sort three colored blocks into matching bins" --mode native --lang en > /tmp/ga-start.log 2>&1; then
  echo "ga start: ok"
  npx --no-install ga next "$WS/.ga-selftest" --json 2>/dev/null | node -e '
let s = ""; process.stdin.on("data", (d) => s += d).on("end", () => {
  try { const j = JSON.parse(s); console.log("ga next: current=" + j.current + " stages=" + (j.stages || []).map((x) => x.id + ":" + x.status).join(",")); }
  catch (e) { console.log("ga next output unreadable"); }
});'
else
  echo "ga start FAILED:"; tail -5 /tmp/ga-start.log
fi
rm -rf "$WS/.ga-selftest"
echo "== verify done =="
