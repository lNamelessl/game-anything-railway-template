#!/bin/sh
# Game-Anything Studio entrypoint: prepare the volume as root, then drop to the app user.
# The volume mounts root-owned and must not shadow an image directory: /data is volume-only.
set -eu

log() { echo "[entrypoint] $*"; }

log "preparing volume /data"
mkdir -p /data/games /data/state /data/dsh-home
chown -R app:app /data 2>/dev/null || true

log "starting as app user (uid $(id -u app))"
exec su-exec app "$@"
