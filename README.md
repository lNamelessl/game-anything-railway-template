# Game-Anything Studio — self-hosted learning-game hub + AI game builder

One service. Zero required setup. Play 16 MIT-licensed learning games immediately, then paste your
own DeepSeek API key and describe any topic — an AI coding agent designs, builds and play-tests a
brand-new browser game that lands in your catalogue.

[![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/deploy/game-anything-studio)

**After deploying (5 steps):**

1. Open the service URL — the studio page appears, and the catalogue is at `/hub/`.
2. Click **Play the games** and open any of the 16 launch games (bridge physics, circuits, genetics,
   music theory, orbital mechanics, pharmacy dosing, triage…). No key, no login.
3. Build your own: create a key at [platform.deepseek.com → API keys](https://platform.deepseek.com/api_keys),
   add it as the `DEEPSEEK_API_KEY` variable on the service (Railway redeploys automatically), then
   type a topic on the studio page, e.g. "How do vaccines work?".
4. Watch the build progress on the page (it polls every 8 seconds). When it finishes, the new game
   appears in the catalogue — play it at `/hub/` or directly at `/play/your-game/game/index.html`.
5. Take the games with you: generated games are plain static files on the volume at
   `/data/games/your-game/game/` — download them with `railway volume` or copy them over
   `railway ssh` and host them anywhere.

**What is Game-Anything?** [Game-Anything](https://github.com/HKUDS/Game-Anything) by HKUDS (the
LightRAG lab, MIT license) turns any learning goal into a playable browser game with an AI coding
agent: Phaser/Three.js games, automated playtesting, style packs and a Gymnasium agent API. This
template pins the exact upstream commit (`3dbe74e`, npm `game-anything@0.1.3`) that ships the 16
launch games, and runs the whole studio in one container on Railway.

**Guided, never crashed.** Without `DEEPSEEK_API_KEY` the studio runs in play-only mode: the builder
page states the exact next action (with the source URL), the service stays healthy, and setting the
variable unlocks the builder automatically. Builds are bounded (turn, per-turn and wall-clock caps)
and interrupted builds can be resumed.

**Credential sourcing**

| Value | Where you get it | Where it lands |
|---|---|---|
| `DEEPSEEK_API_KEY` (optional) | [platform.deepseek.com](https://platform.deepseek.com/api_keys) → API keys → Create — billed to YOUR DeepSeek account | Railway Variables tab on the service (auto-redeploys) |
| Nothing else | Play mode needs no credentials at all | — |

**Honest limits (measured on Railway, see repo for method)**

| Item | Measured |
|---|---|
| Image size | ~1.3 GB compressed layers (Playwright base image 920 MB measured from MCR + the baked games and toolchain) — large image, fast deploys after layer caching |
| Cold build time | ~2–4 min on a shared builder (measured 1m47s with the base layer warm; a fresh builder adds the base pull; builder queue time is separate) |
| Idle memory | ~120 MB RSS (Node + in-image Chromium launched on demand for checks) — a 1 GB plan is comfortable |
| Per-game build cost | Small games are typically USD 0.05–0.30 at DeepSeek list prices (estimate; bounded by the turn cap — the repo records the one live measured build) |
| Upstream status | Beta and fast-moving (near-daily upstream commits at publication). This template pins one verified commit; updates arrive as normal template updates / redeploys |
| Media generation | Optional upstream image/video/3D providers are NOT wired into this template (they need their own provider keys) — games build with code-generated art |
| Serving model | All games share your one Railway domain (`/play/…` paths). Games keep working fully offline in the browser once loaded |

**Security notes:** your DeepSeek key lives only in Railway variables and is never logged; games are
served with a strict Content-Security-Policy from the upstream toolchain; the health check is an
unauthenticated dotless route. Game-Anything is MIT; attribution ships in the image (served at
`/notices`).

# Deploy and Host

## About Hosting

This template deploys a single web service built from the pinned Playwright container image, with
one persistent volume. The image bakes the Game-Anything toolchain, the DeepSeek Harness CLI and the
16 launch games, so play mode works out of the box with zero configuration. The app binds the
platform-injected port on all interfaces, derives its public URLs from the request host, and runs as
a non-root user with a volume prepared at boot. The volume holds generated games, builder state and
the dsh profile home — nothing the image needs is mounted over.

## Why Deploy

- **Private hub for a class, team or family** — your own catalogue at your own domain, unlike the
  shared public GameHub.
- **Games you own** — every generated game is a directory of static files on your volume; export
  them and host them anywhere.
- **One-click builder** — describe a learning topic in a form instead of running a CLI agent loop by
  hand; caps and resumability make unattended building safe.
- **Zero-friction start** — no key, no prompts, no database: the 16 games are playable the moment the
  deploy finishes.

## Common Use Cases

- A teacher stands up a class hub where students play curriculum games and the teacher builds new
  ones per lesson.
- A parent hosts a private game library for kids, with new games generated from homework topics.
- A trainer turns onboarding topics (safety, compliance, product knowledge) into playable drills.
- A researcher or hobbyist explores the Game-Anything Gymnasium agent API from a self-hosted base.

## Dependencies for

### Deployment Dependencies

The Dockerfile pins `mcr.microsoft.com/playwright:v1.65.1-jammy` by digest, fetches the pinned
`HKUDS/Game-Anything` commit at build time, installs the toolchain with `npm ci` and
`@deepseek-ai/dsh@0.3.0-rc.2` globally. At runtime: Node 26 (shipped by the base image), the injected
`PORT`, and a Railway volume mounted at `/data`. No database, no external services. Building games
requires `DEEPSEEK_API_KEY` (your own DeepSeek account); playing does not.
