#!/usr/bin/env bash
# First-boot workspace install — the upstream local flow, on the volume.
#
# Upstream's documented one-command setup is `npx --yes game-anything@latest init`
# (scripts/game-anything.mjs setup): it installs the game-anything package into the
# workspace, copies AGENTS.md / CLAUDE.md / GEMINI.md and the skill folders for every
# supported coding agent, prepares Python 3.12 + audio tools + FFmpeg via uv, and
# installs Chromium. Here it runs from the pinned checkout in the image (/opt/ga)
# into /data/workspace on the volume, as the app user. Chromium is skipped
# (GA_SKIP_BROWSER=1): the Playwright base image already ships the matching browsers
# in /ms-playwright.
set -uo pipefail

WS="${1:-/data/workspace}"
export HOME="${HOME:-/data/home/app}"
export DSH_HOME="${DSH_HOME:-/data/dsh-home}"
export GA_SKIP_BROWSER=1
STATE=/data/state
mkdir -p "$STATE" "$WS"

exec 9>"$STATE/workspace-setup.lock"
if ! flock -n 9; then
  echo "[workspace] another setup is already running; exiting"
  exit 0
fi

echo "[workspace] $(date -u +%FT%TZ) installing the Game-Anything workspace into $WS"
echo "[workspace] node $(node --version) | game-anything $(node -e "console.log(require('/opt/ga/package.json').version)" 2>/dev/null || echo '?')"
cd "$WS" || exit 1

if node /opt/ga/scripts/game-anything.mjs init "$WS"; then
  echo "[workspace] upstream setup finished"
  touch "$WS/.ga-ready"
  echo "[workspace] running in-container verification (workspace-verify.sh)"
  bash /app/workspace-verify.sh "$WS" || true
  echo "[workspace] $(date -u +%FT%TZ) workspace ready: $WS"
else
  echo "[workspace] upstream setup FAILED (will retry on next deploy; rerun: gosu app bash /app/workspace-init.sh)"
  exit 1
fi
