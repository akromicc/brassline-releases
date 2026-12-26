// This page uses only public match data. Never load a save or an account token.
(() => {
  const page = document.querySelector('#player');
  const status = page.querySelector('[role=status]');
  const input = page.querySelector('#alias');
  const result = page.querySelector('#player-result');
  const heroes = new Map(Object.entries(JSON.parse(page.dataset.heroes)));
  const modes = new Map(Object.entries(JSON.parse(page.dataset.modes)));
  const api = page.dataset.api;
  // The account service allows only the official portal origin.
  if (location.hostname === 'akromicc.github.io') {
    page.querySelector('form').action = 'https://brassline.asteby.com/jugador.html';
  }
  const name = new URLSearchParams(location.search).get('alias')?.trim();
  const alias = value => typeof value === 'string' && /^[A-Za-z0-9_.-]{3,20}$/.test(value);
  const count = n => Number.isSafeInteger(n) && n >= 0;
  const numbers = n => n.toLocaleString('es-VE');
  const ratio = ({wins, matches}) => matches ? Math.round(100 * wins / matches) + ' %' : '—';
  const kd = row => numbers(row.kills) + ' / ' + numbers(row.deaths);
  const monsters = n => numbers(n) + (n === 1 ? ' monstruo' : ' monstruos');
  const time = n => Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
  const date = new Intl.DateTimeFormat('es-VE', {day:'numeric', month:'short', year:'numeric'});
  const validStats = row => row && count(row.matches) && count(row.wins) && row.wins <= row.matches;
  const score = row => [row.kills,row.deaths,row.assists,row.monsters].every(count);
  const validScore = row => row && score(row) && typeof row.conductor_id === 'string';
  const ranks = new Map([['Cobre',0],['Bronce',3],['Plata',8],['Oro',15],['Esmeralda',25],
    ['Zafiro',40],['Diamante',60],['Maestro',100]]);
  const invalidAlias = 'Usa de 3 a 20 letras de la A a la Z, números, puntos, guiones o guiones bajos.';
  page.querySelector('form').onsubmit = event => {
    input.value = input.value.trim();
    if (!alias(input.value)) {
      event.preventDefault();
      status.textContent = invalidAlias;
      input.focus();
    }
  };

  function valid(p) {
    return validStats(p) && alias(p.username) && name.toLowerCase() === p.username.toLowerCase() &&
      score(p) && count(p.losses) && ranks.has(p.rank) &&
      count(p.chests) && count(p.xp) && count(p.level) && p.level > 0 &&
      Array.isArray(p.heroes) && p.heroes.every(h => validStats(h) && validScore(h)) &&
      Array.isArray(p.history) && p.history.every(m => validScore(m) && typeof m.victory === 'boolean' &&
        count(m.duration) && count(m.played_at) && m.played_at < 8640000000000);
  }

  // Only interpolate ids and captions from the build-time catalog into links.
  function portrait(id) {
    return heroes.has(id) ? `<a href="${id}.html"><img src="art/portrait-${id}.jpg" alt="" width="64" height="64">${heroes.get(id)}</a>` : 'Conductor desconocido';
  }

  function badge(title, value, icon, goals = [10,50,200]) {
    const tier = goals.filter(goal => value >= goal).length;
    const next = goals[tier];
    return `<li data-tier="${tier}">
      <svg viewBox="0 0 48 54" aria-hidden="true">
        <path d="M24 2 45 12V32L24 52 3 32V12Z" fill="currentColor" fill-opacity=".12"/>
        <path d="${icon}" fill="none" stroke-linejoin="round" stroke-linecap="round" stroke-width="2.4"/>
      </svg>
      <div><h3>${title}</h3><strong>${numbers(value)}</strong>
        <p>${tier ? 'Insignia ' + ['','I','II','III'][tier] : 'Sin insignia'}${next ? ' · Meta ' + next : ' · Máxima'}</p>
      </div></li>`;
  }

  function render(p) {
    const played = p.heroes.filter(h => h.matches).sort((a,b) => b.matches - a.matches || b.wins - a.wins);
    const nextRank = [...ranks].find(([,limit]) => p.wins < limit);
    const xp = p.xp % 500;
    const favorites = played.slice(0,3).map(h => `
      <li>${portrait(h.conductor_id)}
        <span>${numbers(h.matches)} ${h.matches === 1 ? 'partida' : 'partidas'} · ${ratio(h)} de victorias</span>
        <span>${kd(h)} K/D · ${numbers(h.assists)} asist. · ${monsters(h.monsters)}</span>
      </li>`).join('');
    const matches = p.history.slice(0,20).map(m => {
      const playedAt = new Date(m.played_at * 1000);
      return `<li class="${m.victory ? 'won' : 'lost'}">
        <strong>${m.victory ? 'Victoria' : 'Derrota'}</strong>
        ${portrait(m.conductor_id)}
        <span>${modes.get(m.mode_id) || 'Otro modo'}</span>
        <b>${kd(m)} K/D</b>
        <span>${numbers(m.assists)} asist. · ${monsters(m.monsters)}</span>
        <time datetime="PT${m.duration}S">${time(m.duration)}</time>
        <time datetime="${playedAt.toISOString()}">${date.format(playedAt)}</time>
      </li>`;
    }).join('');
    document.title = p.username + ' · Perfil público | Brassline';
    result.innerHTML = `
      <div class="player-summary">
        <div class="player-id">
          <div class="tag">${p.rank} · Nivel ${numbers(p.level)}</div>
          <h2>${p.username}</h2>
          <progress value="${xp}" max="500" aria-label="Experiencia de este nivel"></progress>
          <div class="player-xp"><b>${xp} / 500 XP</b><span>${numbers(p.xp)} XP totales</span></div>
          <p>${nextRank ? 'Próximo rango · ' + nextRank[0] + ' con ' + nextRank[1] + ' victorias' : 'Rango máximo alcanzado'}</p>
        </div>
        <div class="player-reward">
          <h3>${numbers(p.chests)} ${p.chests === 1 ? 'cofre ganado' : 'cofres ganados'}</h3>
          <p>Cada partida suma 100 XP y cada victoria añade otros 100. Al subir de nivel recibes un cofre de 150 engranajes.</p>
          <button class="chip" type="button">Copiar enlace</button>
          <input type="url" readonly hidden aria-label="Enlace al perfil">
        </div>
      </div>
      <dl>
        <div><dt>Partidas</dt><dd>${numbers(p.matches)}</dd></div>
        <div><dt>Victorias</dt><dd>${numbers(p.wins)}</dd></div>
        <div><dt>Derrotas</dt><dd>${numbers(p.losses)}</dd></div>
        <div><dt>Tasa de victoria</dt><dd>${ratio(p)}</dd></div>
        <div><dt>Bajas / Muertes</dt><dd>${kd(p)}</dd></div>
      </dl>
      <div class="section"><h2>Insignias</h2><i></i></div>
      <ul class="player-badges">
        ${badge('Victorias',p.wins,'M16 13H32V21Q24 37 16 21ZM24 28V36M18 36H30M16 16H10Q10 24 18 24M32 16H38Q38 24 30 24',[3,15,100])}
        ${badge('Asistencias',p.assists,'M21 13H27V21H35V28H27V36H21V28H13V21H21Z')}
        ${badge('Monstruos',p.monsters,'M13 23 10 13 20 19H28L38 13 35 23V29L24 39 13 29ZM17 25 21 27M31 25 27 27M20 35 24 31 28 35')}
        ${badge('Bajas',p.kills,'M16 32 29 14 35 12 34 19 18 34ZM12 28 22 38M16 34 12 38')}
      </ul>
      <div class="section"><h2>Conductores favoritos</h2><i></i></div>
      ${favorites ? `<ol class="player-picks">${favorites}</ol>` : '<p>Los Conductores más usados aparecerán al registrar la primera partida.</p>'}
      <div class="section"><h2>Partidas recientes</h2><i></i></div>
      ${matches ? `<ol class="player-history">${matches}</ol>` : '<p>Esta cuenta aún no tiene partidas públicas.</p>'}`;
    const button = result.querySelector('button');
    const link = new URL('jugador.html', location.href);
    link.searchParams.set('alias', p.username);
    button.onclick = async () => {
      try {
        await navigator.clipboard.writeText(link.href);
        button.textContent = 'Enlace copiado';
      } catch {
        const field = result.querySelector('input');
        field.hidden = false;
        field.value = link.href;
        field.select();
        button.textContent = 'Copiar manualmente';
      }
    };
  }

  async function load() {
    if (!name) return;
    if (!alias(name)) {
      status.textContent = invalidAlias;
      return;
    }
    if (location.hostname === 'akromicc.github.io') {
      location.replace('https://brassline.asteby.com/jugador.html?alias=' + encodeURIComponent(name));
      return;
    }
    input.value = name;
    if (!api) {
      status.textContent = 'La consulta de perfiles está desactivada temporalmente.';
      return;
    }
    status.textContent = 'Buscando perfil…';
    try {
      const response = await fetch(api + '/api/profile/public/' + encodeURIComponent(name), {
        credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000)
      });
      if (response.status === 404) {
        status.textContent = 'No hay un perfil público con ese alias. Revisa el nombre y comprueba que la cuenta esté verificada.';
        return;
      }
      if (!response.ok) throw new Error('Profile unavailable');
      const data = await response.json();
      if (!valid(data)) throw new Error('Invalid public profile');
      render(data);
      status.textContent = '';
    } catch {
      status.textContent = 'No pudimos consultar este perfil. Vuelve a buscarlo en unos instantes.';
    }
  }

  load();
})();
