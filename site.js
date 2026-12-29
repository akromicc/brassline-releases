const $ = selector => document.querySelector(selector);
$('#menu').onclick = () => {
  const expanded = $('#nav').classList.toggle('open');
  $('#menu').setAttribute('aria-expanded', expanded);
};
if ($('#hero')) {
  const list = [
    ['falla','bram','Bram','Caldera Viviente'],
    ['estrella','oda','Oda','Ingeniera de Centinelas'],
    ['ballesta','tala','Tala','Ballesta de Resorte'],
  ];
  const dots = [...document.querySelectorAll('#slides button')];
  const dialog = $('dialog'), video = $('video');
  let current=0, timer;
  const stop = () => clearInterval(timer);
  function show(n,manual=true) {
    if(manual) stop();
    current=(n+list.length)%list.length;
    const [pic,key,name,title]=list[current];
    const old=[...document.querySelectorAll('.back')].pop(), layer=old.cloneNode(false);
    layer.style.backgroundImage='url(art/'+pic+'.jpg)';
    layer.style.opacity=0;
    old.after(layer);
    requestAnimationFrame(()=>requestAnimationFrame(()=>layer.style.opacity=1));
    setTimeout(()=>old.remove(),490);
    dots.forEach((dot,i)=>dot.setAttribute('aria-pressed',i===current));
    $('#subject').href=key+'.html';
    $('#subject').innerHTML=name+' <span>/</span> '+title+' ↗';
  }
  dots.forEach((dot,i)=>dot.onclick=()=>show(i));
  $('#next').onclick=()=>show(current+1);
  $('#prev').onclick=()=>show(current-1);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    timer=setInterval(()=>{if(!document.hidden)show(current+1,false)},8000);
  }
  $('#hero').addEventListener('focusin',stop);
  $('#hero').addEventListener('pointerdown',stop);
  $('#play').onclick=()=>{stop();dialog.showModal();video.play().catch(()=>{});};
  $('#close').onclick=()=>dialog.close();
  dialog.onclose=()=>video.pause();
  dialog.onclick=ev=>{if(ev.target===dialog)dialog.close()};
}
if ($('#search')) {
  const plain=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const schools = [...document.querySelectorAll('[data-faction]')];
  let selected = location.hash.slice(1);
  if(!schools.some(el=>el.dataset.faction===selected))selected='';
  schools.forEach(el=>el.onclick=()=>{
    selected=el.dataset.faction===selected?'':el.dataset.faction;
    history.replaceState(null,'',location.pathname+(selected?'#'+selected:''));
    filter();
  });
  function filter(){
    schools.forEach(el=>el.setAttribute('aria-pressed',el.dataset.faction===selected));
    let count=0;
    document.querySelectorAll('[data-role]').forEach(card=>{
      card.hidden=((selected && card.dataset.school!==selected) || !plain(card.textContent).includes(plain($('#search').value.trim())) ||
        ($('#role').value && card.dataset.role!==$('#role').value) ||
        ($('#wave').value && card.dataset.wave!==$('#wave').value));
      if(!card.hidden) count++;
    });
    $('output').textContent=count?count+' de '+document.querySelectorAll('[data-role]').length:'Sin coincidencias';
  }
  $('#search').oninput=$('#role').onchange=$('#wave').onchange=filter;
  filter();
}
const live=$('[data-live]');
if(live){
  const update=async()=>{
    if(document.hidden)return;
    try{
      const response=await fetch((location.hostname==='brassline.asteby.com'?location.origin:'https://get.asteby.com')+'/brassline/status',{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(8000)});
      if(!response.ok)throw Error();
      const s=await response.json();
      if(typeof s.online!=='boolean')throw Error();
      live.dataset.state=s.online?'on':'off';
      const rooms=s.rooms_count??(s.players_count?1:0);
      const players=s.players_count===1?'1 jugador':s.players_count+' jugadores';
      live.textContent=s.online?'Servidor en línea · '+players+' · '+(rooms===1?'1 sala activa':rooms+' salas activas'):'Servidor fuera de línea';
    }catch{
      live.dataset.state='unknown';
      live.textContent='Estado del servidor no disponible';
    }
  };
  update();
  setInterval(update,60000);
}
if($('#duo')){
  const boxes=[...document.querySelectorAll('#duo select')];
  const params=new URLSearchParams(location.search);
  const result=$('#compare-results');
  const stats={hp:'Vida',atk:'Ataque',arm:'Armadura',speed:'Velocidad',range:'Alcance',vapor:'Vapor',atk_cd:'Tiempo entre ataques (s)'};
  const load=url=>fetch(url).then(r=>{if(!r.ok)throw Error();return r.json()});
  // La API solo publica parte del plantel: completa sus cifras sobre el catálogo estático.
  const live=location.hostname==='brassline.asteby.com'?load('/api/conductors?todos=1').catch(()=>({heroes:[]})):Promise.resolve({heroes:[]});
  Promise.all([load('roster.json'),live]).then(([base,current])=>{
    const fresh=new Map(current.heroes.map(h=>[h.id,h]));
    const heroes=base.heroes.map(h=>({...h,...fresh.get(h.id)}));
    for(const hero of heroes)hero.portrait='art/portrait-'+hero.id+'.jpg';
    const roster=new Map(heroes.map(h=>[h.id,h]));
    const left=roster.has(params.get('izq'))?params.get('izq'):'bram';
    boxes[0].value=left;
    boxes[1].value=roster.has(params.get('der'))?params.get('der'):(left==='tala'?'bram':'tala');
    const render=()=>{
      const [a,b]=boxes.map(select=>{
        const h=roster.get(select.value), link=select.parentNode.nextElementSibling;
        link.href=h.id+'.html';
        link.querySelector('img').src=h.portrait;
        link.querySelector('span').textContent=h.role+' ↗';
        return h;
      });
      result.innerHTML=Object.entries(stats).map(([stat,name])=>{
        const max=Math.max(...heroes.map(h=>h.stats[stat]));
        const bar=h=>'<i style="width:'+100*h.stats[stat]/max+'%"></i>';
        return '<div><strong>'+a.stats[stat]+'</strong><span>'+name+'</span><strong>'+b.stats[stat]+'</strong></div><div class="meter"><div>'+bar(a)+'</div><div>'+bar(b)+'</div></div>';
      }).join('');
      if(a.id===b.id)result.prepend('Has elegido al mismo Conductor en ambos lados.');
    };
    boxes.forEach(select=>select.onchange=()=>{
      history.replaceState(null,'','?izq='+boxes[0].value+'&der='+boxes[1].value);
      render();
    });
    render();
  }).catch(()=>{result.textContent='No se pudieron cargar los atributos.'});
}
if($('#position')){
  const roster=[...document.querySelectorAll('.roster a')];
  let start=0;
  function paginate(dir){
    const size=innerWidth<=760?4:innerWidth<=1100?4:6;
    start=(Math.floor(start/size)*size+size*dir+roster.length)%roster.length;
    roster.forEach((a,i)=>a.hidden=i<start||i>=start+size);
    $('#position').textContent=(start+1)+'–'+(start+size)+' de '+roster.length;
  }
  $('#before').onclick=()=>paginate(-1);
  $('#after').onclick=()=>paginate(1);
  addEventListener('resize',()=>paginate(0));
  paginate(0);
}
const picks=$('[data-picks]');
if(picks && location.hostname==='brassline.asteby.com'){
  fetch('/brassline/stats',{cache:'no-store'}).then(r=>r.json()).then(data=>{
    if(!Number.isInteger(data.matches))return;
    const n=data.picks[picks.dataset.picks]||0;
    picks.textContent=data.matches?
      'Selecciones al inicio de partida · '+n+' en '+(data.matches===1?'1 partida registrada':data.matches+' partidas registradas')+' en las salas oficiales.':
      'Las selecciones de este Conductor aparecerán cuando empiece la primera partida en las nuevas salas.';
  }).catch(()=>{});
}
