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
  const numbers = n => n.toLocaleString('es-VE');
  const ratio = ({wins, matches}) => matches ? Math.round(100 * wins / matches) + ' %' : '—';
  const kd = row => numbers(row.kills) + ' / ' + numbers(row.deaths);
  const monsters = n => numbers(n) + (n === 1 ? ' monstruo' : ' monstruos');
  const time = n => Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
  const date = new Intl.DateTimeFormat('es-VE', {day:'numeric', month:'short', year:'numeric'});
  const invalidAlias = 'Usa de 3 a 20 letras de la A a la Z, números, puntos, guiones o guiones bajos.';
  page.querySelector('form').onsubmit = event => {
    input.value = input.value.trim();
    if (!Honors.validAlias(input.value)) {
      event.preventDefault();
      status.textContent = invalidAlias;
      input.focus();
    }
  };
  // Only interpolate ids and captions from the build-time catalog into links.
  function portrait(id) {
    return heroes.has(id) ? `<a href="${id}.html"><img src="art/portrait-${id}.jpg" alt="" width="64" height="64">${heroes.get(id)}</a>` : 'Conductor desconocido';
  }
  function render(p) {
    const played = p.heroes.filter(h => h.matches);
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
        ${Honors.identity(p,heroes)}
        <div class="player-reward">
          <h3>${Honors.chest}${numbers(p.chests)} ${p.chests === 1 ? 'cofre ganado' : 'cofres ganados'}</h3>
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
      ${Honors.badges(p)}
      <details class="honor-guide"><summary>Rangos por victorias</summary>${Honors.rankGuide()}</details>
      ${Honors.stories(p)}
      <div class="section"><h2>Conductores favoritos</h2><i></i></div>
      ${favorites ? `<ol class="player-picks">${favorites}</ol>` : '<p>Los Conductores más usados aparecerán al registrar la primera partida.</p>'}
      <div class="section"><h2>Partidas recientes</h2><i></i></div>
      ${matches ? `<ol class="player-history">${matches}</ol>` : '<p>Esta cuenta aún no tiene partidas públicas.</p>'}`;
    const button = result.querySelector('.player-reward button');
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
    if (!name) {
      result.innerHTML = '<div class="section"><h2>Rangos por victorias</h2><i></i></div>' + Honors.rankGuide();
      return;
    }
    if (!Honors.validAlias(name)) {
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
      const data = await Honors.load(api, name);
      if (!data) {
        status.textContent = 'No hay un perfil público con ese alias. Revisa el nombre y comprueba que la cuenta esté verificada.';
        return;
      }
      render(data);
      status.textContent = '';
    } catch {
      status.textContent = 'No pudimos consultar este perfil. Vuelve a buscarlo en unos instantes.';
    }
  }
  load();
})();
