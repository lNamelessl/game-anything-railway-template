// builder.js — Game-Anything Studio build loop adapter.
// Drives the ga CLI + a coding-host CLI (dsh) for one game, bounded and resumable.
// The host runner is injected so the whole loop is mock-testable without a key.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';

export const GA_ROOT = process.env.GA_ROOT || '/opt/ga';
export const GA_BIN = path.join(GA_ROOT, 'harness', 'cli', 'ga.mjs');
export const DATA_DIR = process.env.DATA_DIR || '/data';
export const GAMES_DIR = path.join(DATA_DIR, 'games');
export const STATE_DIR = path.join(DATA_DIR, 'state');
export const BUILDS_FILE = path.join(STATE_DIR, 'builds.json');
export const PREVIEW_REGISTRY = path.join(DATA_DIR, 'registry.preview.json');

export const LIMITS = {
  maxTurns: intEnv('GA_BUILD_MAX_TURNS', 8),
  turnTimeoutMs: intEnv('GA_BUILD_TURN_TIMEOUT_MS', 600_000),   // per dsh/ga call
  maxWallMs: intEnv('GA_BUILD_MAX_WALL_MS', 45 * 60_000),      // whole build
};

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

function intEnv(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const writeJsonAtomic = (file, data) => {
  mkdirSync(path.dirname(file), { recursive: true });
  const draft = `${file}.tmp`;
  writeFileSync(draft, JSON.stringify(data, null, 2));
  renameSync(draft, file);
};

// ---------- state ----------

export function loadBuilds() {
  try { return json(BUILDS_FILE); } catch { return []; }
}

export function saveBuilds(builds) {
  writeJsonAtomic(BUILDS_FILE, builds);
}

export function buildId(topic) {
  const base = topic.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'game';
  return `${base}-${Date.now().toString(36)}`;
}

// ---------- ga helpers ----------

export function run(cmd, args, { cwd, env = process.env, timeout = 120_000, input } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    const out = { stdout: '', stderr: '' };
    child.stdout.on('data', (d) => { out.stdout += d; });
    child.stderr.on('data', (d) => { out.stderr += d; });
    child.on('error', (error) => resolve({ code: -1, ...out, error: String(error.message) }));
    child.on('close', (code) => resolve({ code, ...out }));
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
    }, timeout);
    child.on('close', () => clearTimeout(timer));
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

export async function ga(args, { cwd, timeout } = {}) {
  const result = await run(process.execPath, [GA_BIN, ...args], { cwd, timeout: timeout ?? 180_000 });
  return result;
}

export function gaJsonOutput(result) {
  if (result.code !== 0) return null;
  const line = result.stdout.trim().split('\n').map((l) => l.trim()).filter(Boolean).at(-1);
  try { return line ? JSON.parse(line) : null; } catch { return null; }
}

export function nextStatus(dir) {
  return ga(['next', dir, '--json'], { cwd: dir, timeout: 60_000 }).then(gaJsonOutput);
}

// ---------- host runner (injected) ----------

// Real runner: one dsh headless session turn. Returns {code, stdout, stderr}.
// dsh args: --profile headless --json --session-id <sid> --permission-mode workspace-write
//           --approval-policy never --add-dir <gameDir> --add-dir <GA_ROOT> — then the task.
export async function realDshRunner({ sessionId, gameDir, task, timeout, log }) {
  const args = ['--profile', 'headless', '--json',
    '--session-id', sessionId,
    '--permission-mode', 'workspace-write',
    '--approval-policy', 'never',
    '--add-dir', gameDir,
    '--add-dir', GA_ROOT,
    '--', task];
  log(`dsh ${args.slice(0, -1).join(' ')}`); // task text is logged separately, never the key
  const env = {
    ...process.env,
    DSH_HOME: process.env.DSH_HOME || path.join(DATA_DIR, 'dsh-home'),
    HOME: process.env.HOME || STATE_DIR,
  };
  return run('dsh', args, { cwd: gameDir, env, timeout });
}

