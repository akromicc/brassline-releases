// Both profile views use the same public counters. Local saves never enter this path.
const Honors = (() => {
  const tiers = [['Carbón',0],['Cobre',1],['Bronce',3],['Plata',8],['Oro',15],
    ['Esmeralda',25],['Zafiro',40],['Diamante',60],['Maestro',100]];
  const frames = new Map([['forja','Forja'],['marea','Marea'],['eclipse','Eclipse'],['sol','Sol']]);
  const pets = new Map([['locomochila','Locomochila'],['buho','Búho de latón'],['zorro','Zorro de cobre']]);
  const banners = new Map([['','Andén Cero'],['acueducto','Acueducto'],['fundicion','Fundición'],
    ['observatorio','Observatorio'],['aurora','Aurora']]);
  const fmt = n => n.toLocaleString('es-VE');
  const validAlias = value => typeof value === 'string' && /^[A-Za-z0-9_.-]{3,20}$/.test(value);
  const count = n => Number.isSafeInteger(n) && n >= 0;
  const score = r => r && [r.kills,r.deaths,r.assists,r.monsters].every(count);
  const matches = r => r && count(r.matches) && count(r.wins) && r.wins <= r.matches;
  const hero = r => score(r) && typeof r.conductor_id === 'string';

  async function load(api, alias) {
    if (!api || !validAlias(alias)) throw new Error('Invalid lookup');
    const response = await fetch(api + '/api/profile/public/' + encodeURIComponent(alias), {
      credentials:'omit', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(12000)
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('Profile unavailable');
    const p = await response.json();
    if (!matches(p) || !validAlias(p.username) || p.username.toLowerCase() !== alias.toLowerCase() ||
        !score(p) || !count(p.losses) || !count(p.chests) || !count(p.xp) || !count(p.level) || !p.level ||
        !Array.isArray(p.heroes) || !p.heroes.every(h => matches(h) && hero(h)) ||
        !Array.isArray(p.history) || !p.history.every(m => hero(m) && typeof m.victory === 'boolean' &&
          count(m.duration) && count(m.played_at) && m.played_at < 8640000000000)) {
      throw new Error('Invalid public profile');
    }
    p.heroes.sort((a,b) => b.matches - a.matches || b.wins - a.wins);
    return p;
  }

  function tile(sheet, index, columns, content = '') {
    const x = (index % columns) * 100 / (columns - 1);
    const y = Math.floor(index / columns) * 100 / (columns - 1);
    return `<i class="honor-sprite ${sheet}" aria-hidden="true" style="background-position:${x}% ${y}%">${content}</i>`;
  }

  function rankGuide() {
    return `<ol class="rank-guide">${tiers.map(([title, wins], i) =>
      `<li>${tile('ranks',i,3)}<b>${title}</b><small>${wins} ${wins === 1 ? 'victoria' : 'victorias'}</small></li>`).join('')}</ol>`;
  }

  function identity(p, heroes) {
    const rank = tiers.filter(([,limit]) => p.wins >= limit).length - 1;
    const next = tiers[rank + 1];
    const [title] = tiers[rank];
    const custom = frames.get(p.equipped_frame);
    const pet = pets.get(p.equipped_pet);
    const scene = banners.has(p.equipped_banner) ? p.equipped_banner : '';
    const banner = banners.get(scene);
    const bannerX = [...banners.keys()].indexOf(scene) * 100 / (banners.size - 1);
    const companion = pet ? tile('pets',[...pets.keys()].indexOf(p.equipped_pet),3) : '';
    const frame = custom ? tile('atelier',[...frames.keys()].indexOf(p.equipped_frame),2) : tile('frames',rank,3);
    const favorite = p.heroes.find(h => h.matches && heroes.has(h.conductor_id))?.conductor_id;
    const image = favorite
      ? `<img src="art/portrait-${favorite}.jpg" alt="${heroes.get(favorite)}">`
      : '<img src="brassline_logo.svg" alt="Brassline">';
    return `<div class="honor-identity">
      <figure class="honor-banner" style="--banner-x:${bannerX}%">
        <div class="banner-art">
          <div class="honor-portrait" title="Marco de ${custom || title}">${image}${frame}${tile('ranks',rank,3)}</div>
        </div>
        <figcaption>Estandarte · ${banner}</figcaption>
        <button type="button" class="view-banner" popovertarget="full-banner" aria-label="Ampliar estandarte ${banner}"></button>
        <div id="full-banner" popover>
          <div class="banner-art" role="img" aria-label="Estandarte ${banner}"></div>
          <button type="button" popovertarget="full-banner" popovertargetaction="hide">Cerrar</button>
        </div>
      </figure>
      <div class="player-id">
        <div class="tag">${title} · Nivel ${fmt(p.level)}</div>
        <h2>${p.username}</h2>
        <progress max="500" value="${p.xp % 500}" aria-label="Experiencia de este nivel"></progress>
        <div class="player-xp"><b>${p.xp % 500} / 500 XP</b><span>${fmt(p.xp)} XP totales</span></div>
        <p>${next ? 'Avance a ' + next[0] + ' · ' + fmt(p.wins) + ' / ' + next[1] + ' victorias' : 'Rango máximo alcanzado'}</p>
        ${custom || pet ? `<div class="honor-kit">${companion}${[pet,custom && 'Marco de ' + custom].filter(Boolean).join(' · ')}</div>` : ''}
      </div>
    </div>`;
  }

  // Five fabric colors include unearned (grey). Tier IV keeps the gold emblem.
  function award(label, value, icons, goals = [10,50,200,500]) {
    const tier = goals.filter(n => n <= value).length;
    const goal = goals[tier];
    return `<li data-tier="${tier}">
      ${tile('standards',tier,5,tile('medals',icons[tier],4))}
      <div>
        <h3>${label}</h3>
        <strong>${fmt(value)}</strong>
        <p>${['Sin galardón','Galardón I','Galardón II','Galardón III','Galardón IV'][tier]}</p>
        <progress max="${goal || goals[3]}" value="${goal ? value : goals[3]}" aria-label="${label}"></progress>
        <small>${goal ? 'Meta ' + fmt(goal) : 'Nivel máximo'}</small>
      </div>
    </li>`;
  }

  function badges(p) {
    return `<div class="section"><h2>Galardones</h2><i></i></div>
      <ul class="player-badges">
        ${award('Partidas',p.matches,[0,0,3,5,5],[1,25,100,300])}
        ${award('Victorias',p.wins,[1,1,2,4,4],[1,10,50,100])}
        ${award('Bajas',p.kills,[6,6,7,8,8])}
        ${award('Asistencias',p.assists,[9,9,10,11,11])}
        ${award('Monstruos',p.monsters,[12,12,13,14,14])}
      </ul>`;
  }

  function stories(p) {
    const catalog = document.getElementById('honor-stories').content.cloneNode(true);
    const equipped = {
      banner:banners.has(p.equipped_banner) ? p.equipped_banner : '',
      frame:p.equipped_frame, pet:p.equipped_pet
    };
    for (const entry of catalog.querySelectorAll('.story')) {
      const {kind,key} = entry.dataset;
      if (equipped[kind] === key) entry.classList.add('in-use');
      if (kind === 'medal') {
        const goal = Number(entry.dataset.goal);
        const current = p[entry.dataset.stat];
        const caption = entry.querySelector('small');
        if (caption && count(current) && goal > 0) {
          const earned = current >= goal;
          entry.classList.toggle('earned', earned);
          caption.textContent += earned ? ' · Obtenida' : ' · ' + fmt(current) + ' / ' + fmt(goal);
        }
      }
    }
    return `<details class="honor-guide"><summary>Heráldica de Osteria</summary>
      ${catalog.querySelector('.heraldry').outerHTML}
      <a class="chip" href="cronicas.html#heraldica">Ir a Crónicas ↗</a></details>`;
  }

  return {load, validAlias, identity, badges, rankGuide, stories, chest:tile('medals',15,4)};
})();
