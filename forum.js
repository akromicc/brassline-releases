(() => {
  'use strict';
  const root = document.getElementById('forum');
  if (!root) return;
  const official = 'https://brassline.asteby.com';
  if (location.origin !== official && !['localhost', '127.0.0.1'].includes(location.hostname)) {
    root.innerHTML = '<a class="btn" href="https://brassline.asteby.com/foro.html">Abrir el foro oficial ↗</a>';
    root.firstChild.search = location.search;
    return;
  }

  const $ = selector => root.querySelector(selector);
  const esc = value => String(value).replace(/[&<>"']/g, ch => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[ch]);
  const date = new Intl.DateTimeFormat('es', {dateStyle:'medium', timeStyle:'short'});
  const title = document.title;
  const link = (hero, id) => {
    const params = new URLSearchParams();
    if (hero) params.set('hero', hero);
    if (id) params.set('tema', id);
    return 'foro.html' + (params.size ? '?' + params : '');
  };
  const byline = post => `<small><b>${esc(post.author)}</b> · ${date.format(post.created_at * 1000)}</small>`;
  const portrait = id => `<img src="art/portrait-${id}.jpg" alt="" width="60" height="60">`;
  const replies = n => `${n} ${n === 1 ? 'respuesta' : 'respuestas'}`;
  const roster = new Map();
  let hero, topic, session, revision = 0;
  root.innerHTML = `<div class="f-tools">
    <div id="f-session"></div>
    <button type="button" class="btn small" data-act="new">＋ Nuevo tema</button>
  </div>
  <select id="f-filter" aria-label="Filtrar por Conductor"></select>
  <div class="f-layout">
    <div id="f-feed" tabindex="-1" aria-live="polite"></div>
    <aside aria-label="Explorar por Conductor">
      <div class="f-heading"><h3>Conductores</h3><a href="foro.html" data-route>Ver todos</a></div>
      <div id="f-faces"></div><div id="f-selected"></div>
      <p>Comparte estrategias y duda de las teorías, con respeto. Los temas son públicos. Evita publicar datos personales.</p>
    </aside>
  </div>
  <dialog aria-labelledby="f-title">
    <button type="button" data-act="close" aria-label="Cerrar">×</button>
    <h2 id="f-title"></h2>
    <form id="f-login" method="post">
      <p>Accede con tu cuenta verificada de Brassline para participar.</p>
      <label>Alias o correo<input name="identifier" autocomplete="username" required maxlength="254"></label>
      <label>Contraseña<input type="password" name="password" autocomplete="current-password" required></label>
      <button class="btn small">Iniciar sesión</button>
    </form>
    <form id="f-write" method="post">
      <fieldset>
        <label>Conductor<select name="hero"></select></label>
        <label>Título<input name="title" minlength="3" maxlength="100" required></label>
      </fieldset>
      <label>Mensaje<textarea name="body" rows="6" maxlength="2000" required></textarea></label>
      <small>Tu mensaje será público. <span id="f-count"></span></small>
      <button class="btn small">Publicar</button>
    </form>
    <div id="f-error" role="alert"></div>
  </dialog>`;
  const feed = $('#f-feed'), modal = $('dialog'), login = $('#f-login'), write = $('#f-write');
  const alert = $('#f-error');
  let intent = '';

  async function api(path, data, token) {
    const headers = {Accept:'application/json'};
    if (data) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = 'Bearer ' + token;
    const response = await fetch(path, {
      method:data ? 'POST' : 'GET', headers, body:JSON.stringify(data),
      credentials:'omit', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(15000)
    });
    const result = await response.json().catch(() => null);
    if (!result || !response.ok || result.ok === false) {
      const error = new Error(result?.error || 'El servicio no está disponible. Inténtalo de nuevo.');
      error.status = response.status;
      throw error;
    }
    return result;
  }

  function account(user) {
    session = user;
    $('#f-session').innerHTML = user
      ? `<b>${esc(user.name)}</b> · <button data-act="logout">Cerrar sesión</button>`
      : '<button data-act="login">Iniciar sesión</button> para participar';
  }

  function filters() {
    $('#f-filter').innerHTML = '<option value="">Todos los Conductores</option>' + [...roster.values()].map(h =>
      `<option value="${h.id}">${esc(h.name)}</option>`).join('');
    $('#f-filter').value = hero;
    $('#f-faces').innerHTML = [...roster.values()].map(h =>
      `<a href="${link(h.id)}" data-route title="${esc(h.name)}" aria-label="${esc(h.name)}"
        ${hero === h.id ? 'aria-current="true"' : ''}>${portrait(h.id)}</a>`
    ).join('');
    const h = roster.get(hero);
    $('#f-selected').innerHTML = h
      ? `<a href="${hero}.html">${esc(h.name)} · ${esc(h.title || h.role)} ↗</a>` : '';
  }

  function listing(threads) {
    const name = roster.get(hero)?.name;
    feed.innerHTML = `<div class="f-heading"><h3>${name ? 'Temas de ' + esc(name) : 'Última actividad'}</h3>
      <button data-act="reload">Actualizar ↻</button></div>
      <input type="search" aria-label="Buscar en los temas recientes" placeholder="Buscar por tema o autor…">
      <div id="f-threads"></div>`;
    const input = $('input[type=search]');
    const normalized = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    input.oninput = () => {
      const q = normalized(input.value.trim());
      const found = threads.filter(t => normalized(t.title + ' ' + t.author).includes(q));
      $('#f-threads').innerHTML = found.map(t => {
        const h = roster.get(t.hero);
        return `<a class="f-item" data-route href="${esc(link(hero, t.id))}">
          ${h ? portrait(h.id) : '<span class="f-mark" aria-hidden="true">◇</span>'}
          <div><span class="f-label">${h ? esc(h.name) : 'General'}</span>
          <strong>${esc(t.title)}</strong>${byline(t)}</div>
          <span class="f-total">${replies(Number(t.replies))}</span>
        </a>`;
      }).join('') || (q ? '<p>No hay temas que coincidan con tu búsqueda.</p>' :
        `<div class="f-empty"><h3>Abre la primera conversación</h3>
          <p>${name ? '¿Qué técnica de ' + esc(name) + ' cambia el rumbo de una pelea?' : '¿Qué Conductores elegirías para defender la Falla en los últimos minutos?'}</p>
          <button class="btn small" data-act="new">Crear un tema</button></div>`);
    };
    input.oninput();
  }

  function discussion({thread, posts}) {
    document.title = thread.title + ' · Foro de Brassline';
    const h = roster.get(thread.hero);
    feed.innerHTML = `<div class="f-heading">
      <a href="${link(hero)}" data-route>← Volver al foro</a><button data-act="reload">Actualizar ↻</button></div>
      <div class="f-subject">
        ${h ? `<a href="${link(h.id)}" data-route>${portrait(h.id)}${esc(h.name)}</a>` : 'General'}
        <h2>${esc(thread.title)}</h2>
      </div>
      <div class="f-post">${byline(thread)}<p>${esc(thread.body)}</p></div>
      <div class="f-heading"><h3>${replies(posts.length)}</h3>
        <a href="${esc(link(hero, topic))}" data-act="share">Copiar enlace</a></div>
      ${posts.map(p => `<div class="f-post">${byline(p)}<p>${esc(p.body)}</p></div>`).join('')}
      ${posts.length < 200 ? '<button class="btn small" data-act="reply">Responder</button>' :
        '<p>El tema llegó a 200 respuestas. Abre otro para continuar.</p>'}`;
  }

  async function load(focus = false, bottom = false) {
    const current = ++revision;
    document.title = title;
    if (modal.open) modal.close();
    const params = new URLSearchParams(location.search);
    topic = params.get('tema');
    hero = params.get('hero') || '';
    feed.textContent = 'Consultando el foro…';
    try {
      if (!roster.size) {
        const {heroes} = await api('/api/conductors?todos=1');
        if (current !== revision) return;
        for (const h of heroes) if (/^[a-z0-9_]+$/.test(h.id)) roster.set(h.id, h);
      }
      if (!roster.has(hero)) hero = '';
      filters();
      if (topic && !/^[1-9]\d{0,17}$/.test(topic)) throw new Error('Enlace de tema incorrecto.');
      const path = topic ? '/' + topic : hero ? '?hero=' + hero : '';
      const result = await api('/api/forum' + path);
      if (current !== revision) return;
      if (topic) discussion(result);
      else listing(result.threads);
      if (bottom) feed.lastElementChild.scrollIntoView({block:'end'});
      else if (focus) feed.focus();
    } catch (err) {
      if (current !== revision) return;
      feed.innerHTML = '<p role="alert"></p><button data-act="reload">Volver a intentar</button> · <a href="foro.html" data-route>Todos los temas</a>';
      feed.firstChild.textContent = err.status ? err.message : 'No se pudo cargar el foro. Comprueba tu conexión.';
    }
  }

  function showForm() {
    const signingIn = !session;
    login.hidden = !signingIn;
    write.hidden = signingIn;
    $('#f-title').textContent = signingIn ? 'Entrar al foro' : intent === 'new' ? 'Nuevo tema' : 'Responder';
    alert.textContent = '';
    if (!modal.open) modal.showModal();
    (signingIn ? login.elements.identifier : intent === 'new' ? write.elements.title : write.elements.body).focus();
  }

  write.elements.body.oninput = () => {
    $('#f-count').textContent = write.elements.body.value.length + ' / 2000';
  };
  $('#f-filter').onchange = e => {
    history.pushState(null, '', link(e.target.value));
    load();
  };
  let transaction = 0;
  modal.onclose = () => {
    ++transaction;
    login.reset();
    write.reset();
    for (const button of modal.querySelectorAll('form button')) button.disabled = false;
  };
  root.addEventListener('click', async e => {
    const control = e.target.closest('[data-act], [data-route]');
    if (!control || e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    if (control.hasAttribute('data-route')) {
      history.pushState(null, '', control.href);
      return load(true);
    }
    const action = control.dataset.act;
    if (action === 'logout') account(null);
    if (action === 'close') modal.close();
    if (action === 'reload') load();
    if (action === 'share') {
      try {
        await navigator.clipboard.writeText(control.href);
        control.textContent = 'Enlace copiado';
      } catch { control.textContent = control.href; }
    }
    if (['new','reply','login'].includes(action)) {
      intent = action;
      write.reset();
      write.elements.body.oninput();
      write.querySelector('fieldset').disabled = write.querySelector('fieldset').hidden = action !== 'new';
      write.elements.hero.innerHTML = '<option value="">General</option>' + [...roster.values()].map(h =>
        `<option value="${h.id}">${esc(h.name)}</option>`).join('');
      write.elements.hero.value = hero || '';
      showForm();
    }
  });

  modal.addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target, submit = form.querySelector('button');
    if (submit.disabled) return;
    submit.disabled = true;
    alert.textContent = '';
    const fields = Object.fromEntries(new FormData(form));
    const current = ++transaction;
    try {
      if (form === login) {
        const data = await api('/brassline/api/auth/login', fields);
        if (current !== transaction || !modal.open) return;
        if (!data.token || !data.user?.username) throw new Error();
        account({token:data.token, name:data.user.username});
        if (intent === 'login') modal.close();
        else showForm();
      } else {
        const creating = intent === 'new';
        const result = await api('/api/forum' + (creating ? '' : '/' + topic), fields, session.token);
        if (current !== transaction || !modal.open) return;
        modal.close();
        if (creating) history.pushState(null, '', link(fields.hero, result.id));
        load(true, !creating);
      }
    } catch (err) {
      if (current !== transaction || !modal.open) return;
      if (form === write && [401,403].includes(err.status)) {
        account(null);
        showForm();
      }
      alert.textContent = err.status ? err.message : 'No se pudo confirmar la operación. Comprueba tu conexión.';
    } finally {
      if (current === transaction) {
        if (form === login) login.elements.password.value = '';
        submit.disabled = false;
      }
    }
  });
  window.addEventListener('popstate', () => load(true));
  window.addEventListener('pagehide', () => {
    if (modal.open) modal.close();
    account(null);
  });
  account(null);
  load();
})();
