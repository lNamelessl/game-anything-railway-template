# Game-Anything Studio — self-hosted Game-Anything hub + AI game builder.
#
# Pins (recorded in README and THIRD_PARTY_NOTICES.md):
#   upstream HKUDS/Game-Anything commit 3dbe74e123ef098bf1432663f481e754749e1d5e
#     (= npm game-anything@0.1.3, "Prepare game-anything 0.1.3 for the first public npm release")
#   @deepseek-ai/dsh 0.3.0-rc.2
#   base image mcr.microsoft.com/playwright:v1.65.1-jammy (amd64 index digest)
FROM mcr.microsoft.com/playwright:v1.65.1-jammy@sha256:6432732f927534b06dd1d25f88cd354d03951010001a9083487d88a233628dba

ARG GA_COMMIT=3dbe74e123ef098bf1432663f481e754749e1d5e
ARG DSH_VERSION=0.3.0-rc.2

ENV DEBIAN_FRONTEND=noninteractive \
    GA_ROOT=/opt/ga \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

RUN node --version && npm --version && \
    apt-get update && \
    apt-get install -y --no-install-recommends curl gosu tzdata ca-certificates && \
    rm -rf /var/lib/apt/lists/* && \
    groupadd -g 10001 app && useradd -u 10001 -g app -m -d /home/app app

# Fetch the pinned upstream source. The npm package alone cannot build or serve the
# hub (no games/, no catalog.config.json, imports missing .github/verify-games.mjs),
# so the launch games + harness are baked from the pinned commit.
RUN set -eux; \
    TOP="Game-Anything-${GA_COMMIT}"; \
    curl -fsSL "https://codeload.github.com/HKUDS/Game-Anything/tar.gz/${GA_COMMIT}" -o /tmp/ga.tgz; \
    mkdir -p "${GA_ROOT}"; \
    tar -xzf /tmp/ga.tgz -C "${GA_ROOT}" --strip-components=1 \
      "${TOP}/games" "${TOP}/gamehub" "${TOP}/harness" "${TOP}/modes" "${TOP}/mod-releases" \
      "${TOP}/package.json" "${TOP}/npm-shrinkwrap.json" "${TOP}/LICENSE" \
      "${TOP}/THIRD_PARTY_NOTICES.md" "${TOP}/CHANGELOG.md" "${TOP}/site.json"; \
    rm /tmp/ga.tgz; \
    echo "upstream pinned at commit ${GA_COMMIT}"

# Toolchain: ga CLI dependencies + the DeepSeek harness CLI.
# --allow-scripts is required for dsh's native deps (node-pty/koffi/protobufjs install scripts
# are blocked by npm 11's default policy and dsh needs the built binaries at runtime).
RUN cd "${GA_ROOT}" && npm ci --no-audit --no-fund && \
    npm install -g @deepseek-ai/dsh@"${DSH_VERSION}" --no-audit --no-fund \
      --allow-scripts=@deepseek-ai/dsh-subprocess-local,koffi,node-pty,protobufjs && \
    dsh --version && \
    dsh --profile headless --help >/dev/null 2>&1 || true && \
    node "${GA_ROOT}/harness/cli/ga.mjs" --help >/dev/null && \
    echo "toolchain ready"

# App (server, builder loop, studio UI, patched play page).
COPY app/ /app/
RUN chmod +x /app/entrypoint.sh

ENV NODE_ENV=production \
    GA_ROOT=/opt/ga \
    DATA_DIR=/data \
    GA_HUB_REPO=https://github.com/HKUDS/Game-Anything \
    HOME=/data/state \
    XDG_STATE_HOME=/data/state/.local/state \
    DSH_HOME=/data/dsh-home

WORKDIR /app
EXPOSE 8080
ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["node", "/app/server.js"]
