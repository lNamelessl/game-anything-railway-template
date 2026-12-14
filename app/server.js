// server.js — Game-Anything Studio: self-hosted GameHub + AI game builder.
// Serves the hub lobby, all launch games (baked in the image) and generated games
// (from the volume) from ONE public origin, using upstream Game-Anything catalog
// functions. Also hosts the builder API that drives ga + dsh on the user's key.
import http from 'node:http';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const GA_ROOT = process.env.GA_ROOT || '/opt/ga';
export const DATA_DIR = process.env.DATA_DIR || '/data';
export const GAMES_DIR = path.join(DATA_DIR, 'games');
export const STATE_DIR = path.join(DATA_DIR, 'state');
export const PORT = Number(process.env.PORT || 8080);

const requireGa = createRequire(path.join(GA_ROOT, 'package.json'));
const gaUrl = (rel) => pathToFileURL(path.join(GA_ROOT, rel)).href;

// ---- upstream modules (from the pinned checkout) ----
const { readCatalogConfig, registryAdmission } = await import(gaUrl('harness/cli/lib/registry.mjs'));
const { catalogSettings, catalogData, catalogCard, catalogHistory, discoverLaunch, lobbyCatalogFallback,
  launchGameHeaders, bindLaunchReadiness, catalogModule } = await import(gaUrl('gamehub/launch-catalog.mjs'));
const { launch, hubHeaders, localeConfig, safeHeaders } = await import(gaUrl('gamehub/policy.mjs'));
const { openPackageFile } = await import(gaUrl('harness/core/runtime.mjs'));
const { playableIdentity } = await import(gaUrl('harness/cli/lib/blind.mjs'));
const { buildModCatalog, hubCatalog } = await import(gaUrl('harness/cli/lib/mod/catalog.mjs'));

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MIME = new Map(Object.entries({
  '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.md': 'text/plain', '.txt': 'text/plain', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.wasm': 'application/wasm',
}));
const HUB_STATIC = new Set(['hub.css', 'hub.mjs', 'strings.mjs', 'README.md', 'media.json', 'play.html']);
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));

// ---- builder plumbing ----
const { loadBuilds, saveBuilds, buildId, registerPreview, runBuild, GAMES_DIR: B_GAMES_DIR, LIMITS } =
  await import(pathToFileURL(path.join(__dirname, 'builder.js')).href);

const keyConfigured = () => Boolean(process.env.DEEPSEEK_API_KEY?.trim());

// ---- catalog state ----
let catalog = { cards: [], byId: new Map(), meta: null, history: null };
let catalogLoadedAt = 0;
let previewMtime = 0;

