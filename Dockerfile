# Game-Anything Studio — the upstream Game-Anything repo on Railway, as-is.
#
# Pins (recorded in README and THIRD_PARTY_NOTICES.md):
#   upstream HKUDS/Game-Anything commit 3dbe74e123ef098bf1432663f481e754749e1d5e
#     (= npm game-anything@0.1.3, "Prepare game-anything 0.1.3 for the first public npm release")
#   @deepseek-ai/dsh 0.3.0-rc.2
#   @anthropic-ai/claude-code 2.1.346
#   base image mcr.microsoft.com/playwright:v1.65.1-jammy (amd64 index digest)
FROM mcr.microsoft.com/playwright:v1.65.1-jammy@sha256:6432732f927534b06dd1d25f88cd354d03951010001a9083487d88a233628dba

ARG GA_COMMIT=3dbe74e123ef098bf1432663f481e754749e1d5e
ARG DSH_VERSION=0.3.0-rc.2
ARG CLAUDE_VERSION=2.1.346

ENV DEBIAN_FRONTEND=noninteractive \
    GA_ROOT=/opt/ga \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

RUN node --version && npm --version && \
    apt-get update && \
    apt-get install -y --no-install-recommends curl gosu tzdata ca-certificates && \
    rm -rf /var/lib/apt/lists/* && \
    groupadd -g 10001 app && useradd -u 10001 -g app -d /data/home/app -s /bin/bash app

# Fetch the pinned upstream source. The npm package alone cannot build or serve the
# hub (no games/, no catalog.config.json, imports missing .github/verify-games.mjs),
# so the launch games + harness are baked from the pinned commit.
RUN set -eux; \
    TOP="Game-Anything-${GA_COMMIT}"; \
    curl -fsSL "https://codeload.github.com/HKUDS/Game-Anything/tar.gz/${GA_COMMIT}" -o /tmp/ga.tgz; \
    mkdir -p "${GA_ROOT}"; \
    tar -xzf /tmp/ga.tgz -C "${GA_ROOT}" --strip-components=1 \
      "${TOP}/games" "${TOP}/gamehub" "${TOP}/harness" "${TOP}/modes" "${TOP}/mod-releases" \
      "${TOP}/integrations" "${TOP}/scripts" "${TOP}/package.json" "${TOP}/npm-shrinkwrap.json" \
      "${TOP}/LICENSE" "${TOP}/THIRD_PARTY_NOTICES.md" "${TOP}/CHANGELOG.md" "${TOP}/site.json"; \
    rm /tmp/ga.tgz; \
    ln -sf "${GA_ROOT}/harness/cli/ga.mjs" /usr/local/bin/ga; \
    ln -sf "${GA_ROOT}/scripts/game-anything.mjs" /usr/local/bin/game-anything; \
    echo "upstream pinned at commit ${GA_COMMIT}"

# Toolchain: ga CLI dependencies + the two coding-agent hosts.
# --allow-scripts is required because npm 11 blocks install scripts by default:
#   dsh needs node-pty/koffi/protobufjs native builds;
#   @anthropic-ai/claude-code's postinstall copies the platform native binary into bin/claude.
RUN cd "${GA_ROOT}" && npm ci --no-audit --no-fund && \
    npm install -g @deepseek-ai/dsh@"${DSH_VERSION}" --no-audit --no-fund \
      --allow-scripts=@deepseek-ai/dsh-subprocess-local,koffi,node-pty,protobufjs && \
    npm install -g @anthropic-ai/claude-code@"${CLAUDE_VERSION}" --no-audit --no-fund \
      --allow-scripts=@anthropic-ai/claude-code && \
    echo "dsh: $(dsh --version)" && \
    echo "claude: $(claude --version)" && \
    node "${GA_ROOT}/harness/cli/ga.mjs" --help >/dev/null && \
    echo "toolchain ready"

# Railway infrastructure only: hub server, volume entrypoint, patched play page, provider config.
COPY app/ /app/
RUN chmod +x /app/entrypoint.sh /app/workspace-init.sh /app/workspace-verify.sh

ENV NODE_ENV=production \
    GA_ROOT=/opt/ga \
    DATA_DIR=/data \
    GA_HUB_REPO=https://github.com/HKUDS/Game-Anything \
    HOME=/data/home/app \
    XDG_STATE_HOME=/data/home/app/.local/state \
    DSH_HOME=/data/dsh-home

WORKDIR /app
EXPOSE 8080
ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["node", "/app/server.js"]
