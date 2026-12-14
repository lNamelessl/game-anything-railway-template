// server.js — Game-Anything Studio: the upstream GameHub on Railway.
//
// Serves the upstream Game-Anything hub (from the pinned checkout in /opt/ga) and the
// 16 baked launch games on ONE public Railway domain, plus any game found in the
// upstream workspace on the volume (/data/workspace/<game>/ga.json). No product UI:
// the hub and the games are upstream files; the toolchain in the image (ga, claude,
// dsh) is used over `railway ssh` exactly as upstream documents it locally.
import http from 'node:http';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const GA_ROOT = process.env.GA_ROOT || '/opt/ga';
export const DATA_DIR = process.env.DATA_DIR || '/data';
export const WORKSPACE_DIR = path.join(DATA_DIR, 'workspace');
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

// ---- boot-time facts (subprocesses are never run from a request path) ----
function toolVersion(bin, args) {
  try { return execFileSync(bin, args, { timeout: 30_000, encoding: 'utf8' }).trim().split('\n')[0]; }
  catch (error) { return `unavailable (${String(error?.message ?? error).slice(0, 80)})`; }
}
function packageVersion(dir) {
  try { return json(path.join(dir, 'package.json')).version; } catch { return 'unknown'; }
}
const VERSIONS = {
  node: process.version,
  ga: packageVersion(GA_ROOT),
  dsh: toolVersion('dsh', ['--version']),
  claude: toolVersion('claude', ['--version']),
};
const workspaceReady = () => existsSync(path.join(WORKSPACE_DIR, '.ga-ready'));

// ---- catalog state ----
let catalog = { cards: [], byId: new Map(), meta: null, history: null };
let catalogSig = '';
let lastSigCheck = 0;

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

// Games created in the upstream workspace on the volume (/data/workspace/<dir>/ga.json)
// join the hub catalogue as local listings — the same shape upstream serves with
// `ga hub` for local previews. Discovery is read-only and additive: a broken or
// half-built directory is skipped with a log line.
function workspaceSignature() {
  const parts = [];
  let entries = [];
  try { entries = readdirSync(WORKSPACE_DIR, { withFileTypes: true }); } catch { return ''; }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const manifest = path.join(WORKSPACE_DIR, entry.name, 'ga.json');
    try { parts.push(`${entry.name}:${statSync(manifest).mtimeMs}:${statSync(path.join(WORKSPACE_DIR, entry.name)).mtimeMs}`); } catch { /* not a game */ }
  }
  parts.sort();
  return parts.join('|');
}

function workspaceEntries(launchIds) {
  const entries = [];
  let names = [];
  try { names = readdirSync(WORKSPACE_DIR, { withFileTypes: true }); } catch { return entries; }
  for (const dirent of names) {
    if (!dirent.isDirectory() || dirent.name.startsWith('.') || dirent.name === 'node_modules') continue;
    const dir = path.join(WORKSPACE_DIR, dirent.name);
    let manifest;
    try { manifest = json(path.join(dir, 'ga.json')); } catch { continue; }
    if (!manifest || typeof manifest.id !== 'string' || !ID.test(manifest.id)) continue;
    if (launchIds.has(manifest.id) || entries.some((entry) => entry.id === manifest.id)) continue;
    const entry = { preview: true, id: manifest.id, path: `workspace/${dirent.name}` };
    for (const key of ['title', 'version', 'entry', 'cover']) {
      if (manifest[key] !== undefined) entry[key] = manifest[key];
    }
    entries.push(entry);
  }
  return entries;
}

async function buildCatalog(log = console.log) {
  const config = readCatalogConfig(GA_ROOT);
  const { meta } = catalogSettings(process.env, config);
  const history = catalogHistory(GA_ROOT, []);
  const launchIds = new Set(config.firstParty);
  const entries = workspaceEntries(launchIds);
  const previews = registryAdmission(DATA_DIR, { name: 'registry.preview.json', preview: true, registry: { version: 1, games: entries } });
  for (const problem of previews.problems) log(`[catalog] skipping workspace game: ${problem}`);
  const excluded = new Set(previews.entries.map((entry) => entry?.id));
  const firstParty = await discoverLaunch(GA_ROOT, {
    publicRelease: true, repo: meta.repo, history, config, excluded,
    warn: (line) => log(`[catalog] launch warning: ${line}`),
  });
  const cards = [];
  const byId = new Map();
  // Workspace games (volume) first, then the baked launch games.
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
  log(`[catalog] ${cards.length} playable games (${firstParty.length} launch, ${previews.accepted.length} from the workspace)`);
  return catalog;
}

