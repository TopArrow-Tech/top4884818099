'use strict';
const api=(method,args={})=>window.chrono.call(method,args);
const $=(s,root=document)=>root.querySelector(s);
const $$=(s,root=document)=>[...root.querySelectorAll(s)];
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const state={language:'zh',version:'1.0.0',paintVersion:0,view:'home',albumId:null,albums:[],sources:[],settings:{},filter:{sort:'timeDesc'},count:0,generation:0,pages:new Map(),requests:new Set(),columns:4,width:0,granularity:'month',viewer:null};
const t=k=>window.STRINGS[state.language][k]||k;
const fmt=n=>Number(n).toLocaleString(state.language==='zh'?'zh-CN':'en-US');
const bytes=n=>{const v=Number(n||0);return v>=1024**3?(v/1024**3).toFixed(2)+' GB':v>=1024**2?(v/1024**2).toFixed(1)+' MB':(v/1024).toFixed(1)+' KB';};
const mediaURL=(p,mode='thumb')=>`chrono://${mode}/${p.id}?v=${encodeURIComponent(p.revision||'')}&cache=2`;
function bindThumbnailImage(img){
  const frame=img.parentElement;let retries=0,retryTimer=null;
  const loaded=()=>{if(!img.isConnected||!img.naturalWidth)return;clearTimeout(retryTimer);retryTimer=null;img.classList.remove('hidden');frame.classList.add('is-loaded');frame.classList.remove('is-error');};
  const failed=()=>{if(!img.isConnected||retryTimer)return;frame.classList.remove('is-loaded');if(retries<2){retries++;retryTimer=setTimeout(()=>{retryTimer=null;if(!img.isConnected)return;const url=new URL(img.src);url.searchParams.set('retry',retries);img.src=url.href;},retries===1?600:1400);return;}img.classList.add('hidden');frame.classList.add('is-error');const label=frame.querySelector('.media-fallback small,.cover-icon small');if(label)label.textContent=t('thumbUnavailable');};
  img.addEventListener('load',loaded);img.addEventListener('error',failed);
  // Memory/disk-cache hits can complete before event handlers are attached.
  if(img.complete){if(img.naturalWidth)loaded();else failed();}
}
let toastTimer,searchTimer,gridRAF,resizeObserver,lastRefresh=0,jobTimer,sidebarCleanup;
function toast(text){$('#toast').textContent=text;$('#toast').classList.add('visible');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').classList.remove('visible'),4000);}
function report(e){toast(e.message?.includes('SOURCE_OFFLINE')?t('offlineOriginal'):t('error')+': '+(e.message||e));}
function run(fn){return (...args)=>Promise.resolve().then(()=>fn(...args)).catch(report);}
function currentAlbum(){return state.albums.find(a=>a.id===state.albumId);}
function filters(){return {...state.filter,albumId:state.view==='album'?state.albumId:undefined,favorite:state.view==='favorites'};}
const iconPaths={image:'<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 5-5 4 4 3-3 6 6"/>',zoomIn:'<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6M7 10h6m-3-3v6"/>',zoomOut:'<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6M7 10h6"/>',rotateLeft:'<path d="M3 9h5V4M3 9a9 9 0 1 1 1 9"/>',rotateRight:'<path d="M21 9h-5V4m5 5a9 9 0 1 0-1 9"/>',flipHorizontal:'<path d="M12 3v18M3 7v10l6-5Zm18 0v10l-6-5Z"/>',flipVertical:'<path d="M3 12h18M7 3h10l-5 6Zm0 18h10l-5-6Z"/>',fitWindow:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/><rect x="7" y="7" width="10" height="10" rx="1"/>',resetView:'<path d="M3 10h5V5M3 10a9 9 0 1 1 2 8"/>',library:'<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 5V3m8 2V3M4 10h16"/>',all:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',favorites:'<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/>',sources:'<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M8 13h8m-4-4v8"/>',settings:'<path d="m9 3-.6 2.3-2 .9-2.1-.7-2 3.5 1.5 1.8v2.4L2.3 15l2 3.5 2.1-.7 2 .9L9 21h6l.6-2.3 2-.9 2.1.7 2-3.5-1.5-1.8v-2.4l1.5-1.8-2-3.5-2.1.7-2-.9L15 3Z"/><circle cx="12" cy="12" r="3"/>',filter:'<path d="M4 7h16M4 17h16"/><circle cx="8" cy="7" r="2"/><circle cx="16" cy="17" r="2"/>'};
function glyph(name){return `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths[name]||iconPaths.library}</svg>`;}
function icon(_symbol,label){return `<span class="symbol" aria-hidden="true">${glyph(label)}</span>${esc(t(label))}`;}
async function reloadData(){[state.albums,state.sources]=await Promise.all([api('albums'),api('sources')]);}
async function render(){
  if(resizeObserver)resizeObserver.disconnect();if(sidebarCleanup)sidebarCleanup();window.ChronoInteractions.closeContextMenu(); clearInterval(jobTimer);
  state.generation++; state.pages.clear();state.requests.clear();
  const selected=state.view==='album'?'home':state.view;
  $('#app').innerHTML=`<div class="shell"><aside class="sidebar"><div class="brand"><img src="../icon.png" alt=""><div><b>${esc(t('brand'))}</b><small>CHRONOALBUM · ${esc(state.version)}</small></div></div><nav class="nav" aria-label="${esc(t('library'))}">${[['home','▣','library'],['all','▦','all'],['favorites','♡','favorites']].map(([v,s,k])=>`<button data-nav="${v}" class="${selected===v?'active':''}">${icon(s,k)}</button>`).join('')}</nav><div class="sidebar-bottom"><nav class="nav">${[['sources','◷','sources'],['settings','⚙','settings']].map(([v,s,k])=>`<button data-nav="${v}" class="${selected===v?'active':''}">${icon(s,k)}</button>`).join('')}</nav><p>${esc(t('local'))}<br>${esc(t('tagline'))}</p><div id="scan-footer" class="scan-footer"></div></div></aside><main class="main"><header class="topbar"><span class="breadcrumb">${state.view==='album'?esc(t('library'))+' <span class="crumb-divider">/</span> ':''}${esc(state.view==='album'?currentAlbum()?.name:t({home:'library',all:'all',favorites:'favorites',sources:'sources',settings:'settings'}[state.view]))}</span><div class="top-actions"><input class="top-search" type="search" id="global-search" placeholder="${esc(t('searchAll'))}" aria-label="${esc(t('searchAll'))}"><button class="quiet" id="language">${state.language==='zh'?'EN':'中文'}</button><button class="primary" id="new-album">＋ ${esc(t('newAlbum'))}</button></div></header><div id="view" class="${['album','all','favorites'].includes(state.view)?'library-view':'content'}"></div></main></div>`;
  sidebarCleanup=window.ChronoInteractions.sidebar($('.shell'),{initial:state.settings.sidebarWidth,label:t('resizeSidebar'),onCommit:async width=>{state.settings.sidebarWidth=width==null?'':String(width);await api('setting',{key:'sidebarWidth',value:state.settings.sidebarWidth});}});
  document.documentElement.lang=state.language==='zh'?'zh-CN':'en';
  $$('[data-nav]').forEach(b=>b.onclick=run(()=>navigate(b.dataset.nav)));
  $('#new-album').onclick=run(()=>editAlbum());
  $('#language').onclick=run(async()=>{state.language=state.language==='zh'?'en':'zh';await api('setting',{key:'language',value:state.language});await render();});
  $('#global-search').onkeydown=run(async e=>{if(e.key==='Enter'){state.filter={sort:'timeDesc',q:e.target.value};await navigate('all',null,true);}});
  if(state.view==='home')await renderHome();
  else if(['album','all','favorites'].includes(state.view))await renderGallery();
  else if(state.view==='sources'){await renderSources();jobTimer=setInterval(()=>renderJobs().catch(()=>{}),1500);}
  else await renderSettings();
  void updateScanFooter();
}
async function navigate(view,id=null,keep=false){closeViewer();state.view=view;state.albumId=id;if(!keep)state.filter={sort:'timeDesc'};await reloadData();await render();}
async function renderHome(){
  const stats=await api('stats');
  $('#view').innerHTML=`<section class="hero"><div><div class="eyebrow">${esc(t('library'))}</div><h1>${esc(t('homeTitle'))}</h1><p>${esc(t('homeSubtitle'))}</p></div><div class="hero-stats"><div><strong>${fmt(stats.albums)}</strong><span>${esc(t('albums'))}</span></div><div><strong>${fmt(stats.media)}</strong><span>${esc(t('media'))}</span></div></div></section><div class="section-title"><h2>${esc(t('recent'))}</h2><span class="small muted">${esc(t('local'))}</span></div>${state.albums.length?`<div class="album-grid">${state.albums.map(a=>`<button class="album-card" data-album="${a.id}"><div class="album-image">${a.display_cover?`<span class="cover-icon">${glyph('image')}<small>${esc(t('loadingThumbnail'))}</small></span><img src="chrono://thumb/${a.display_cover}?cache=2" alt="" loading="lazy">`:`<div class="empty-art">${esc(a.name.slice(0,2))}</div>`}<span class="folder-badge">${fmt(a.media_count)} ${esc(t('items'))} · ${a.source_count} ${esc(t('folders'))}${a.offline_count?' · '+esc(t('offline')):''}</span></div><div class="album-caption"><h3>${esc(a.name)}</h3><p>${esc(a.description||t('noDescription'))}</p></div></button>`).join('')}</div>`:`<section class="empty"><img src="../icon.png" alt=""><h2>${esc(t('emptyTitle'))}</h2><p>${esc(t('emptyText'))}</p><button class="primary" id="first-album">＋ ${esc(t('create'))}</button></section>`}`;
  $$('[data-album]').forEach(b=>b.onclick=run(()=>navigate('album',Number(b.dataset.album))));
  $$('.album-image img').forEach(bindThumbnailImage);
  if($('#first-album'))$('#first-album').onclick=run(()=>editAlbum());
}
async function confirmDialog(message){
  return new Promise(resolve=>{
    const wrap=document.createElement('div');wrap.className='modal-backdrop';wrap.innerHTML=`<section class="modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title" style="width:490px"><h2 id="confirm-title">${esc(t('confirmation'))}</h2><p class="muted" style="line-height:1.9">${esc(message)}</p><div class="modal-actions"><button data-no>${esc(t('cancel'))}</button><button class="primary" data-yes>${esc(t('confirm'))}</button></div></section>`;
    document.body.append(wrap);const finish=v=>{wrap.remove();document.removeEventListener('keydown',key);resolve(v);};const key=e=>{if(e.key==='Escape')finish(false);};document.addEventListener('keydown',key);$('[data-no]',wrap).onclick=()=>finish(false);$('[data-yes]',wrap).onclick=()=>finish(true);$('[data-no]',wrap).focus();
  });
}
async function editAlbum(album=null){
  await reloadData(); const linked=album?await api('sources',{albumId:album.id}):[];const selected=new Set(linked.map(s=>s.id)),removed=new Set();
  const wrap=document.createElement('div');wrap.className='modal-backdrop';
  wrap.innerHTML=`<section class="modal" role="dialog" aria-modal="true" aria-labelledby="editor-title"><h2 id="editor-title">${esc(t(album?'edit':'newAlbum'))}</h2><form><label>${esc(t('name'))}<input id="album-name" maxlength="150" required value="${esc(album?.name||'')}" placeholder="${esc(t('namePlaceholder'))}"></label><label>${esc(t('description'))}<textarea id="album-description" maxlength="4000" rows="3" placeholder="${esc(t('descriptionPlaceholder'))}">${esc(album?.description||'')}</textarea></label><div><div class="section-title"><span>${esc(t('folders'))}</span><button type="button" id="pick-folders">＋ ${esc(t('addFolders'))}</button></div><div id="folder-options" class="folder-options"></div><p class="muted small">${esc(t('optionalFolders'))}</p><p class="muted small">${esc(t('folderHint'))}</p><p class="muted small">${esc(t('folderPrivacy'))}</p></div><p id="editor-error" class="error-message" role="alert"></p><div class="modal-actions">${album?`<button type="button" class="danger" id="delete-album" style="margin-right:auto">${esc(t('delete'))}</button>`:''}<button type="button" id="editor-cancel">${esc(t('cancel'))}</button><button class="primary" type="submit">${esc(t('save'))}</button></div></form></section>`;
  document.body.append(wrap);$('#album-name',wrap).focus();
  function drawFolders(){
    $('#folder-options',wrap).innerHTML=state.sources.some(s=>!removed.has(s.id))?state.sources.filter(s=>!removed.has(s.id)).map(s=>`<div class="folder-option"><label class="folder-choice"><input type="checkbox" data-source="${s.id}" ${selected.has(s.id)?'checked':''}><span>${esc(s.path)}<small>${esc(t(s.status))}${s.error?' · '+esc(s.error):''}</small></span></label><button type="button" class="quiet small" data-remove-source="${s.id}">${esc(t('removeFolder'))}</button></div>`).join(''):`<p class="muted small">${esc(t('noFolders'))}</p>`;
    $$('[data-source]',wrap).forEach(c=>c.onchange=()=>c.checked?selected.add(Number(c.dataset.source)):selected.delete(Number(c.dataset.source)));
    $$('[data-remove-source]',wrap).forEach(b=>b.onclick=()=>{const id=Number(b.dataset.removeSource);selected.delete(id);removed.add(id);drawFolders();});
  }
  drawFolders();
  const close=()=>{wrap.remove();document.removeEventListener('keydown',key);};const key=e=>{if(e.key==='Escape')close();};document.addEventListener('keydown',key);
  $('#editor-cancel',wrap).onclick=close;
  $('#pick-folders',wrap).onclick=run(async()=>{const ids=await api('pickSources',{language:state.language});ids.forEach(id=>{selected.add(id);removed.delete(id);});state.sources=await api('sources');drawFolders();});
  if(album)$('#delete-album',wrap).onclick=run(async()=>{if(await confirmDialog(t('deleteConfirm'))){await api('deleteAlbum',{id:album.id});close();await navigate('home');}});
  $('form',wrap).onsubmit=async e=>{
    e.preventDefault();const name=$('#album-name',wrap).value.trim();
    if(!name){$('#editor-error',wrap).textContent=t('required');return;}
    const submit=$('button[type=submit]',wrap);submit.disabled=true;
    try{const id=await api('saveAlbum',{id:album?.id,name,description:$('#album-description',wrap).value,sources:[...selected]});if(selected.size)await api('scan',{ids:[...selected]});close();await navigate('album',id);toast(t(selected.size?'progressHint':'saved'));}
    catch(err){$('#editor-error',wrap).textContent=err.message;submit.disabled=false;}
  };
}
async function renderGallery(){
  if(resizeObserver)resizeObserver.disconnect();
  const album=currentAlbum(),src=state.view==='album'?await api('sources',{albumId:state.albumId}):state.sources;
  const f=state.filter,advancedActive=['ext','sourceId','from','to'].filter(k=>f[k]).length;
  $('#view').innerHTML=`<section class="library-heading"><div><div class="eyebrow">${esc(t('library'))}</div><h1>${esc(state.view==='album'?album?.name:t(state.view==='favorites'?'favorites':'all'))}</h1><p>${esc(state.view==='album'?(album?.description||t('overlap')):t(state.view==='favorites'?'favoriteLabel':'globalLabel'))}</p></div><div class="library-actions">${state.view==='album'?`<button id="rescan" class="quiet">↻ ${esc(t('scan'))}</button><button id="manage-album">${esc(t('editAlbum'))}</button>`:''}</div></section>
  <form class="filters" id="filters"><div class="filter-main"><input type="search" name="q" value="${esc(f.q||'')}" placeholder="${esc(t('search'))}" aria-label="${esc(t('search'))}">
  <select name="kind" aria-label="${esc(t('type'))}">${[['',t('anyType')],['photo',t('photo')],['video',t('video')]].map(([v,l])=>`<option value="${v}" ${f.kind===v?'selected':''}>${esc(l)}</option>`).join('')}</select>
  <select name="sort" aria-label="${esc(t('timeDesc'))}">${['timeDesc','timeAsc','nameAsc','nameDesc'].map(v=>`<option value="${v}" ${f.sort===v?'selected':''}>${esc(t(v))}</option>`).join('')}</select>
  <button type="button" id="toggle-filters" class="filter-toggle ${advancedActive?'active':''}" aria-controls="filter-extra" aria-expanded="${!!advancedActive}">${glyph('filter')}<span>${esc(t('filterOptions'))}</span><span id="filter-active-count" class="filter-number ${advancedActive?'':'hidden'}">${advancedActive}</span></button></div>
  <div id="filter-extra" class="filter-extra ${advancedActive?'':'hidden'}"><label>${esc(t('type'))}<select name="ext"><option value="">${esc(t('anyFormat'))}</option>${'jpg jpeg png webp gif heic heif avif tif tiff bmp dng cr2 cr3 nef arw raf orf rw2 raw mp4 mov m4v webm mkv avi mpg mpeg mts m2ts wmv flv 3gp ogv'.split(' ').map(v=>`<option ${f.ext===v?'selected':''}>${v.toUpperCase()}</option>`).join('')}</select></label>
  <label>${esc(t('source'))}<select name="sourceId"><option value="">${esc(t('anySource'))}</option>${src.map(s=>`<option value="${s.id}" ${Number(f.sourceId)===s.id?'selected':''}>${esc(s.path)}${s.status==='offline'?' · '+esc(t('offline')):''}</option>`).join('')}</select></label>
  <label>${esc(t('from'))}<input name="from" type="date" value="${esc(f.from||'')}" aria-label="${esc(t('from'))}"></label><label>${esc(t('to'))}<input name="to" type="date" value="${esc(f.to||'')}" aria-label="${esc(t('to'))}"></label><button type="button" class="quiet" id="reset-filters">${esc(t('reset'))}</button></div></form>
  <div class="gallery-layout"><div class="gallery-main"><div class="gallery-count"><span id="result-count">${esc(t('loading'))}</span><span class="gallery-hint">${esc(t('originalsUnchanged'))}</span></div><div class="gallery-scroll" id="gallery-scroll"><div class="gallery-space" id="gallery-space"></div></div></div><aside class="timeline"><div class="timeline-title">${esc(t('timeline'))}</div><div class="timeline-tabs">${['year','month','day'].map(g=>`<button data-granularity="${g}" class="${state.granularity===g?'active':''}">${esc(t(g))}</button>`).join('')}</div><div class="timeline-list" id="timeline-list"></div></aside></div>`;
  if(album){$('#manage-album').onclick=run(()=>editAlbum(album));$('#rescan').onclick=run(async()=>{await api('scan',{ids:src.map(s=>s.id)});toast(t('scanStarted'));});}
  $('#filters').onsubmit=e=>e.preventDefault();
  $('#toggle-filters').onclick=()=>{const extra=$('#filter-extra'),open=extra.classList.toggle('hidden')===false;$('#toggle-filters').setAttribute('aria-expanded',String(open));};
  const apply=run(async()=>{state.filter=Object.fromEntries(new FormData($('#filters')));const n=['ext','sourceId','from','to'].filter(k=>state.filter[k]).length;$('#filter-active-count').textContent=n;$('#filter-active-count').classList.toggle('hidden',!n);$('#toggle-filters').classList.toggle('active',!!n);await loadResults();});
  $('#filters').onchange=apply;
  $('input[name=q]').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(apply,250);};
  $('#reset-filters').onclick=run(async()=>{state.filter={sort:'timeDesc'};await renderGallery();});
  $$('[data-granularity]').forEach(b=>b.onclick=run(async()=>{state.granularity=b.dataset.granularity;$$('[data-granularity]').forEach(x=>x.classList.toggle('active',x===b));await loadTimeline();}));
  $('#gallery-scroll').onscroll=()=>{cancelAnimationFrame(gridRAF);gridRAF=requestAnimationFrame(paintGrid);};
  resizeObserver=new ResizeObserver(()=>paintGrid());resizeObserver.observe($('#gallery-scroll'));
  await loadResults();
}
async function loadResults(){
  const generation=++state.generation;state.pages.clear();state.requests.clear();state.count=0;
  const activeCount=['ext','sourceId','from','to'].filter(k=>state.filter[k]).length;
  if($('#filter-active-count')){$('#filter-active-count').textContent=activeCount;$('#filter-active-count').classList.toggle('hidden',!activeCount);$('#toggle-filters').classList.toggle('active',!!activeCount);}
  $('#gallery-scroll').scrollTop=0;$('#gallery-space').innerHTML='';$('#result-count').textContent=t('loading');
  const count=await api('count',filters());if(generation!==state.generation)return;state.count=count;
  $('#result-count').textContent=fmt(count)+' '+t('results');
  if(!count){$('#gallery-space').style.height='100%';$('#gallery-space').innerHTML=`<div class="no-grid"><h2>${esc(t(state.view==='favorites'?'emptyFavorites':'noResults'))}</h2><p>${esc(t(state.view==='favorites'?'emptyFavoritesText':'noResultsHint'))}</p></div>`;}
  else paintGrid();
  await loadTimeline(generation);
}
async function loadTimeline(generation=state.generation){
  const rows=await api('timeline',{...filters(),granularity:state.granularity});if(generation!==state.generation||!$('#timeline-list'))return;
  $('#timeline-list').innerHTML=`<button data-period="" class="${!state.filter.from&&!state.filter.to?'active':''}">${esc(t('allDates'))}</button>`+rows.map(r=>`<button data-period="${esc(r.period)}" class="${state.filter.from?.startsWith(r.period)?'active':''}"><span>${esc(r.period)}</span><small>${fmt(r.count)}</small></button>`).join('');
  $$('[data-period]').forEach(b=>b.onclick=run(async()=>{
    const p=b.dataset.period;if(!p){state.filter.from='';state.filter.to='';}
    else{const year=Number(p.slice(0,4)),month=Number(p.slice(5,7)||1),day=Number(p.slice(8,10)||1);state.filter.from=`${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;const end=p.length===4?`${year}-12-31`:p.length===7?`${p}-${new Date(year,month,0).getDate()}`:p;state.filter.to=end;}
    $('input[name=from]').value=state.filter.from;$('input[name=to]').value=state.filter.to;await loadResults();
  }));
}
const PAGE=120,GALLERY_BOTTOM=32;let lastPaint='';
function paintGrid(){
  const scroll=$('#gallery-scroll'),space=$('#gallery-space');if(!scroll||!space||!state.count)return;
  const width=scroll.clientWidth,cols=Math.max(2,Math.floor(width/218));state.columns=cols;
  const frameHeight=Math.max(148,Math.min(228,Math.round((width/cols-16)*0.72))),rowHeight=frameHeight+72;
  const fullHeight=Math.ceil(state.count/cols)*rowHeight+GALLERY_BOTTOM,domHeight=Math.min(8000000,fullHeight);
  const logicalTop=domHeight>scroll.clientHeight?scroll.scrollTop*(fullHeight-scroll.clientHeight)/(domHeight-scroll.clientHeight):0;
  const start=Math.max(0,(Math.floor(logicalTop/rowHeight)-2)*cols),end=Math.min(state.count,(Math.ceil((logicalTop+scroll.clientHeight)/rowHeight)+2)*cols);
  const signature=[state.generation,state.paintVersion,start,end,width,scroll.clientHeight,rowHeight,fullHeight>domHeight?scroll.scrollTop:0,...state.pages.keys()].join(':');if(signature===lastPaint)return;lastPaint=signature;
  const visiblePages=new Set();for(let i=Math.floor(start/PAGE);i<=Math.floor((end-1)/PAGE);i++)visiblePages.add(i);
  space.style.height=domHeight+'px';
  const html=[];
  for(let i=start;i<end;i++){
    const p=state.pages.get(Math.floor(i/PAGE))?.[i%PAGE],left=(i%cols)*100/cols,top=Math.floor(i/cols)*rowHeight-logicalTop+scroll.scrollTop;
    html.push(`<button class="photo-card" style="left:${left}%;top:${top}px;width:${100/cols}%;height:${rowHeight-16}px;--frame-height:${frameHeight}px" data-index="${i}" ${p?'':'disabled'} title="${esc(p?.name||t('loading'))}" aria-label="${esc(p?.name||t('loading'))}"><div class="frame"><span class="media-fallback">${p?.kind==='video'?'▷':glyph('image')}<small>${esc(p?.ext?.toUpperCase()||'')}</small></span>${p?`<img src="${mediaURL(p)}" alt="" loading="lazy"><span class="type ${p.kind==='video'?'video-type':''}">${esc(p.kind==='video'?'▷ '+(p.duration?Math.round(p.duration)+'s':p.ext.toUpperCase()):p.ext.toUpperCase())}</span>${p.favorite?'<span class="heart">♥</span>':''}`:''}</div><div class="filename">${esc(p?.name||t('loading'))}</div><div class="date" title="${esc(p?.time_source==='modified'?t('modified'):t('taken'))}"><time datetime="${esc(p?.taken||'')}">${esc(p?.taken?.slice(0,10)||'')}</time>${p?.time_source==='modified'?'<span class="time-basis">'+esc(t('modifiedShort'))+'</span>':''}</div></button>`);
  }
  space.innerHTML=html.join('');
  $$('.photo-card img',space).forEach(bindThumbnailImage);
  $$('[data-index]',space).forEach(b=>{const index=Number(b.dataset.index);b.onclick=run(()=>openViewer(index));b.oncontextmenu=e=>{e.preventDefault();const box=b.getBoundingClientRect();void showMediaMenu(index,false,{x:e.clientX||box.left+20,y:e.clientY||box.top+20}).catch(report);};});
  for(const page of visiblePages)if(!state.pages.has(page)&&!state.requests.has(page))void requestPage(page).catch(report);
  // Keep a bounded working set regardless of library size.
  if(state.pages.size>10){const middle=Math.floor(start/PAGE);for(const key of [...state.pages.keys()].sort((a,b)=>Math.abs(b-middle)-Math.abs(a-middle)).slice(0,state.pages.size-10))state.pages.delete(key);}
}
async function requestPage(page){
  const generation=state.generation;state.requests.add(page);
  try{const previous=state.pages.get(page-1);const after=previous?.length===PAGE?previous.at(-1):undefined;const rows=await api('query',{...filters(),offset:page*PAGE,limit:PAGE,after});if(generation!==state.generation)return;state.pages.set(page,rows);state.paintVersion++;paintGrid();}
  finally{if(generation===state.generation)state.requests.delete(page);}
}
async function renderSources(){
  $('#view').innerHTML=`<section class="hero"><div><div class="eyebrow">${esc(t('sources'))}</div><h1>${esc(t('scanTitle'))}</h1><p>${esc(t('scanSubtitle'))}</p></div><button class="primary" id="scan-all">↻ ${esc(t('scanAll'))}</button></section><p class="muted small">${esc(t('offlineHint'))}</p><div id="source-list"></div><h2 class="subheading">${esc(t('tasks'))}</h2><div id="job-list"></div>`;
  $('#scan-all').onclick=run(async()=>{const ids=new Set();for(const a of state.albums)for(const s of await api('sources',{albumId:a.id}))ids.add(s.id);await api('scan',{ids:[...ids]});toast(t('scanStarted'));await renderJobs();});
  await renderJobs();
}
async function renderJobs(){
  if(!$('#source-list'))return;const [sources,jobs]=await Promise.all([api('sources'),api('jobs')]);
  $('#source-list').innerHTML=sources.length?sources.map(s=>`<div class="source-row"><div class="source-path">${esc(s.path)}${s.error?`<div class="error-message">${esc(s.error==='SOURCE_IDENTITY_CHANGED'?t('sourceChanged'):s.error==='PARTIAL_SCAN'?t('partialWarning'):s.error)}</div>`:''}</div><span><span class="badge ${s.status}">${esc(t(s.status))}</span></span><span class="muted small">${esc(s.scanned||t('never'))}</span><div class="source-tools"><button data-scan="${s.id}" title="${esc(t('scan'))}">↻</button><button data-relocate="${s.id}" class="small">${esc(t('relocate'))}</button></div></div>`).join(''):`<p class="muted">${esc(t('noSources'))}</p>`;
  $$('[data-relocate]').forEach(b=>b.onclick=run(async()=>{await api('relocateSource',{id:Number(b.dataset.relocate),language:state.language});await renderJobs();}));
  $$('[data-scan]').forEach(b=>{b.title=t('scan');b.onclick=run(async()=>{await api('scan',{ids:[Number(b.dataset.scan)]});await renderJobs();});});
  $('#job-list').innerHTML=jobs.length?jobs.map(j=>`<div class="job-row"><div><p>${esc(j.path)}</p><p>${esc(t('processed'))} ${fmt(j.processed)} · ${esc(t('errors'))} ${fmt(j.errors)}${j.error?' · '+esc(j.error):''}</p></div><div><span class="badge ${j.state}">${esc(t(j.state))}</span> ${['running','queued'].includes(j.state)?`<button data-cancel-job="${j.id}" class="quiet">${esc(t('cancelScan'))}</button>`:''}</div></div>`).join(''):`<p class="muted">${esc(t('noJobs'))}</p>`;
  $$('[data-cancel-job]').forEach(b=>b.onclick=run(async()=>{await api('cancel',{id:Number(b.dataset.cancelJob)});await renderJobs();}));
}
async function renderSettings(){
  const [stats,settings,version]=await Promise.all([api('stats'),api('settings'),api('version')]);
  $('#view').innerHTML=`<div class="settings-wrap"><section class="hero"><div><div class="eyebrow">${esc(t('settings'))}</div><h1>${esc(t('settingsTitle'))}</h1><p>${esc(t('settingsSubtitle'))}</p></div></section><section class="settings-section"><h2>${esc(t('language'))}</h2><div><select id="settings-language"><option value="zh" ${state.language==='zh'?'selected':''}>简体中文</option><option value="en" ${state.language==='en'?'selected':''}>English</option></select></div></section><section class="settings-section"><h2>${esc(t('cache'))}</h2><div><p>${esc(t('cacheUsed'))}：${bytes(stats.cacheBytes)}</p><label>${esc(t('cacheLimit'))}<div class="cache-controls"><input id="cache-limit" type="number" min="0.1" max="1024" step="0.1" value="${esc(settings.cacheGB||4)}"><button id="cache-save">${esc(t('save'))}</button><button class="danger" id="cache-clear">${esc(t('clearCache'))}</button></div></label><p class="small" style="margin-top:14px">${esc(t('cacheHint'))}</p></div></section><section class="settings-section"><h2>${esc(t('formatNote'))}</h2><p>${esc(t('formatText'))}</p></section><section class="settings-section"><h2>${esc(t('about'))}</h2><div><p>${esc(t('aboutText'))}</p><span class="badge">${esc(t('version'))} ${esc(version)}</span></div></section></div>`;
  $('#settings-language').onchange=run(async e=>{state.language=e.target.value;await api('setting',{key:'language',value:state.language});await render();});
  $('#cache-save').onclick=run(async()=>{const input=$('#cache-limit');if(!input.reportValidity())return;await api('setting',{key:'cacheGB',value:input.value});await api('trimCache');toast(t('saved'));await renderSettings();});
  $('#cache-clear').onclick=run(async()=>{if(await confirmDialog(t('clearConfirm'))){await api('trimCache',{all:true});toast(t('cacheCleared'));await renderSettings();}});
}
function viewerToolbar(){
  const button=name=>`<button id="viewer-${name}" title="${esc(t(name))}" aria-label="${esc(t(name))}" ${name.startsWith('flip')?'aria-pressed="false"':''}>${glyph(name)}</button>`;
  return `<div class="viewer-toolbar"><div class="viewer-transform-tools">${button('zoomOut')}<button id="viewer-actual" title="${esc(t('actualSize'))}">100%</button>${button('zoomIn')}<span class="tool-divider"></span>${button('fitWindow')}${button('rotateLeft')}${button('rotateRight')}<span class="tool-divider"></span>${button('flipHorizontal')}${button('flipVertical')}${button('resetView')}</div><span class="view-only-note">${esc(t('viewOnly'))}</span></div>`;
}
async function toggleFavorite(photo){
  const value=photo.favorite?0:1;await api('favorite',{id:photo.id,value});photo.favorite=value;
  for(const rows of state.pages.values())for(const row of rows)if(row.id===photo.id)row.favorite=value;
  state.paintVersion++;paintGrid();
  if(state.viewer?.p.id===photo.id){state.viewer.p.favorite=value;$('#viewer-favorite').textContent=(value?'♥ ':'♡ ')+t(value?'unfavorite':'favorite');$('#viewer-favorite').title=t(value?'unfavorite':'favorite');}
  if(state.view==='favorites'&&!value&&!state.viewer)await loadResults();
}
async function showMediaMenu(index,viewer=false,point={}){
  let photo=viewer?state.viewer?.p:state.pages.get(Math.floor(index/PAGE))?.[index%PAGE];if(!photo)return;
  const items=await api('mediaMenu',{id:photo.id,albumId:state.view==='album'?state.albumId:null,language:state.language,viewer});
  const action=await window.ChronoInteractions.contextMenu(items,point);
  if(!action)return;
  if(action==='view')return openViewer(index);
  if(action==='favorite')return toggleFavorite(photo);
  if(action==='cover'){await api('cover',{albumId:state.albumId,id:photo.id});toast(t('coverSaved'));return;}
  if(action==='copyPath'){await api('copyPath',{id:photo.id});toast(t('pathCopied'));return;}
  if(['reveal','openOriginal'].includes(action))return api(action,{id:photo.id});
  const transform=state.viewer?.p.id===photo.id?state.viewer.transform:null;if(!transform)return;
  if(action==='rotateLeft')transform.rotate(-90);if(action==='rotateRight')transform.rotate(90);
  if(action==='flipHorizontal')transform.flip('x');if(action==='flipVertical')transform.flip('y');if(action==='resetView')transform.reset();
  if(action==='playPause'){const video=$('#viewer-media');if(video.tagName==='VIDEO')video.paused?await video.play():video.pause();}
}
let viewerSequence=0;
function closeViewer(){window.ChronoInteractions.closeContextMenu();state.viewer?.transform?.destroy();state.viewer=null;viewerSequence++;const v=$('#viewer');if(v){const video=$('video',v);if(video){video.pause();video.removeAttribute('src');video.load();}v.remove();}}
async function openViewer(index){
  if(index<0||index>=state.count)return;
  const seq=++viewerSequence;
  let p=state.pages.get(Math.floor(index/PAGE))?.[index%PAGE];
  if(!p){const rows=await api('query',{...filters(),offset:index,limit:1});p=rows[0];}if(!p||seq!==viewerSequence)return;
  const detail=await api('detail',{id:p.id});if(seq!==viewerSequence)return;
  state.viewer?.transform?.destroy();
  const old=$('#viewer');if(old){const video=$('video',old);if(video){video.pause();video.removeAttribute('src');video.load();}old.remove();}
  state.viewer={index,p:detail};
  const v=document.createElement('section');v.id='viewer';v.className='viewer';v.setAttribute('role','dialog');v.setAttribute('aria-modal','true');v.setAttribute('aria-label',detail.name);
  const timeSource=detail.time_source==='exif'?'exif':detail.time_source==='container-utc'?'container':'modified';
  v.innerHTML=`<header class="viewer-top"><span class="viewer-name">${esc(detail.name)}</span><div class="viewer-tools"><button id="viewer-favorite" title="${esc(t(detail.favorite?'unfavorite':'favorite'))}">${detail.favorite?'♥':'♡'} ${esc(t(detail.favorite?'unfavorite':'favorite'))}</button><button id="viewer-close" aria-label="${esc(t('close'))}">✕</button></div></header>${viewerToolbar()}<div class="viewer-stage media-viewport" id="viewer-stage"><div class="preview-failure hidden" id="preview-failure"><h2>${esc(t('unavailable'))}</h2><p>${esc(t('unavailableHint'))}</p></div>${detail.kind==='video'?`<video id="viewer-media" controls preload="metadata" poster="${mediaURL(detail)}" src="${mediaURL(detail,'original')}"></video>`:`<img id="viewer-media" src="${mediaURL(detail,'preview')}" alt="${esc(detail.name)}">`}</div><aside class="viewer-info"><h3>${esc(t('info'))}</h3><dl><dt>${esc(t('taken'))}</dt><dd>${esc(detail.taken.replace('T',' '))}</dd><dt>${esc(t('timeSource'))}</dt><dd>${esc(t(timeSource))}</dd><dt>${esc(t('type'))}</dt><dd>${esc(detail.ext.toUpperCase())} · ${esc(t(detail.kind))}</dd><dt>${esc(t('size'))}</dt><dd>${bytes(detail.size)}</dd>${detail.width?`<dt>${esc(t('dimensions'))}</dt><dd>${detail.width} × ${detail.height||'?'}</dd>`:''}${detail.duration?`<dt>${esc(t('duration'))}</dt><dd>${Math.round(detail.duration)} s</dd>`:''}<dt>${esc(t('locations'))}</dt>${detail.locations.map(l=>`<dd>${esc(l.path)}<br><span class="muted">${esc(l.relative_path)}</span><br><span class="badge ${l.status}">${esc(t(l.present?l.status:'missing'))}</span></dd>`).join('')}<dt>${esc(t('belongs'))}</dt><dd>${detail.albums.map(a=>esc(a.name)).join(' · ')}</dd></dl><div class="info-buttons"><button id="open-original">${esc(t('open'))}</button><button id="reveal-original">${esc(t('reveal'))}</button>${state.view==='album'?`<button id="set-cover">${esc(t('setCover'))}</button>`:''}</div></aside><footer class="viewer-bottom"><button id="viewer-prev" ${index===0?'disabled':''}>← ${esc(t('previous'))}</button><span>${fmt(index+1)} / ${fmt(state.count)}<br>${esc(t('shortcutHint'))}</span><button id="viewer-next" ${index+1>=state.count?'disabled':''}>${esc(t('next'))} →</button></footer>`;
  document.body.append(v);$('#viewer-close').focus();
  const media=$('#viewer-media');let previewFallback=false;media.onerror=()=>{if(seq!==viewerSequence)return;if(detail.kind==='photo'&&!previewFallback&&media.src.includes('original')){previewFallback=true;media.src=mediaURL(detail,'preview');return;}media.classList.add('hidden');$('#preview-failure')?.classList.remove('hidden');};
  if(detail.kind==='photo'&&['jpg','jpeg','png','webp','gif','avif','bmp','svg'].includes(detail.ext)){media.src=mediaURL(detail,'original');}
  $('#viewer-close').onclick=run(async()=>{closeViewer();if(state.view==='favorites')await loadResults();});
  $('#viewer-prev').onclick=run(()=>openViewer(index-1));$('#viewer-next').onclick=run(()=>openViewer(index+1));
  const transform=new window.ChronoInteractions.MediaViewport($('#viewer-stage'),media,model=>{
    if(!$('#viewer-actual'))return;$('#viewer-actual').textContent=model.percent+'%';
    $$('.viewer-transform-tools button').forEach(b=>b.disabled=!model.loaded);
    $('#viewer-flipHorizontal').setAttribute('aria-pressed',String(model.flipX<0));$('#viewer-flipVertical').setAttribute('aria-pressed',String(model.flipY<0));
  });state.viewer.transform=transform;
  const actions={zoomOut:()=>transform.setZoom(transform.model.zoom/1.25),zoomIn:()=>transform.setZoom(transform.model.zoom*1.25),fitWindow:()=>transform.fit(),rotateLeft:()=>transform.rotate(-90),rotateRight:()=>transform.rotate(90),flipHorizontal:()=>transform.flip('x'),flipVertical:()=>transform.flip('y'),resetView:()=>transform.reset()};
  for(const [name,action] of Object.entries(actions))$('#viewer-'+name).onclick=action;
  $('#viewer-actual').onclick=()=>transform.actualSize();
  $('#viewer-stage').title=t('viewerMouseHint');$('#viewer-stage').oncontextmenu=e=>{e.preventDefault();void showMediaMenu(index,true,{x:e.clientX,y:e.clientY}).catch(report);};
  $('#viewer-favorite').onclick=run(()=>toggleFavorite(detail));
  $('#open-original').onclick=run(()=>api('openOriginal',{id:detail.id}));$('#reveal-original').onclick=run(()=>api('reveal',{id:detail.id}));
  if($('#set-cover'))$('#set-cover').onclick=run(async()=>{await api('cover',{albumId:state.albumId,id:detail.id});toast(t('coverSaved'));});
}
document.addEventListener('keydown',e=>{
  if(!state.viewer)return;
  if(e.key==='Escape'){closeViewer();if(state.view==='favorites')void loadResults().catch(report);}
  if(e.target.closest('input,textarea,select')||e.ctrlKey||e.metaKey||e.altKey)return;
  const transform=state.viewer?.transform;
  if(transform&&['+','=','-','0','r','R','h','H','v','V'].includes(e.key)){
    e.preventDefault();if(e.key==='+'||e.key==='=')transform.setZoom(transform.model.zoom*1.25);if(e.key==='-')transform.setZoom(transform.model.zoom/1.25);if(e.key==='0')transform.reset();if(e.key.toLowerCase()==='r')transform.rotate(e.shiftKey?-90:90);if(e.key.toLowerCase()==='h')transform.flip('x');if(e.key.toLowerCase()==='v')transform.flip('y');return;
  }
  if(e.key==='ArrowRight'){e.preventDefault();void openViewer(state.viewer.index+1).catch(report);}
  if(e.key==='ArrowLeft'){e.preventDefault();void openViewer(state.viewer.index-1).catch(report);}
});
async function updateScanFooter(){const jobs=await api('jobs');const active=jobs.filter(j=>['running','queued'].includes(j.state));const footer=$('#scan-footer');if(footer)footer.innerHTML=active.length?`<span class="scan-dot"></span>${esc(t('running'))} · ${fmt(active.reduce((n,j)=>n+j.processed,0))}`:'';}
window.chrono.subscribe(event=>{
  if(event.type!=='scan')return;void updateScanFooter().catch(()=>{});
  if(state.viewer||Date.now()-lastRefresh<2500)return;
  lastRefresh=Date.now();
  if(['album','all','favorites'].includes(state.view)){
    const generation=state.generation;
    void (async()=>{const count=await api('count',filters());if(state.generation!==generation||!$('#result-count'))return;state.count=count;state.pages.clear();$('#result-count').textContent=fmt(count)+' '+t('results');paintGrid();if(event.finished)await loadTimeline();})().catch(()=>{});
  }
  if(event.finished&&state.view==='home')void reloadData().then(renderHome).catch(()=>{});
});
(async()=>{try{state.version=await api('version');state.settings=await api('settings');state.language=state.settings.language||'zh';await reloadData();await render();}catch(e){$('#app').innerHTML=`<div class="content"><h1>ChronoAlbum</h1><p class="error-message">${esc(e.message)}</p></div>`;}})();
