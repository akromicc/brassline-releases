// Account snapshots are read-only. Only local save copies can be edited.
(() => {
  const root = document.querySelector('#profile');
  if (!root) return;
  const get = selector => root.querySelector(selector);
  const html = value => String(value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
  const fmt = n => n.toLocaleString('es-VE');
  const object = o => o && typeof o === 'object' && !Array.isArray(o);
  const count = n => Number.isSafeInteger(n) && n >= 0;
  const key = k => typeof k === 'string' && /^[a-z][a-z0-9_]*$/.test(k);
  const mapOf = (o, test) => object(o) && Object.entries(o).every(([k,v]) => key(k) && test(v));
  let heroes, skins, save, active, fileName, dirty;

  function secureApi() {
    if (location.protocol !== 'https:' || !root.dataset.api) return null;
    try {
      const url = new URL(location.hostname==='akromicc.github.io'?'https://get.asteby.com/brassline':root.dataset.api);
      if (url.protocol === 'https:' && !url.username && !url.password) return url.origin + (url.pathname === '/brassline' ? '/brassline' : '');
    } catch { /* Invalid configuration keeps cloud access disabled. */ }
    return null;
  }

  function valid(p) {
    return object(p) && (p.alias === undefined || typeof p.alias === 'string') &&
      [p.gears, p.wins, p.matches_played].every(count) && p.wins <= p.matches_played &&
      [true, false, undefined].includes(p.wasd_movement) &&
      mapOf(p.mastery_xp, count) && mapOf(p.equipped_skins, key) &&
      mapOf(p.unlocked_skins, entries => Array.isArray(entries) && entries.every(key));
  }

  const xp = hero => save.mastery_xp[hero.id] ?? 0;
  const level = hero => Math.min(10, 1 + Math.floor(xp(hero) / 180));
  const owned = skin => skin.id === 'clasico' || level(active) >= skin.mastery_req ||
    save.unlocked_skins[active.id]?.includes(skin.id);
  const equipped = () => skins.find(s => s.id === save.equipped_skins[active.id] && owned(s))?.id ?? 'clasico';

  function open(profile, filename = null) {
    if (!valid(profile)) throw new Error('Invalid profile');
    save = profile;
    fileName = filename;
    dirty = false;
    active = [...heroes].sort((a,b) => xp(b) - xp(a))[0];
    dashboard();
  }

  function start() {
    save = active = fileName = null;
    dirty = false;
    const origin = secureApi();
    root.innerHTML = `
      <div class="pf-layout">
        <div class="pf-sheet">
          <small>Partida local</small>
          <h2>Abre tu guardado</h2>
          <p>Consulta tu rendimiento, cambia los controles y equípate con los Engranajes que ganaste jugando.</p>
          <button id="pf-import" type="button">Elegir archivo JSON</button>
          <input type="file" hidden accept=".json,application/json">
          <p>El archivo se procesa en esta pestaña. Descarga una copia para conservar tus cambios.</p>
          <details><summary>¿Dónde está mi guardado?</summary>
            <p>Busca la carpeta de Brassline dentro de la ruta de Godot de tu sistema.</p>
            <p>Windows<br><code>%APPDATA%\\Godot\\app_userdata</code></p>
            <p>Linux<br><code>~/.local/share/godot/app_userdata</code></p>
            <p>macOS<br><code>~/Library/Application Support/Godot/app_userdata</code></p>
            <p>Abre <code>brassline_profile.json</code> o el archivo <code>brassline_…json</code> de tu alias. Evita elegir archivos de sesión.</p>
          </details>
        </div>
        <div class="pf-sheet pf-cloud">
          <small>Cuenta de Brassline</small>
          ${origin ? `<h2>Inicia sesión</h2>
            <p>Consulta la última copia sincronizada desde el juego. Solo lectura.</p>
            <form>
              <label>Usuario o correo<input required autocomplete="username" maxlength="254"></label>
              <label>Contraseña<input required type="password" autocomplete="current-password"></label>
              <button>Ver estadísticas</button>
            </form>` : `<h2>Perfil en la nube</h2>
            <p>El inicio de sesión web está desactivado hasta que el servidor de cuentas tenga una conexión segura.</p>
            <p>Si ya jugaste en este equipo, puedes abrir la copia local de tu perfil.</p>`}
        </div>
      </div>
      <p class="pf-alert" role="alert"></p>`;
    const input = get('[type=file]');
    const alert = get('[role=alert]');
    const form = get('form');
    const busy = state => root.querySelectorAll('button,input').forEach(el => el.disabled = state);
    get('#pf-import').onclick = () => input.click();
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      busy(true);
      try {
        if (file.size > 1024 * 1024) throw new Error('Oversized file');
        open(JSON.parse(await file.text()), file.name);
      } catch {
        input.value = '';
        alert.textContent = 'Elige un guardado de Brassline válido en formato JSON de hasta 1 MB.';
        busy(false);
      }
    };
    if (form) form.onsubmit = async event => {
      event.preventDefault();
      const [login, password] = form.querySelectorAll('input');
      busy(true);
      alert.textContent = 'Consultando el perfil…';
      try {
        const response = await fetch(origin + '/api/auth/login', {
          method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store',
          headers: {'Content-Type': 'application/json'}, signal: AbortSignal.timeout(15000),
          body: JSON.stringify({identifier: login.value.trim(), password: password.value})
        });
        const result = await response.json();
        if (!response.ok || !result.ok) {
          alert.textContent = result.error || 'Revisa tus datos de acceso.';
          return;
        }
        const {matches, mastery, ...rest} = result.profile;
        open({...rest, alias: result.user.username, matches_played: matches, mastery_xp: mastery});
      } catch {
        alert.textContent = 'No se pudo cargar tu perfil. Inténtalo de nuevo más tarde.';
      } finally {
        password.value = '';
        if (form.isConnected) busy(false);
      }
    };
  }

  async function showHonors(alias) {
    const panel = get('#pf-honors');
    // A local save's alias is private, even if it resembles an online username.
    if (!panel || fileName) return;
    try {
      const record = await Honors.load(secureApi(), alias);
      if (!panel.isConnected) return;
      if (!record) {
        panel.textContent = 'Los galardones oficiales requieren una cuenta verificada.';
        return;
      }
      const roster = new Map(heroes.map(hero => [hero.id,hero.name]));
      panel.innerHTML = `<h3>Progreso oficial</h3>
        ${Honors.identity(record,roster)}
        ${Honors.badges(record)}
        <details class="honor-guide"><summary>Rangos por victorias</summary>${Honors.rankGuide()}</details>
        ${Honors.stories(record)}`;
    } catch {
      panel.textContent = 'No se pudo cargar el progreso oficial. Puedes consultar tu guardado sincronizado.';
    }
  }

  function dashboard() {
    const matches = save.matches_played;
    const ratio = matches ? (100 * save.wins / matches).toLocaleString('es-VE', {maximumFractionDigits: 1}) + ' %' : '—';
    const ordered = [...heroes].sort((a,b) => xp(b) - xp(a));
    root.innerHTML = `
      <div class="pf-bar"><div>
        <small>${fileName ? 'Copia local' : 'Nube · Solo lectura'}</small>
        <h2>${html(save.alias || 'Conductor')}</h2>
      </div>
      ${fileName ? '' : `<a class="chip" href="jugador.html?alias=${encodeURIComponent(save.alias)}">Ver perfil público e historial ↗</a>`}
      <button class="pf-alt" id="pf-close">Cerrar perfil</button></div>
      <dl class="pf-stats">
        <div><dt>Partidas</dt><dd>${fmt(matches)}</dd></div>
        <div><dt>Victorias</dt><dd>${fmt(save.wins)}</dd></div>
        <div><dt>% de victorias</dt><dd>${ratio}</dd></div>
        <div><dt>Engranajes</dt><dd id="pf-gears">${fmt(save.gears)}</dd></div>
      </dl>
      ${fileName ? '' : '<section id="pf-honors">Cargando progreso oficial…</section>'}
      <div class="pf-layout">
        <div class="pf-sheet">
          <label>Maestría por conductor<select>${ordered.map(h => `
            <option value="${h.id}">${html(h.name)} · Nivel ${level(h)} · ${fmt(xp(h))} XP</option>`).join('')}
          </select></label>
          <div id="pf-hero"></div>
          <label><input type="checkbox" ${save.wasd_movement ? 'checked' : ''} ${fileName ? '' : 'disabled'}> Movimiento con WASD</label>
          ${fileName ? `<button id="pf-download">Descargar copia</button>
            <p role="status">Los cambios solo afectan a esta copia.</p>
            <details><summary>Aplicar los cambios al juego</summary>
              <p>Cierra el juego y guarda el original en otra carpeta. Coloca la copia en su lugar con el mismo nombre de archivo. La sincronización de la nube puede cambiar el progreso local.</p>
            </details>` : '<p>Para modificar este perfil, abre su guardado local.</p>'}
        </div>
        <div class="pf-sheet">
          <small>Forja de aspectos</small>
          <h2 id="pf-shop-title"></h2>
          <div id="pf-shop"></div>
        </div>
      </div>`;
    if (!fileName) showHonors(save.alias);
    get('#pf-close').onclick = () => {
      if (!dirty || confirm('Hay cambios sin descargar. ¿Cerrar y descartarlos?')) start();
    };
    get('select').onchange = event => {
      active = heroes.find(h => h.id === event.target.value);
      renderHero();
    };
    if (fileName) {
      get('[type=checkbox]').onchange = event => {
        save.wasd_movement = event.target.checked;
        changed('Controles actualizados.');
      };
      get('#pf-download').onclick = () => {
        const url = URL.createObjectURL(new Blob([JSON.stringify(save, null, 2)], {type: 'application/json'}));
        const link = document.createElement('a');
        link.href = url;
        link.download = fileName.replace(/\.json$/i, '') + '-copia.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        dirty = false;
        get('[role=status]').textContent = 'Descarga solicitada. Conserva el guardado original como respaldo.';
      };
    }
    renderHero();
  }

  function changed(message) {
    dirty = true;
    get('[role=status]').textContent = message + ' Descarga la copia para guardar.';
  }

  function renderHero() {
    const amount = xp(active);
    const maxed = level(active) === 10;
    get('#pf-hero').innerHTML = `
      <img src="${html(active.portrait)}" alt="" width="88" height="88">
      <div><small>Maestría · Nivel ${level(active)}</small>
        <h3>${html(active.name)}</h3>
        <progress aria-label="Progreso de nivel" max="180" value="${maxed ? 180 : amount % 180}"></progress>
        <span>${maxed ? 'Nivel máximo' : (180 - amount % 180) + ' XP para subir'}</span>
      </div>`;
    get('#pf-shop-title').textContent = active.name;
    get('#pf-shop').innerHTML = skins.map(s => {
      const wearing = s.id === equipped();
      const available = owned(s);
      const lack = s.cost_gears - save.gears;
      const action = wearing ? 'Equipado' : available ? 'Equipar' : lack > 0 ? 'Faltan ' + fmt(lack) : 'Comprar';
      return `<div class="pf-skin">
        <div><small>${html(s.tier)}</small><h3>${html(s.name)}</h3>
          <span>${available ? html(s.desc) : fmt(s.cost_gears) + ' Engranajes o nivel ' + s.mastery_req}</span>
        </div>
        ${fileName ? `<button data-skin="${s.id}" ${wearing || (!available && lack > 0) ? 'disabled' : ''}>${action}</button>`
          : `<span>${wearing ? 'Equipado' : available ? 'Disponible' : 'Bloqueado'}</span>`}
      </div>`;
    }).join('');
    root.querySelectorAll('[data-skin]').forEach(button => {
      const skin = skins.find(s => s.id === button.dataset.skin);
      button.parentElement.style.borderLeftColor = skin.accent;
      button.onclick = () => {
        if (!fileName || equipped() === skin.id) return;
        if (!owned(skin)) {
          if (save.gears < skin.cost_gears || !confirm(`¿Gastar ${fmt(skin.cost_gears)} Engranajes en ${skin.name} para ${active.name} y equiparlo en esta copia?`)) return;
          save.gears -= skin.cost_gears;
          (save.unlocked_skins[active.id] ??= []).push(skin.id);
          get('#pf-gears').textContent = fmt(save.gears);
        }
        save.equipped_skins[active.id] = skin.id;
        changed(`${active.name} lleva ${skin.name}.`);
        renderHero();
      };
    });
  }

  root.textContent = 'Cargando conductores…';
  fetch('roster.json').then(response => response.json()).then(data => {
    heroes = data.heroes;
    skins = data.skins;
    if (!heroes.length || !heroes.every(h => key(h.id)) ||
        !skins.some(s => s.id === 'clasico') ||
        !skins.every(s => key(s.id) && count(s.cost_gears) && count(s.mastery_req))) {
      throw new Error('Invalid roster');
    }
    start();
  }).catch(() => { root.textContent = 'No se pudo cargar el catálogo. Recarga la página para reintentar.'; });
})();
