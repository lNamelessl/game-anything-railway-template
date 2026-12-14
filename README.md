# Game-Anything Studio — the Game-Anything hub + toolchain, self-hosted on Railway

One click deploys the upstream **Game-Anything** project: the GameHub lobby with its 16 launch
games working out of the box (zero prompts, zero setup), plus the upstream toolchain (`ga` CLI +
skills) and two coding-agent harnesses — **Claude Code** and **DeepSeek Harness (`dsh`)** — in the
container. SSH in and build a new learning game from a one-line topic exactly as you would on
your laptop.

[![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/deploy/game-anything-studio)

**Pinned in the image:** upstream `HKUDS/Game-Anything` commit `3dbe74e` (= npm
`game-anything@0.1.3`, 2026-12-14) with the 16 launch games (v0.1.1 each, MIT) · Claude Code CLI
`2.1.346` · DeepSeek Harness `dsh@0.3.0-rc.2` · Node 26.13.1 on the Playwright base image
`mcr.microsoft.com/playwright:v1.65.1-jammy` (by digest). Game-Anything is a young beta project —
this template pins one verified commit; updates arrive as template updates / redeploys.

**After deploying (5 steps):**

1. **Play.** Open the service URL — it redirects to the GameHub lobby at `/hub/` with the 16
   launch games (bridge physics, circuits, ecology, genetics, gliding, hanzi, harmony, central
   banking, courtroom objection, orbital mechanics, pharmacology, stoichiometry, sorting, traffic
   signals, ER triage, forecasting). No key, no login.
2. **SSH in.** One-time: `railway ssh keys add` registers your SSH key with Railway (guide:
   https://docs.railway.com/guides/ssh). Then `railway ssh -s web`, then `cd /data/workspace` —
   the upstream workspace on the volume, with `AGENTS.md`, `CLAUDE.md`, `.claude/skills`,
   `.agents/skills` and `npx --no-install ga` already installed (first boot runs upstream's
   `game-anything init`; it takes a minute or two).
3. **Point Claude Code at DeepSeek** (the provider used for testing). Easiest: add your
   `DEEPSEEK_API_KEY` as a Railway variable on the service and redeploy — on boot the container
   writes Claude Code's `~/.claude/settings.json` env block, the ssh shell exports and `dsh`'s
   `.env` for DeepSeek automatically. Or export them yourself in the shell:

   ```sh
   export DEEPSEEK_API_KEY=sk-...
   export ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic
   export ANTHROPIC_AUTH_TOKEN="$DEEPSEEK_API_KEY"
   export ANTHROPIC_MODEL='deepseek-flash[1m]'
   export ANTHROPIC_DEFAULT_OPUS_MODEL='deepseek-flash[1m]'
   export ANTHROPIC_DEFAULT_SONNET_MODEL='deepseek-flash[1m]'
   export ANTHROPIC_DEFAULT_HAIKU_MODEL=deepseek-flash
   export CLAUDE_CODE_SUBAGENT_MODEL=deepseek-flash
   export CLAUDE_CODE_EFFORT_LEVEL=max
   export CLAUDE_CODE_AUTO_COMPACT_WINDOW=786432
   ```

   Any Anthropic-compatible endpoint works the same way (set `ANTHROPIC_BASE_URL`,
   `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_MODEL`); `claude auth login` uses Anthropic's own account if
   you prefer. `dsh` reads `DEEPSEEK_API_KEY` directly.
4. **Build a game — the upstream flow, server-side.** In `/data/workspace`:

   ```sh
   npx --no-install ga start harbor "Get the ferry home before low tide" --mode native
   claude -p --dangerously-skip-permissions "Read AGENTS.md. Follow the current step from npx --no-install ga next harbor and build the game with the ga-start flow."
   npx --no-install ga next harbor
   ```

   Or interactively: run `claude` in `/data/workspace` and say "Use ga-start to make a game about
   tides." Guided mode: `--mode guided` (see upstream's README/HOSTS guide). DeepSeek Harness
   instead of Claude Code: `dsh --profile headless "task"`, or `claude` can be swapped for any
   coding-agent CLI in `hosts.json` that you install yourself.
5. **Play & take your game with you.** Finished games are ordinary folders in `/data/workspace`
   (`game/index.html` + assets). A workspace game that has a `ga.json` joins the hub catalogue
   automatically — reload `/hub/` (it is also served at `/play/GAME_ID/game/index.html`).
   Download it over ssh (tar + scp) or `railway volume`; it is plain static files you can host
   anywhere.

**Model providers & harnesses**

| Harness | Command | Provider config |
|---|---|---|
| Claude Code (primary) | `claude` / `claude -p "prompt"` | Anthropic-compatible: `ANTHROPIC_BASE_URL` + `ANTHROPIC_AUTH_TOKEN` + model vars (DeepSeek: see step 3). Also usable by `ga session --run --host claude` |
| DeepSeek Harness | `dsh --profile headless "task"` | `DEEPSEEK_API_KEY` (env, or `$DSH_HOME/.env`, written on boot when the variable is set) |

**Credential sourcing**

| Value | Where you get it | Where it lands |
|---|---|---|
| `DEEPSEEK_API_KEY` (optional) | https://platform.deepseek.com — API keys — billed to YOUR DeepSeek account | Railway Variables tab (auto-configures Claude Code settings, shell exports and `dsh` `.env` on boot) or `export` in the ssh shell |
| Anthropic account (optional) | your claude.ai account | `claude auth login` in the ssh shell |
| Nothing | Play mode needs no credentials at all | — |

**Honest limits (measured on Railway)**

| Item | Measured |
|---|---|
| Image size | ~1.5 GB compressed (Playwright base image 920 MB + the 16 games ~300 MB + toolchain and Claude Code binary) |
| Cold build time | ~2–4 min on a shared builder (measured 2m23s; later builds are layer-cached in seconds) |
| First-boot workspace install | ~1–3 min in the background (upstream `game-anything init`: package, skills, Python + FFmpeg via uv) |
| Idle memory | ~120 MB RSS (Node; Chromium is launched on demand for checks) — a 1 GB plan is comfortable |
| Per-game build cost | Small games ≈ USD 0.05–0.30 at DeepSeek list prices (estimate; agent turns vary; you can cap spend in your coding-agent settings) |
| Upstream status | Beta and fast-moving (near-daily commits at publication). One commit is pinned; updates arrive as redeploys |
| Harness requirement | Game creation is the upstream CLI/ssh flow — you need an SSH key registered with Railway (`railway ssh keys add`) and your own model-provider key |
| Media generation | Optional upstream image/video/3D providers are NOT configured (each needs its own provider key); code-drawn art works without them |
| Serving model | Every game shares your one Railway domain under `/play/…` paths; games keep working fully offline once loaded in the browser |

**Security notes:** provider keys live only in Railway variables or the ssh environment — the
container never logs them; game files are served with a strict Content-Security-Policy from the
upstream toolchain; the health check is an unauthenticated dotless route. Game-Anything, `dsh` and
launch games are MIT; Claude Code CLI is Anthropic proprietary software installed from npm (its own
commercial terms); attribution ships in the image at `/notices`.

# Deploy and Host

## About Hosting

This template deploys a single web service built from the pinned Playwright container image, with
one persistent volume at `/data`. The image bakes the Game-Anything source (pinned commit), its
16 launch games, the `ga` toolchain and the Claude Code and `dsh` harness CLIs. The app binds the
platform-injected port on all interfaces and serves the upstream hub and games from the request's
own public origin. On first boot the upstream workspace installer runs on the volume
(`/data/workspace`) as the non-root app user; the container starts as root only to prepare the
volume and then execs the app as uid 10001. Nothing the image needs is mounted over.

## Why Deploy

- **One-click private GameHub** — your own domain with the 16 launch games; no shared public
  catalogue, no login.
- **The real upstream toolchain, server-side** — the same `ga` CLI, skills (`AGENTS.md`,
  `CLAUDE.md`, `.claude/skills`), Claude Code and `dsh` you would install on a laptop, already on
  a persistent volume: ssh in and build.
- **Yours to keep** — generated games are static folders on the volume; export them and host them
  anywhere.
- **Zero-friction start** — no required prompts, no database: the games are playable the moment
  the deploy finishes.

## Common Use Cases

- A teacher hosts a class hub with the launch games and builds new ones from lesson topics over ssh.
- A parent keeps a private game library and generates games from homework topics.
- A trainer turns onboarding topics (safety, compliance, product knowledge) into playable drills.
- A developer explores the upstream Game-Anything harness and its Gymnasium agent API on a server.

## Dependencies for

### Deployment Dependencies

The Dockerfile pins `mcr.microsoft.com/playwright:v1.65.1-jammy` by digest, fetches the pinned
`HKUDS/Game-Anything` commit at build time, installs the toolchain with `npm ci`, and installs
`@deepseek-ai/dsh@0.3.0-rc.2` and `@anthropic-ai/claude-code@2.1.346` globally. At runtime: Node 26
(shipped by the base image), the injected `PORT`, and a Railway volume at `/data`. No database, no
external services. Building games needs your own model-provider key (DeepSeek recommended) and a
registered Railway SSH key; playing does not.