function publicOrigin(req) {
  const host = req.headers.host || 'localhost';
  const scheme = (req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  return `${scheme}://${host}`;
}

async function packageJson(directory, relative) {
  const { handle } = await openPackageFile(directory, relative.split('/'));
  try { return JSON.parse(await handle.readFile('utf8')); }
  finally { await handle.close(); }
}

async function buildCatalog(log = console.log) {
  const config = readCatalogConfig(GA_ROOT);
  const { meta } = catalogSettings(process.env, config);
  const history = catalogHistory(GA_ROOT, []);
  const previews = registryAdmission(DATA_DIR, { name: 'registry.preview.json', preview: true });
  for (const problem of previews.problems) log(`[catalog] skipping preview listing: ${problem}`);
  const excluded = new Set(previews.entries.map((entry) => entry?.id));
  const firstParty = await discoverLaunch(GA_ROOT, {
    publicRelease: true, repo: meta.repo, history, config, excluded,
    warn: (line) => log(`[catalog] launch warning: ${line}`),
  });
  const cards = [];
  const byId = new Map();
  // Generated games (previews) first, then launch games.
  for (const { entry: game, directory, manifest } of previews.accepted) {
    const publicFiles = new Set(['ga.json']);
    if (typeof game.cover === 'string' && /^game\/assets\/.+\.(webp|png|jpe?g|avif)$/.test(game.cover)) publicFiles.add(game.cover);
    const languages = localeConfig(manifest);
    const table = {};
    for (const [locale, file] of languages.files) {
      const data = await packageJson(directory, file).catch(() => null);
      if (!data) continue;
      table[locale] = data;
      publicFiles.add(file);
    }
    const coverUrl = publicFiles.has(game.cover) ? `./catalog/${game.id}/${game.cover}` : null;
    const card = catalogCard(manifest, table, languages, {
      entry: game, registration: null, repo: meta.repo, updated: null, cover: coverUrl, playable: true,
    });
    // launch() needs an absolute origin; the real per-request entry URL is written into
    // /hub/play/<id>/launch.json at serve time.
    const config = launch(game, table, 'http://localhost', languages, meta.stats);
    byId.set(game.id, { game, directory, manifest, languages, table, publicFiles, card, config,
      buildDigest: playableIdentity(directory, manifest).digest });
    cards.push(card);
  }
  for (const row of firstParty) {
    const { game, directory, card, table, languages, publicFiles, html } = row;
    card.playable = Boolean(html.trim());
    if (!card.playable) continue;
    const config = launch(game, table, 'http://localhost', languages, meta.stats);
    byId.set(game.id, { game, directory, manifest: json(path.join(directory, 'ga.json')), languages, table,
      publicFiles, card, config, buildDigest: playableIdentity(directory, game).digest });
    cards.push(card);
  }
  catalog = { cards, byId, meta, history };
  catalogLoadedAt = Date.now();
  log(`[catalog] ${cards.length} playable games (${firstParty.length} launch, ${previews.accepted.length} generated)`);
  return catalog;
}

async function refreshCatalogIfChanged(log = console.log) {
  try {
    const file = path.join(DATA_DIR, 'registry.preview.json');
    const mtime = statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    if (!catalogLoadedAt || mtime !== previewMtime) {
      previewMtime = mtime;
      await buildCatalog(log);
    }
  } catch (error) {
    log(`[catalog] refresh error: ${error.message}`);
  }
}

// ---- file serving helpers ----

const safeParts = (parts) => parts.length > 0 && parts.every((part) =>
  part && part !== '.' && part !== '..' && !part.includes('\\') && !part.includes('\0'));

function respond(res, status, body, headers = {}) {
  const buffer = Buffer.isBuffer(body) ? body : Buffer.from(String(body ?? ''));
  res.writeHead(status, {
    'Content-Type': headers['Content-Type'] ?? 'text/plain; charset=utf-8',
    'Content-Length': buffer.length,
    ...headers,
  });
  res.end(buffer);
}

function respondJson(res, status, data) {
  respond(res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
}

async function serveFile(req, res, directory, parts, headers = {}) {
  if (!safeParts(parts)) return respond(res, 400, 'bad path');
  const { handle, file, size } = await openPackageFile(directory, parts).catch(() => null);
  if (!handle) return respond(res, 404, 'not found');
  try {
    const mime = MIME.get(path.extname(file).toLowerCase()) || 'application/octet-stream';
    const range = /^(audio|video)\//.test(mime) && req.headers.range;
    let start = 0;
    let end = size - 1;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
      if (!match || (!match[1] && !match[2])) return respond(res, 416, 'bad range', { 'Content-Range': `bytes */${size}` });
      if (match[1]) { start = Number(match[1]); if (match[2]) end = Math.min(end, Number(match[2])); }
      else start = Math.max(0, size - Number(match[2]));
      if (!Number.isSafeInteger(start) || start > end) return respond(res, 416, 'bad range', { 'Content-Range': `bytes */${size}` });
    }
    res.writeHead(range ? 206 : 200, {
      ...headers, 'Content-Type': mime, 'Content-Length': Math.max(0, end - start + 1),
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
    });
    if (req.method === 'HEAD' || !size) return res.end();
    createReadStream(file, { start, end, autoClose: true }).pipe(res);
  } finally {
    await handle.close();
  }
}

async function serveGameFile(req, res, origin, row, parts) {
  // parts are relative to the game dir, e.g. ["game","index.html"].
  // The publicFiles set gates only catalogue assets (covers/docs); everything under
  // game/ is the playable package and is served (mirrors upstream's game origins).
  const { directory, game, manifest, buildDigest } = row;
  const rel = parts.join('/');
  const entryRel = manifest?.entry ?? game?.entry;
  if (rel === entryRel) {
    // Inject the launch-readiness script + CSP, origin-aware per request.
    const { handle } = await openPackageFile(directory, parts).catch(() => ({}));
    if (!handle) return respond(res, 404, 'not found');
    let html;
    try { html = await handle.readFile('utf8'); }
    finally { await handle.close(); }
    const headers = launchGameHeaders(origin, html);
    const bound = bindLaunchReadiness(html, headers, { id: game.id, buildDigest, hubOrigin: origin });
    respond(res, 200, bound.html, {
      ...bound.headers, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    });
    return;
  }
  await serveFile(req, res, directory, parts, { ...safeHeaders, 'Cache-Control': 'public, max-age=3600' });
}

// ---- static landing + patched assets ----
const landing = readFileSync(path.join(__dirname, 'static', 'index.html'), 'utf8');
const patchedPlayMjs = readFileSync(path.join(__dirname, 'patched', 'play.mjs'), 'utf8');
// dsh --version is a subprocess and must never block a health probe: computed once at boot.
const DSH_VERSION = runDshVersion();

// ---- builder API ----

let activeBuild = null; // {id} while a loop is running
let cancelFlag = false;

async function startBuild(topic, res, log) {
  if (!keyConfigured() && process.env.GA_BUILD_MOCK !== '1') {
    return respondJson(res, 503, {
      error: 'missing_api_key',
      message: 'Building needs your DeepSeek API key.',
      next_action: 'Create a key at platform.deepseek.com (API Keys), then add it as the DEEPSEEK_API_KEY variable on this Railway service (Variables tab). The service redeploys automatically and the builder unlocks.',
      link: 'https://platform.deepseek.com/api_keys',
    });
  }
  if (activeBuild) {
    return respondJson(res, 409, {
      error: 'build_busy',
      message: `One game is already being built (${activeBuild.id}). Wait for it to finish or cancel it first.`,
    });
  }
  const id = buildId(topic);
  const builds = loadBuilds();
  builds.unshift({
    id, topic, status: 'building', startedAt: new Date().toISOString(), turns: 0,
    mode: process.env.GA_BUILD_MOCK === '1' ? 'mock' : 'live',
  });
  saveBuilds(builds);
  activeBuild = { id };
  respondJson(res, 202, { id, topic, status: 'building' });
  const runner = async (args) => {
    if (process.env.GA_BUILD_MOCK === '1') {
      const { mockDshRunner } = await import(pathToFileURL(path.join(__dirname, 'builder.js')).href);
      return mockDshRunner(args);
    }
    const { realDshRunner } = await import(pathToFileURL(path.join(__dirname, 'builder.js')).href);
    return realDshRunner(args);
  };
  log(`[builder] build ${id} started: "${topic}" (${process.env.GA_BUILD_MOCK === '1' ? 'MOCK' : 'live dsh'})`);
  const final = await runBuild({ id, topic }, {
    port: PORT, runner,
    signal: { get cancelled() { return cancelFlag; } },
    log: (line) => console.log(line),
  });
  if (final.status === 'done') {
    try {
      registerPreview(path.join(B_GAMES_DIR, id), { log: console.log });
      await refreshCatalogIfChanged(console.log);
    } catch (error) {
      console.log(`[builder] preview registration failed: ${error.message}`);
    }
  }
  cancelFlag = false;
  activeBuild = null;
  console.log(`[builder] build ${id} finished: ${final.status}`);
}

async function cancelBuild(id, res) {
  const builds = loadBuilds();
  const row = builds.find((b) => b.id === id);
  if (!row) return respondJson(res, 404, { error: 'not_found', message: `No build ${id}.` });
  if (row.status !== 'building') return respondJson(res, 409, { error: 'not_building', message: `Build ${id} is ${row.status}.` });
  row.status = 'cancelling';
  saveBuilds(builds);
  cancelFlag = true;
  respondJson(res, 202, { id, status: 'cancelling' });
}

// ---- HTTP server ----

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const route = url.pathname;
  const origin = publicOrigin(req);
  try {
    await refreshCatalogIfChanged(console.log);
    // health
    if (route === '/healthz') {
      return respondJson(res, 200, {
        ok: true, service: 'game-anything-studio', games: catalog.cards.length,
        keyConfigured: keyConfigured(), mode: process.env.GA_BUILD_MOCK === '1' ? 'mock' : 'normal',
        uid: process.getuid?.(), gid: process.getgid?.(), rss: process.memoryUsage().rss,
        node: process.version, dsh: DSH_VERSION,
      });
    }
    if (route === '/games-healthz') {
      const results = [];
      for (const { game, directory, manifest } of catalog.byId.values()) {
        const entry = manifest?.entry ?? game?.entry;
        results.push({ id: game.id, entry, onDisk: existsSync(path.join(directory, entry)) });
      }
      const deep = url.searchParams.get('deep') === '1';
      if (deep) {
        const checks = await deepGameChecks(origin);
        for (const { id, ok, error } of checks) {
          const row = results.find((r) => r.id === id);
          if (row) row.loaded = ok; if (error) row.error = String(error).slice(0, 200);
        }
      }
      const ok = results.every((r) => r.onDisk && (r.loaded === undefined || r.loaded));
      return respondJson(res, ok ? 200 : 500, { ok, games: results });
    }
    // studio API
    if (route === '/api/state') {
      const builds = loadBuilds();
      return respondJson(res, 200, {
        keyConfigured: keyConfigured(),
        mode: process.env.GA_BUILD_MOCK === '1' ? 'mock' : (keyConfigured() ? 'live' : 'guided'),
        builds: builds.slice(0, 20),
        games: [...catalog.byId.entries()].map(([id, { card, game }]) => ({
          id, title: card.titles?.en ?? id, generated: game.preview === true,
          play: `/hub/play/${id}/`, direct: `/play/${id}/game/index.html`,
        })),
        hub: '/hub/', limits: LIMITS,
      });
    }
    if (route === '/api/builds' && req.method === 'POST') {
      const body = await readBody(req, 16_384);
      let parsed;
      try { parsed = JSON.parse(body); } catch { return respondJson(res, 400, { error: 'bad_json', message: 'Send {"topic":"…"}.' }); }
      const topic = String(parsed?.topic ?? '').trim().slice(0, 200);
      if (!topic) return respondJson(res, 400, { error: 'empty_topic', message: 'Describe what you want to learn, e.g. "How do vaccines work?".' });
      return startBuild(topic, res, console.log);
    }
    if (route === '/api/builds' && req.method === 'GET') {
      return respondJson(res, 200, { builds: loadBuilds().slice(0, 20), busy: Boolean(activeBuild) });
    }
    if (route.startsWith('/api/builds/') && req.method === 'POST' && route.endsWith('/cancel')) {
      return cancelBuild(route.split('/')[3], res);
    }
    // landing
    if (route === '/' || route === '/index.html' || route === '/studio' || route === '/studio/') {
      const launchCount = [...catalog.byId.values()].filter((row) => row.game?.preview !== true).length;
      const page = landing.replaceAll('{{LAUNCH_COUNT}}', String(launchCount));
      return respond(res, 200, page, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    }
    if (route === '/notices' || route === '/notices.md') {
      const file = path.join(GA_ROOT, 'THIRD_PARTY_NOTICES.md');
      if (!existsSync(file)) return respond(res, 404, 'not found');
      return respond(res, 200, readFileSync(file), { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
    }
    if (route.startsWith('/static/')) {
      const parts = route.slice(1).split('/');
      return serveFile(req, res, path.join(__dirname, 'static'), parts.slice(1), { 'Cache-Control': 'public, max-age=3600' });
    }
    // hub lobby + static
    if (route === '/hub/' || route === '/hub/index.html') {
      const file = path.join(GA_ROOT, 'gamehub', 'index.html');
      const lobby = lobbyCatalogFallback(await readFile(file, 'utf8'), `${origin}/hub/catalog.json`);
      return respond(res, 200, lobby, {
        ...hubHeaders(null, null, catalog.meta?.stats), 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
      });
    }
    if (route === '/hub/catalog.json' || route === '/hub/catalog-fallback.json') {
      return respondJson(res, 200, catalogData(catalog.cards, catalog.meta, catalog.history));
    }
    if (route === '/hub/catalog-data.mjs') {
      return respond(res, 200, catalogModule(catalog.cards), { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    }
    if (route === '/hub/mods.json') {
      try {
        const mods = buildModCatalog();
        return respondJson(res, 200, hubCatalog(mods.catalog));
      } catch (error) {
        return respondJson(res, 200, { mods: [] });
      }
    }
    if (route === '/hub/play.mjs') {
      return respond(res, 200, patchedPlayMjs, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    }
    if (route.startsWith('/hub/assets/')) {
      return serveFile(req, res, path.join(GA_ROOT, 'gamehub'), route.slice(1).split('/').slice(1), { 'Cache-Control': 'public, max-age=3600' });
    }
    const play = /^\/hub\/play\/([a-z0-9-]+)\/(launch\.json)?$/.exec(route);
    if (play && catalog.byId.has(play[1])) {
      const row = catalog.byId.get(play[1]);
      if (play[2] === 'launch.json') {
        const { id } = row.game;
        const config = { ...row.config, entry: `${origin}/play/${id}/${row.manifest?.entry ?? row.game.entry}` };
        return respondJson(res, 200, { ...config, buildDigest: row.buildDigest });
      }
      const headers = { ...hubHeaders(null, null, catalog.meta?.stats) };
      headers['Content-Security-Policy'] = String(headers['Content-Security-Policy']).replace("frame-src 'none'", "frame-src 'self'");
      return serveFile(req, res, path.join(GA_ROOT, 'gamehub'), ['play.html'], { ...headers, 'Cache-Control': 'no-store' });
    }
    if (route.startsWith('/hub/catalog/')) {
      const parts = route.slice(1).split('/'); // ["hub","catalog",id,file...]
      const id = parts[2];
      const row = catalog.byId.get(id);
      if (!row || !ID.test(id)) return respond(res, 404, 'not found');
      const rel = parts.slice(3).join('/');
      if (!row.publicFiles.has(rel)) return respond(res, 404, 'not public');
      return serveFile(req, res, row.directory, parts.slice(3), { 'Cache-Control': 'public, max-age=3600' });
    }
    if (route.startsWith('/hub/') && HUB_STATIC.has(route.slice('/hub/'.length))) {
      return serveFile(req, res, path.join(GA_ROOT, 'gamehub'), route.slice(1).split('/').slice(1), { 'Cache-Control': 'public, max-age=3600' });
    }
    // games
    const gameRoute = /^\/play\/([a-z0-9-]+)\/(.+)$/.exec(route);
    if (gameRoute && catalog.byId.has(gameRoute[1])) {
      const row = catalog.byId.get(gameRoute[1]);
      return serveGameFile(req, res, origin, row, gameRoute[2].split('/').filter(Boolean));
    }
    return respond(res, 404, 'Game-Anything Studio: not found');
  } catch (error) {
    console.log(`[server] error on ${route}: ${error?.stack ?? error}`);
    if (!res.headersSent) respondJson(res, 500, { error: 'internal', message: 'Something went wrong. See the service logs.' });
  }
});

function readBody(req, cap) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > cap) req.destroy();
    });
    req.on('end', () => resolve(data.slice(0, cap)));
    req.on('error', () => resolve(data.slice(0, cap)));
  });
}

