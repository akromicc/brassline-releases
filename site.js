const $ = selector => document.querySelector(selector);
const live=$('[data-live]');
if(live){
  const update=async()=>{
    if(document.hidden)return;
    try{
      const response=await fetch((location.hostname==='akromicc.github.io'?'https://get.asteby.com':location.origin)+'/brassline/status',{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(8000)});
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
  const statsSource=location.hostname==='brassline.asteby.com'?'/api/conductors':'roster.json';
  fetch(statsSource).then(r=>{if(!r.ok)throw Error();return r.json()}).catch(()=>fetch('roster.json').then(r=>r.json())).then(({heroes})=>{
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
const picks=$('[data-picks]');
if(picks && location.hostname!=='akromicc.github.io'){
  const read=async url=>{
    const res=await fetch(url,{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(8000)});
    if(!res.ok)throw Error();
    return res.json();
  };
  const id=picks.dataset.picks;
  const update=()=>{
    if(document.hidden)return;
    read('/api/conductors').then(({heroes})=>{
      const row=heroes.find(h=>h.id===id);
      if(!row)return;
      document.querySelectorAll('[data-stat]').forEach(cell=>{
        const value=row.stats?.[cell.dataset.stat];
        if(Number.isFinite(value))cell.textContent=value;
      });
      if(row.role && row.difficulty)$('[data-role-summary]').textContent=row.role+' · Dificultad '+row.difficulty.toLowerCase();
    }).catch(()=>{});
    read('/brassline/stats').then(data=>{
      if(!Number.isSafeInteger(data.matches)||data.matches<0)return;
      const n=data.picks[id]??0;
      if(!Number.isSafeInteger(n)||n<0)return;
      picks.textContent=data.matches?
        'Selecciones al inicio de partida · '+n+' en '+(data.matches===1?'1 partida registrada':data.matches+' partidas registradas')+' en las salas oficiales.':
        'Las selecciones de este Conductor aparecerán cuando empiece la primera partida en las nuevas salas.';
    }).catch(()=>{});
  };
  update();
  document.addEventListener('visibilitychange',update);
  setInterval(update,60000);
}
