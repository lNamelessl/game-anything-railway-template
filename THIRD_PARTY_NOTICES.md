# Third-party notices — Game-Anything Studio

This Railway template (repo `lNamelessl/game-anything-railway-template`) is a self-hosted deployment
of **Game-Anything** by HKUDS, shipped as-is: the upstream hub, the 16 launch games and the upstream
toolchain/harness baked into the container image from the pinned upstream commit below, plus a thin
Railway serving layer (MIT, by the template author: `app/server.js`, `app/entrypoint.sh`,
`app/patched/play.mjs`, `app/provider-config.js`). The 16 launch games are MIT-licensed work of the
Game-Anything team (HKUDS).

The complete upstream attribution file (all game assets, fonts, libraries — three.js, Phaser,
Kenney packs, etc.) ships inside the image and is served by the running app at **`/notices`**;
it is also available upstream: `HKUDS/Game-Anything` → `THIRD_PARTY_NOTICES.md`.

## Pinned components

| Component | Version / pin | License |
|---|---|---|
| Game-Anything (HKUDS) | commit `3dbe74e123ef098bf1432663f481e754749e1d5e` (npm `game-anything@0.1.3`, 2026-12-14) | MIT |
| Launch games (16, baked) | v0.1.1 each — see table below | MIT |
| `@deepseek-ai/dsh` (DeepSeek Harness CLI) | `0.3.0-rc.2` | MIT |
| `@anthropic-ai/claude-code` (Claude Code CLI) | `2.1.346` | Anthropic proprietary — Commercial Terms of Service, https://www.anthropic.com/legal/commercial-terms (installed from npm; not open source) |
| `mcr.microsoft.com/playwright` base image | `v1.65.1-jammy` (digest `sha256:6432732f92…`) | Apache-2.0 (Playwright), Ubuntu, Node.js |
| Node.js | 26.x (shipped by the base image) | MIT |

## Claude Code CLI — Anthropic proprietary software

`@anthropic-ai/claude-code@2.1.346` is installed from the public npm registry at image build time.
Its license reads "SEE LICENSE IN README.md": use is governed by Anthropic's Commercial Terms of
Service (https://www.anthropic.com/legal/commercial-terms) and Privacy Policy; the CLI reports
usage data as described there. It is not redistributed here — it is fetched from npm when the image
is built. If you point it at another Anthropic-compatible provider (e.g. DeepSeek), that provider's
terms apply to its API.

## Game-Anything — MIT

Copyright © 2026 HKUDS. https://github.com/HKUDS/Game-Anything

> The MIT License — Permission is hereby granted, free of charge, to any person obtaining a copy of
> this software and associated documentation files (the "Software"), to deal in the Software without
> restriction, including without limitation the rights to use, copy, modify, merge, publish,
> distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
> Software is furnished to do so, subject to the following conditions: the above copyright notice
> and this permission notice shall be included in all copies or substantial portions of the Software.
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
> NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
> NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
> DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## DeepSeek Harness (`dsh`) — MIT

Copyright © 2025-2026 DeepSeek. https://github.com/deepseek-ai/deepseek-harness (package `@deepseek-ai/dsh`).
Distributed under the MIT License; the full license text ships with the package (`npm view @deepseek-ai/dsh license`).

## The 16 launch games (baked at the pinned commit)

All © 2026 Game-Anything Team (HKUDS), MIT, licensed under the same Game-Anything MIT terms above.
Credits are shown in the in-app catalogue. Pinned versions:

| id | Title | Version | Genre |
|---|---|---|---|
| bridge | Truss Me! | 0.1.1 | bridge-building physics puzzle |
| circuits | Light the Town | 0.1.1 | wiring puzzle / town management |
| ecology | Ten Winters | 0.1.1 | turn-based ecosystem management |
| genetics | What Will Bloom | 0.1.1 | breeding sim |
| glider | Glide Home | 0.1.1 | cross-country soaring race |
| hanzi | Piece by Piece | 0.1.1 | order-rush shop sim |
| harmony | Street Band | 0.1.1 | rhythm |
| monetary | Twelve Months at the Bank | 0.1.1 | central-bank management sim |
| objection | 异议！ | 0.1.1 | courtroom reaction game |
| orbit | Space Courier | 0.1.1 | orbital delivery puzzle |
| pharma | Auntie Chen's Pills | 0.1.1 | turn-based ward management |
| reaction | Not One Atom | 0.1.1 | turn-based shop management |
| sorter | Big-O Warehouse | 0.1.1 | roguelite deckbuilder |
| traffic | Green Wave | 0.1.1 | traffic management sim |
| triage | Who's Next | 0.1.1 | front-desk triage management |
| weather | Tomorrow's Sky | 0.1.1 | daily forecasting duel |

## The Railway serving layer (this repo)

`app/` (`server.js` hub server, `entrypoint.sh`, `workspace-init.sh`, `workspace-verify.sh`,
`provider-config.js`, patched `play.mjs`) is MIT-licensed work by the template author and contains
no product UI: it serves the upstream hub and games on one public Railway domain and provisions the
upstream workspace on the volume. The patched `app/patched/play.mjs` is derived from Game-Anything's
`gamehub/play.mjs` (MIT, same terms as above) with a single change: the game-origin isolation check
additionally accepts same-origin `/play/<id>/game/…` paths so every game can be served from one
public domain.

## Update-by-redeploy

Game-Anything is a young, fast-moving project (near-daily upstream commits at the time of writing).
This template pins one exact upstream commit; **redeploying picks up template updates** (which may
re-pin a newer upstream commit). Users of this template receive the pinned, verified set above.