// ---- deep health: headless page-load of every game ----
let deepInFlight = null;
async function deepGameChecks(origin) {
  if (deepInFlight) return deepInFlight;
  deepInFlight = (async () => {
    const results = [];
    let browser;
    try {
      const { chromium } = requireGa('playwright');
      browser = await chromium.launch({ headless: true });
      for (const { game, manifest } of catalog.byId.values()) {
        const page = await browser.newPage();
        try {
          const errors = [];
          page.on('pageerror', (error) => errors.push(String(error.message).slice(0, 120)));
          const entry = manifest?.entry ?? game.entry;
          const res = await page.goto(`${origin}/play/${game.id}/${entry}`, { waitUntil: 'load', timeout: 30_000 });
          await page.waitForTimeout(800);
          const body = await page.evaluate(() => document.body?.innerText?.length ?? 0).catch(() => 0);
          results.push({ id: game.id, ok: res && res.status() === 200, status: res?.status() ?? 0, bodyText: body, errors: errors.slice(0, 3) });
        } catch (error) {
          results.push({ id: game.id, ok: false, error: String(error.message).slice(0, 150) });
        } finally {
          await page.close().catch(() => {});
        }
      }
    } catch (error) {
      results.push({ id: '__browser__', ok: false, error: `chromium launch failed: ${String(error.message).slice(0, 200)}` });
    } finally {
      if (browser) await browser.close().catch(() => {});
    }
    return results;
  })().finally(() => { deepInFlight = null; });
  return deepInFlight;
}

