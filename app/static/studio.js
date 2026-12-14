// Game-Anything Studio landing page logic: builder form + build list + catalogue.
const $ = (id) => document.getElementById(id);

async function refresh() {
  let state;
  try {
    const res = await fetch('/api/state', { cache: 'no-cache' });
    state = await res.json();
  } catch {
    $('key-banner').hidden = false;
    $('key-banner').textContent = 'The studio is starting up…';
    return;
  }
  $('cap-turns').textContent = `${state.limits?.maxTurns ?? 8} turns / ${Math.round((state.limits?.maxWallMs ?? 45 * 60000) / 60000)} minutes`;
  const banner = $('key-banner');
  if (state.mode === 'mock') {
    banner.hidden = false;
    banner.className = 'banner info';
    banner.textContent = 'Demo mode: builds run against a mock game factory (no API calls).';
  } else if (!state.keyConfigured) {
    banner.hidden = false;
    banner.className = 'banner warn';
    banner.innerHTML = 'The builder is in guided mode: add your <strong>DEEPSEEK_API_KEY</strong> to build games. ' +
      'Get one at <a href="https://platform.deepseek.com/api_keys" rel="noopener noreferrer">platform.deepseek.com → API keys</a>, ' +
      'then add it on the Railway service Variables tab. The service redeploys automatically and the builder unlocks. ' +
      'Costs are billed to YOUR DeepSeek account.';
    $('build-btn').disabled = true;
  } else {
    banner.hidden = true;
    $('build-btn').disabled = false;
  }

  const grid = $('games-grid');
  grid.replaceChildren();
  $('games-count').textContent = `${state.games.length} playable games in the catalogue`;
  for (const game of state.games) {
    const card = document.createElement('a');
    card.className = 'game-card';
    card.href = game.play;
    card.target = '_blank';
    card.rel = 'noopener noreferrer';
    const title = document.createElement('span');
    title.className = 'game-title';
    title.textContent = game.title;
    card.append(title);
    if (game.generated) {
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.textContent = 'generated';
      card.append(chip);
    }
    grid.append(card);
  }

  const list = $('builds');
  list.replaceChildren();
  for (const build of state.builds) {
    const row = document.createElement('div');
    row.className = 'build-row';
    row.append(Object.assign(document.createElement('span'), { className: 'build-topic', textContent: build.topic }));
    const status = document.createElement('span');
    status.className = `chip chip-${build.status}`;
    status.textContent = build.status === 'failed' ? `failed${build.resumable ? ' (resumable)' : ''}` : build.status;
    row.append(status);
    if (build.turns) row.append(Object.assign(document.createElement('span'), { className: 'build-meta', textContent: `turn ${build.turns}` }));
    if (build.status === 'building') {
      const cancel = document.createElement('button');
      cancel.className = 'btn small';
      cancel.textContent = 'Cancel';
      cancel.onclick = async () => {
        await fetch(`/api/builds/${encodeURIComponent(build.id)}/cancel`, { method: 'POST' });
        refresh();
      };
      row.append(cancel);
    }
    if (build.status === 'done') {
      const play = document.createElement('a');
      play.className = 'btn small';
      play.href = `/play/${encodeURIComponent(build.id)}/game/index.html`;
      play.target = '_blank';
      play.rel = 'noopener noreferrer';
      play.textContent = 'Play';
      row.append(play);
    }
    if (build.error) row.append(Object.assign(document.createElement('div'), { className: 'build-error', textContent: String(build.error).slice(0, 300) }));
    list.append(row);
  }
}

$('build-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const topic = $('topic').value.trim();
  if (!topic) return;
  const hint = $('build-hint');
  hint.textContent = 'Starting build…';
  const res = await fetch('/api/builds', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.ok) {
    hint.textContent = `Build "${topic}" started. This page polls every 8 seconds.`;
    $('topic').value = '';
  } else if (data.error === 'missing_api_key') {
    hint.innerHTML = `Not started: ${data.message} ${data.next_action} — <a href="${data.link}" rel="noopener noreferrer">${data.link}</a>`;
  } else if (data.error === 'build_busy') {
    hint.textContent = `Not started: ${data.message}`;
  } else {
    hint.textContent = `Not started: ${data.message ?? JSON.stringify(data)}`;
  }
  refresh();
});

refresh();
setInterval(refresh, 8000);