// Mock runner (no key): fabricates a minimal playable game package.
export async function mockDshRunner({ gameDir, topic, log }) {
  log(`[mock] fabricating game for topic: ${topic}`);
  const id = path.basename(gameDir);
  mkdirSync(path.join(gameDir, 'game'), { recursive: true });
  writeFileSync(path.join(gameDir, 'ga.json'), JSON.stringify({
    id,
    title: topic.slice(0, 60),
    genre: 'puzzle',
    engine: 'plain',
    version: '1.0.0',
    entry: 'game/index.html',
    i18n: { locales: ['en'], default: 'en' },
  }, null, 2));
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${topic}</title><style>body{margin:0;display:grid;place-items:center;height:100vh;background:#0f172a;color:#e2e8f0;font-family:system-ui}canvas{border:1px solid #334155;background:#1e293b}</style></head>
<body><canvas id="c" width="480" height="320"></canvas>
<script>
const c=document.getElementById('c'),x=c.getContext('2d');
let clicks=0;const goal=3;
function draw(){x.fillStyle='#1e293b';x.fillRect(0,0,480,320);x.fillStyle='#7dd3fc';x.font='22px system-ui';
x.fillText('Topic: ${topic.replace(/[^a-zA-Z0-9 .,!?-]/g,'')}',20,60);
x.fillText('Clicks: '+clicks+' / '+goal,20,110);
if(clicks>=goal){x.fillStyle='#4ade80';x.fillText('You did it! (mock build)',20,160);}}
c.addEventListener('click',()=>{clicks++;draw();});draw();
</script></body></html>`;
  writeFileSync(path.join(gameDir, 'game', 'index.html'), html);
  return { code: 0, stdout: 'mock game written', stderr: '' };
}

// ---------- preview registry ----------

export function previewEntries() {
  try {
    const registry = json(PREVIEW_REGISTRY);
    return Array.isArray(registry?.games) ? registry.games : [];
  } catch { return []; }
}

export function registerPreview(gameDir, { log }) {
  const manifest = json(path.join(gameDir, 'ga.json'));
  const id = manifest.id;
  const entries = previewEntries().filter((entry) => entry.id !== id);
  const entry = {
    preview: true,
    id,
    path: path.relative(DATA_DIR, gameDir).split(path.sep).join('/'),
  };
  for (const key of ['title', 'version', 'entry', 'cover']) {
    if (manifest[key] !== undefined) entry[key] = manifest[key];
  }
  entries.push(entry);
  writeJsonAtomic(PREVIEW_REGISTRY, { version: 1, games: entries });
  log(`[builder] registered preview game ${id}`);
  return entry;
}

// ---------- the loop ----------

function receiptFor(gameDir, port) {
  // Delivery receipt the ga CLI validates against qa/verification.json.
  return (status) => {
    const id = path.basename(gameDir);
    const report = json(path.join(gameDir, 'qa', 'verification.json'));
    const buildDigest = status?.deliveryIdentity?.buildDigest ?? report.buildDigest;
    return {
      version: 1,
      route: 'web',
      link: `http://127.0.0.1:${port}/play/${id}/game/index.html`,
      verifiedAt: new Date().toISOString(),
      buildDigest,
      disclosureDigest: `sha256:${sha256(report.notVerified ?? '')}`,
    };
  };
}

