// provider-config.js — write the optional model-provider wiring for the ssh workspace.
//
// Runs at boot as the app user (HOME=/data/home/app) with the service's variables in the
// environment. When provider variables are present (DEEPSEEK_API_KEY and/or ANTHROPIC_*),
// this writes the configuration a user would otherwise export by hand:
//   ~/.claude/settings.json   env block read by Claude Code (also when ga spawns claude
//                             for review sessions, which scrubs the environment)
//   ~/.ga-env (+ .profile/.bashrc source line)   exports for any ssh shell
//   $DSH_HOME/.env            DeepSeek Harness key lookup ($DSH_HOME/.env)
// Values are never logged. With no provider variables present, nothing is changed.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.DATA_DIR || '/data';
const HOME = process.env.HOME || path.join(DATA_DIR, 'home', 'app');
const CLAUDE_DIR = path.join(HOME, '.claude');
const SETTINGS_FILE = path.join(CLAUDE_DIR, 'settings.json');
const ENV_FILE = path.join(HOME, '.ga-env');
const DSH_HOME = process.env.DSH_HOME || path.join(DATA_DIR, 'dsh-home');

const DEEPSEEK_BASE_URL = 'https://api.deepseek.com/anthropic';
const DEEPSEEK_MODELS = {
  ANTHROPIC_MODEL: 'deepseek-flash[1m]',
  ANTHROPIC_DEFAULT_OPUS_MODEL: 'deepseek-flash[1m]',
  ANTHROPIC_DEFAULT_SONNET_MODEL: 'deepseek-flash[1m]',
  ANTHROPIC_DEFAULT_HAIKU_MODEL: 'deepseek-flash',
  CLAUDE_CODE_SUBAGENT_MODEL: 'deepseek-flash',
  CLAUDE_CODE_EFFORT_LEVEL: 'max',
  CLAUDE_CODE_AUTO_COMPACT_WINDOW: '786432',
};
const PASS_THROUGH = ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'CLAUDE_CODE_SUBAGENT_MODEL', 'CLAUDE_CODE_EFFORT_LEVEL', 'CLAUDE_CODE_AUTO_COMPACT_WINDOW', 'CLAUDE_CONFIG_DIR'];

const env = process.env;
const deepseekKey = (env.DEEPSEEK_API_KEY || '').trim();
const claudeEnv = {};
for (const key of PASS_THROUGH) if (env[key]?.trim()) claudeEnv[key] = env[key].trim();

// A DeepSeek key alone is the common case: point Claude Code at DeepSeek's
// Anthropic-compatible endpoint and its recommended model names.
if (deepseekKey && !claudeEnv.ANTHROPIC_AUTH_TOKEN && !claudeEnv.ANTHROPIC_API_KEY) {
  claudeEnv.ANTHROPIC_AUTH_TOKEN = deepseekKey;
}
if (claudeEnv.ANTHROPIC_AUTH_TOKEN && !claudeEnv.ANTHROPIC_BASE_URL && deepseekKey) {
  claudeEnv.ANTHROPIC_BASE_URL = DEEPSEEK_BASE_URL;
}
const isDeepSeek = /api\.deepseek\.com/i.test(claudeEnv.ANTHROPIC_BASE_URL || '');
if (isDeepSeek) {
  for (const [key, value] of Object.entries(DEEPSEEK_MODELS)) if (!claudeEnv[key]) claudeEnv[key] = value;
}

function writeAtomic(file, content, mode) {
  mkdirSync(path.dirname(file), { recursive: true });
  const draft = `${file}.tmp`;
  writeFileSync(draft, content, { mode });
  renameSync(draft, file);
  chmodSync(file, mode);
}

const shellQuote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;

function ensureSourceLine(file) {
  const marker = '.ga-env';
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch { /* new file */ }
  if (text.includes(marker)) return;
  const line = '[ -f "$HOME/.ga-env" ] && . "$HOME/.ga-env"\n';
  writeAtomic(file, text + (text && !text.endsWith('\n') ? '\n' : '') + line, 0o644);
}

const keys = Object.keys(claudeEnv).sort();
const baseExports = {
  // Always exported: ssh shells (su - app / root) must find the image's browsers and paths.
  PLAYWRIGHT_BROWSERS_PATH: env.PLAYWRIGHT_BROWSERS_PATH || '/ms-playwright',
  GA_ROOT: env.GA_ROOT || '/opt/ga',
  DSH_HOME: DSH_HOME,
  XDG_STATE_HOME: env.XDG_STATE_HOME || path.join(HOME, '.local', 'state'),
};
if (keys.length) {
  // 1) Claude Code settings (merge into env block, keep every other setting).
  let settings = {};
  if (existsSync(SETTINGS_FILE)) {
    try { settings = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8')); } catch { settings = {}; }
  }
  settings.env = { ...(settings.env && typeof settings.env === 'object' ? settings.env : {}), ...claudeEnv };
  writeAtomic(SETTINGS_FILE, JSON.stringify(settings, null, 2) + '\n', 0o600);
}
// 2) ssh shell exports (base paths + whatever provider variables are set).
const exportsMap = { ...baseExports, ...claudeEnv };
if (deepseekKey) exportsMap.DEEPSEEK_API_KEY = deepseekKey;
const lines = Object.keys(exportsMap).sort().map((key) => `export ${key}=${shellQuote(exportsMap[key])}`);
writeAtomic(ENV_FILE, lines.join('\n') + '\n', 0o600);
ensureSourceLine(path.join(HOME, '.profile'));
ensureSourceLine(path.join(HOME, '.bashrc'));
// 3) DeepSeek Harness $DSH_HOME/.env lookup.
if (deepseekKey) {
  writeAtomic(path.join(DSH_HOME, '.env'), `DEEPSEEK_API_KEY=${deepseekKey}\n`, 0o600);
}
if (!keys.length && !deepseekKey) {
  console.log('provider-config: no provider variables set — Claude Code settings left untouched; base shell env written to .ga-env');
} else {
  console.log(`provider-config: wrote Claude Code settings env keys: ${keys.join(', ') || '(none)'}`);
  console.log(`provider-config: deepseek=${deepseekKey ? 'key present' : 'no key'} base=${claudeEnv.ANTHROPIC_BASE_URL ? 'set' : 'unset'} → ${isDeepSeek ? 'DeepSeek Anthropic-compatible endpoint' : (claudeEnv.ANTHROPIC_BASE_URL ? 'custom ANTHROPIC_BASE_URL' : 'default Anthropic')}`);
  console.log(`provider-config: shell exports in ${ENV_FILE}; dsh env: ${deepseekKey ? path.join(DSH_HOME, '.env') : '(none)'}`);
}
