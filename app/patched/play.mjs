import { brand, buildDigestPattern, element, lang, localized, t } from './strings.mjs';

document.documentElement.lang = lang;
document.querySelector('#back').href = localized('../../#games');
document.querySelector('#back').textContent = t.back;
const links = document.querySelector('#language');
links.setAttribute('aria-label', t.gameLanguage);
const status = document.querySelector('#status');
status.textContent = t.playerLoading;

function showError() {
  status.textContent = t.playerError;
  const retry = element('a', t.retry, 'player-retry');
  retry.href = location.href;
  status.append(retry);
}

try {
  const response = await fetch('./launch.json', { cache: 'no-cache' });
  if (!response.ok) throw new Error('No launcher configuration');
  const { id, entry, titles, locales, defaultLocale, stats, buildDigest } = await response.json();
  const url = new URL(entry);
  const local = location.hostname === 'localhost' && url.hostname === '127.0.0.1' && url.protocol === 'http:';
  const remote = url.protocol === 'https:' && location.protocol === 'https:' && url.hostname !== location.hostname;
  // Game-Anything Studio patch: on Railway every game is served from the SAME public
  // origin under /play/<id>/game/... — accept same-origin path entries too.
  const sameOriginPath = url.origin === location.origin && /^\/play\/[a-z0-9-]+\/game\//.test(url.pathname);
  if ((!local && !remote && !sameOriginPath) || url.username || url.password
    || (!url.pathname.startsWith('/game/') && !sameOriginPath)
    || typeof id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
    throw new Error('Game origin is not isolated');
  }
  const params = new URLSearchParams(location.search);
  const requested = params.get('lang');
  const locale = locales.includes(requested) ? requested : defaultLocale;
  const names = new Intl.DisplayNames([locale], { type: 'language' });
  for (const alternate of locales.filter((value) => value !== locale)) {
    const link = element('a', names.of(alternate), 'language');
    link.href = localized(location.href, alternate);
    link.hreflang = alternate;
    links.append(link);
  }
  const title = titles[locale];
  document.querySelector('#game-title').lang = locale;
  document.querySelector('#game-title').dir = 'auto';
  document.querySelector('#game-title').textContent = title;
  document.title = `${title} | ${brand}`;
  const frame = element('iframe');
  frame.title = t.open(title);
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
  frame.referrerPolicy = 'no-referrer';
  const seed = params.get('seed');
  if (/^-?\d+$/.test(seed ?? '') && Number.isSafeInteger(Number(seed))) {
    url.searchParams.set('seed', String(Number(seed)));
  }
  frame.src = localized(url, locale);
  if (local && buildDigest === undefined) {
    // Older loopback preview servers can still display the frame without play telemetry.
    status.remove();
  } else {
    function onReady({ origin, source, data }) {
      if (origin !== url.origin || !frame.contentWindow || source !== frame.contentWindow
        || data?.type !== 'gamehub:ready' || data.id !== id || !buildDigestPattern.test(buildDigest)
        || data.buildDigest !== buildDigest) return;
      clearTimeout(timeout);
      window.removeEventListener('message', onReady);
      status.hidden = true;
      // Send keys to the game, unless the player has already moved focus within the bar.
      if (document.activeElement === document.body) frame.focus({ preventScroll: true });
      if (!stats) return;
      try {
        const origin = new URL(stats);
        if (origin.protocol !== 'https:' || origin.origin !== stats) return;
        void fetch(new URL('/event', origin), {
          method: 'POST', body: JSON.stringify({ game: id, kind: 'play' }),
          credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
          keepalive: true, signal: AbortSignal.timeout(1500),
        }).catch(() => {});
      } catch {}
    }
    const timeout = setTimeout(() => {
      window.removeEventListener('message', onReady);
      showError();
    }, 15000);
    window.addEventListener('message', onReady);
  }
  document.body.append(frame);
} catch {
  showError();
}