export async function runBuild(build, { port, runner, log = console.log, signal } = {}) {
  const { id, topic } = build;
  const dir = path.join(GAMES_DIR, id);
  const startedAt = Date.now();
  const sessionId = `ga-studio-${id}`;
  const step = (name, extra = {}) => log(`[builder:${id}] ${name}`, extra);
  const touch = (patch) => {
    const builds = loadBuilds();
    const row = builds.find((b) => b.id === id);
    if (row) Object.assign(row, patch);
    saveBuilds(builds);
  };
  const cancelled = () => (signal && signal.cancelled) || loadBuilds().find((b) => b.id === id)?.status === 'cancelling';
  try {
    mkdirSync(dir, { recursive: true });
    if (process.env.GA_BUILD_MOCK === '1') {
      // Mock mode: prove the web -> build -> catalogue -> serve wiring without any key.
      // The ga/dsh state machine is exercised for real in live mode (with the key).
      step('mock mode: fabricating a demo game');
      const host = await runner({ sessionId, gameDir: dir, topic, task: topic, timeout: 60_000, log: step });
      if (host.code !== 0) {
        return finish(build, 'failed', { error: `mock runner failed: ${host.stderr.slice(-200)}` });
      }
      return finish(build, 'done', { mock: true });
    }
    step(`ga start "${topic}" --mode native`);
    let result = await ga(['start', dir, topic, '--mode', 'native', '--lang', 'en'], { timeout: 120_000 });
    if (result.code !== 0) {
      step(`ga start failed (${result.code}): ${result.stderr.slice(-400)}`);
      if (cancelled()) return finish(build, 'cancelled');
      return finish(build, 'failed', { error: `ga start failed: ${result.stderr.slice(-300)}` });
    }
    for (let turn = 1; turn <= LIMITS.maxTurns; turn++) {
      if (cancelled()) return finish(build, 'cancelled');
      if (Date.now() - startedAt > LIMITS.maxWallMs) {
        return finish(build, 'failed', { error: `wall-clock cap ${LIMITS.maxWallMs / 60000}m reached`, resumable: true });
      }
      touch({ turns: turn, phase: 'agent' });
      step(`turn ${turn}/${LIMITS.maxTurns}: reading next step`);
      const textResult = await ga(['next', dir], { timeout: 60_000 });
      const status = await nextStatus(dir);
      if (!status) {
        return finish(build, 'failed', { error: `ga next --json unreadable: ${textResult.stderr.slice(-300)}`, resumable: true });
      }
      if (status.current?.id === 'delivered') {
        step('already delivered');
        return finish(build, 'done', { status });
      }
      if (status.current?.id === 'deliver') {
        step('verify passed — recording delivery receipt');
        await deliver(build, { port, log });
        return finish(build, 'done', { status });
      }
      // On the verify stage, run the automated checks once per turn before the agent acts.
      if (status.current?.id === 'verify') {
        touch({ phase: 'verify' });
        step('running ga verify (six automated checks)');
        const verify = await ga(['verify', dir, '--json'], { timeout: 420_000 });
        step(`ga verify exit ${verify.code}${verify.code === 0 ? '' : `: ${verify.stderr.slice(-200)}`}`);
      }
      const task = [
        'You are building a browser game with the Game-Anything toolchain (ga CLI).',
        'Work in this project directory. Follow the current step exactly as the ga CLI states it.',
        '',
        '--- ga next output (the current step) ---',
        textResult.stdout.trim(),
        '--- end of ga next output ---',
        '',
        `Bounded session: this is turn ${turn} of ${LIMITS.maxTurns}. When the step is done, run ga next and stop.`,
        'Never touch files outside this project directory.',
      ].join('\n');
      step(`running coding host (dsh), timeout ${LIMITS.turnTimeoutMs / 1000}s`);
      const host = await runner({
        sessionId, gameDir: dir, topic, task, timeout: LIMITS.turnTimeoutMs,
        log: (line) => step(`host: ${line.slice(0, 200)}`),
      });
      step(`host exit ${host.code}`);
      if (host.code !== 0) {
        step(`host failed: ${host.stderr.slice(-300)}`);
      }
      const after = await nextStatus(dir);
      if (after?.current?.id === 'delivered') {
        step('delivered after host turn');
        return finish(build, 'done', { status: after });
      }
      if (after?.current?.id === 'deliver') {
        step('verify passed after host turn — recording delivery receipt');
        await deliver(build, { port, log });
        return finish(build, 'done', { status: after });
      }
      touch({ phase: 'agent' });
    }
    // Turn cap reached: park as resumable; ga next resumes the state machine.
    return finish(build, 'failed', { error: `turn cap ${LIMITS.maxTurns} reached`, resumable: true });
  } catch (error) {
    return finish(build, 'failed', { error: String(error?.stack ?? error).slice(0, 500), resumable: true });
  }
}

export async function deliver(build, { port, log }) {
  // After a 'delivered' status: record the delivery receipt so ga records the hand-over.
  const { id } = build;
  const dir = path.join(GAMES_DIR, id);
  const status = await nextStatus(dir);
  if (status?.current?.id !== 'delivered' && status?.delivery) {
    log(`[builder:${id}] delivery already recorded`);
  } else if (status?.current?.id === 'deliver' || status?.current?.id === 'delivered') {
    const receipt = receiptFor(dir, port)(status);
    const file = path.join(dir, 'qa', 'sessions', 'studio-delivery.json');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(receipt, null, 2));
    const result = await ga(['next', dir, '--delivered', 'qa/sessions/studio-delivery.json'], { timeout: 120_000 });
    log(`[builder:${id}] delivery record exit ${result.code}: ${(result.stdout + result.stderr).slice(-200)}`);
  }
  return status;
}

export async function finish(build, status, extra = {}) {
  const builds = loadBuilds();
  const row = builds.find((b) => b.id === build.id);
  if (row) {
    Object.assign(row, { status, finishedAt: new Date().toISOString(), ...extra });
    delete row.phase;
  }
  saveBuilds(builds);
  return { id: build.id, status, ...extra };
}