// ---- boot ----

async function boot() {
  console.log('GAME-ANYTHING STUDIO BOOT');
  console.log(`node ${process.version} | GA_ROOT ${GA_ROOT} | DATA ${DATA_DIR} | port ${PORT}`);
  console.log(`dsh version: ${runDshVersion()}`);
  await refreshCatalogIfChanged(console.log);
  if (!keyConfigured() && process.env.GA_BUILD_MOCK !== '1') {
    console.log('='.repeat(72));
    console.log('DEEPSEEK_API_KEY IS NOT SET — the games are ready to play, and the builder');
    console.log('is in guided mode. To build games:');
    console.log('  1. Create an API key at https://platform.deepseek.com/api_keys');
    console.log('  2. Railway dashboard -> this service -> Variables -> add DEEPSEEK_API_KEY');
    console.log('  3. The service redeploys automatically and the builder unlocks.');
    console.log('Costs are billed to YOUR DeepSeek account.');
    console.log('='.repeat(72));
  } else if (process.env.GA_BUILD_MOCK === '1') {
    console.log('GA_BUILD_MOCK=1 — builder runs with the mock game factory (no API calls).');
  } else {
    console.log('DeepSeek key detected — builder mode is live (billed to your DeepSeek account).');
  }
  // Recover builds that were interrupted by a restart: mark them resumable.
  const builds = loadBuilds();
  let changed = false;
  for (const row of builds) {
    if (row.status === 'building') {
      row.status = 'failed';
      row.error = 'interrupted by a service restart';
      row.resumable = true;
      row.finishedAt = new Date().toISOString();
      changed = true;
    }
  }
  if (changed) saveBuilds(builds);
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Game-Anything Studio listening on 0.0.0.0:${PORT} — hub at /hub/, studio at /, health at /healthz`);
  });
}

function runDshVersion() {
  try {
    return execFileSync('dsh', ['--version'], { timeout: 30_000, encoding: 'utf8' }).trim();
  } catch (error) {
    return `unavailable (${String(error?.message ?? error).slice(0, 80)})`;
  }
}

await boot();