async function refreshCatalogIfChanged(log = console.log) {
  try {
    const now = Date.now();
    if (catalogSig && now - lastSigCheck < 3000) return;
    lastSigCheck = now;
    const sig = workspaceSignature();
    if (!catalogSig || sig !== catalogSig) {
      await buildCatalog(log);
      catalogSig = sig;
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
  const opened = await openPackageFile(directory, parts).catch(() => null);
  if (!opened) return respond(res, 404, 'not found');
  const { handle, file, size } = opened;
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
  // Everything under the game directory is the playable package and is served
  // (the publicFiles set only gates catalogue assets like covers and docs).
  const { directory, game, manifest, buildDigest } = row;
  const rel = parts.join('/');
  const entryRel = manifest?.entry ?? game?.entry;
  if (rel === entryRel) {
    const opened = await openPackageFile(directory, parts).catch(() => null);
    if (!opened) return respond(res, 404, 'not found');
    let html;
    try { html = await opened.handle.readFile('utf8'); }
    finally { await opened.handle.close(); }
    const headers = launchGameHeaders(origin, html);
    const bound = bindLaunchReadiness(html, headers, { id: game.id, buildDigest, hubOrigin: origin });
    respond(res, 200, bound.html, {
      ...bound.headers, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    });
    return;
  }
  await serveFile(req, res, directory, parts, { ...safeHeaders, 'Cache-Control': 'public, max-age=3600' });
}

// ---- patched play page (same-origin games on one public domain) ----
const patchedPlayMjs = readFileSync(path.join(__dirname, 'patched', 'play.mjs'), 'utf8');

// ---- HTTP server ----

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const route = url.pathname;
  const origin = publicOrigin(req);
  try {
    await refreshCatalogIfChanged(console.log);
    if (route === '/healthz') {
      return respondJson(res, 200, {
        ok: true, service: 'game-anything-studio', games: catalog.cards.length,
        workspaceReady: workspaceReady(), versions: VERSIONS,
        uid: process.getuid?.(), rss: process.memoryUsage().rss,
      });
    }
    if (route === '/games-healthz') {
      const results = [];
      for (const { game, directory, manifest } of catalog.byId.values()) {
        const entry = manifest?.entry ?? game?.entry;
        results.push({ id: game.id, entry, onDisk: existsSync(path.join(directory, entry)), source: game.preview === true ? 'workspace' : 'launch' });
      }
      if (url.searchParams.get('deep') === '1') {
        const checks = await deepGameChecks(origin);
        for (const { id, ok, status, bodyText, errors, error } of checks) {
          const row = results.find((r) => r.id === id);
          if (row) { row.loaded = ok; if (status) row.status = status; if (bodyText !== undefined) row.bodyText = bodyText; if (errors?.length) row.errors = errors; if (error) row.error = String(error).slice(0, 200); }
        }
      }
      const ok = results.every((r) => r.onDisk && (r.loaded === undefined || r.loaded));
      return respondJson(res, ok ? 200 : 500, { ok, games: results });
    }
    if (route === '/notices' || route === '/notices.md') {
      const file = path.join(GA_ROOT, 'THIRD_PARTY_NOTICES.md');
      if (!existsSync(file)) return respond(res, 404, 'not found');
      return respond(res, 200, readFileSync(file), { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
    }
    // Root: the hub lobby (upstream serveHub redirects / -> /hub/ too).
    if (route === '/' || route === '/index.html') {
      return respond(res, 302, '', { Location: '/hub/', 'Cache-Control': 'no-store' });
    }
    // Hub lobby + static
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
    // Games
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

// ---- deep health: headless page-load of every game (diagnostic, in-image Chromium) ----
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
          const bodyText = await page.evaluate(() => document.body?.innerText?.length ?? 0).catch(() => 0);
          results.push({ id: game.id, ok: res && res.status() === 200, status: res?.status() ?? 0, bodyText, errors: errors.slice(0, 3) });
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
  console.log(`node ${VERSIONS.node} | ga ${VERSIONS.ga} | dsh ${VERSIONS.dsh} | claude ${VERSIONS.claude}`);
  console.log(`GA_ROOT ${GA_ROOT} | DATA ${DATA_DIR} | WORKSPACE ${WORKSPACE_DIR} | port ${PORT}`);
  await refreshCatalogIfChanged(console.log);
  const provider = ['DEEPSEEK_API_KEY', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_MODEL']
    .filter((name) => Boolean(process.env[name]?.trim()));
  console.log(`provider env present: ${provider.length ? provider.join(', ') : 'none (export provider vars in the ssh shell or set them as Railway variables)'}`);
  console.log(`workspace ready: ${workspaceReady() ? 'yes' : 'installing in the background (log: /data/state/workspace-setup.log)'}`);
  console.log('='.repeat(72));
  console.log('Game-Anything Studio — upstream Game-Anything hub + toolchain');
  console.log('  Hub (16 launch games): /hub/');
  console.log('  SSH workspace:         railway ssh -s web  →  cd /data/workspace');
  console.log('  Harness:               claude (Claude Code), dsh (DeepSeek Harness), ga CLI');
  console.log('  Build a game:          see the README quickstart (ga start / claude)');
  console.log('='.repeat(72));
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Game-Anything Studio listening on 0.0.0.0:${PORT} — hub at /hub/, health at /healthz`);
  });
}

await boot();
