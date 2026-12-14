#!/bin/sh
# Game-Anything Studio entrypoint: prepare the volume as root, then drop to the app user.
#
# Volume layout (/data is volume-only and never shadows an image directory):
#   /data/workspace        the Game-Anything workspace (upstream `game-anything init` layout)
#   /data/home/app         app user's HOME (Claude Code settings, shell env, uv python)
#   /data/dsh-home         DeepSeek Harness home (DSH_HOME)
#   /data/state            setup logs and locks
set -eu

log() { echo "[entrypoint] $*"; }

log "preparing volume /data"
mkdir -p /data/workspace /data/home/app/.claude /data/dsh-home /data/state
chown app:app /data /data/workspace /data/home /data/home/app /data/home/app/.claude /data/dsh-home /data/state

# Optional model-provider variables -> Claude Code settings.json env block, shell exports, dsh .env.
gosu app env HOME=/data/home/app node /app/provider-config.js || log "provider-config failed (continuing)"

# The ssh shell lands as root; make root's Claude Code settings and shell see the same config as app.
mkdir -p /root/.claude
ln -sfn /data/home/app/.claude/settings.json /root/.claude/settings.json 2>/dev/null || true
for rc in /root/.profile /root/.bashrc; do
  touch "$rc"
  grep -q '/data/home/app/.ga-env' "$rc" || echo '[ -f /data/home/app/.ga-env ] && . /data/home/app/.ga-env' >> "$rc"
done

# First boot: install the upstream workspace on the volume (background so /healthz answers at once).
if [ ! -f /data/workspace/.ga-ready ]; then
  log "first boot: installing the Game-Anything workspace in /data/workspace (background; log: /data/state/workspace-setup.log)"
  gosu app env HOME=/data/home/app DSH_HOME=/data/dsh-home bash /app/workspace-init.sh >> /data/state/workspace-setup.log 2>&1 &
fi

log "starting as app user (uid $(id -u app))"
exec gosu app "$@"
