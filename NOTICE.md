# NOTICE — Game-Anything Studio

Game-Anything Studio is a Railway deployment template of the open-source **Game-Anything** project
(© 2026 HKUDS, MIT — https://github.com/HKUDS/Game-Anything), shipped as-is and pinned at upstream
commit `3dbe74e123ef098bf1432663f481e754749e1d5e` (npm `game-anything@0.1.3`): the upstream GameHub
UI, the 16 launch games, and the upstream toolchain with the Claude Code CLI (`@anthropic-ai/claude-code@2.1.346`)
and DeepSeek Harness (`@deepseek-ai/dsh@0.3.0-rc.2`) in the container.

Attribution for Game-Anything, DeepSeek Harness, Claude Code and every one of the 16 baked launch
games is in `THIRD_PARTY_NOTICES.md` in this repository. The complete upstream third-party
attribution file ships inside the container image and is served by the running app at `/notices`.

See `THIRD_PARTY_NOTICES.md` for pinned versions, license texts and the update-by-redeploy model.
