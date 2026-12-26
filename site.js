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
    ['concepto','version','Galería','Arte conceptual']
  ];
  const dots = [...document.querySelectorAll('#slides button')];
  const dialog = $('dialog'), video = $('video');
  let current=0, timer;
  const stop = () => clearInterval(timer);
  function show(n,manual=true) {
    if(manual) stop();
    current=(n+list.length)%list.length;
    const [pic,key,name,title]=list[current];
    const old=$('.back'), layer=old.cloneNode(false);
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
  function filter(){
    let count=0;
    document.querySelectorAll('[data-role]').forEach(card=>{
      card.hidden=(!plain(card.textContent).includes(plain($('#search').value.trim())) ||
        ($('#role').value && card.dataset.role!==$('#role').value));
      if(!card.hidden) count++;
    });
    $('output').textContent=count?count+' de 24':'Sin coincidencias';
  }
  $('#search').oninput=$('#role').onchange=filter;
  filter();
}
