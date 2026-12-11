// Shared library shell. Navigation uses the same route guards as the original sidebar.
window.addEventListener('DOMContentLoaded',function(){
 // The library restores its page after the asynchronous result grid has been drawn.
 if('scrollRestoration' in history)history.scrollRestoration='manual';
 const $id=id=>document.getElementById(id);
 const make=(tag,cls,label)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(label)el.textContent=label;return el};
 const btn=(cls,label,action)=>{const el=make('button',cls,label);el.type='button';el.onclick=action;return el};
 const scenery=make('div','libraryScenery');scenery.setAttribute('aria-hidden','true');document.body.prepend(scenery);
 const side=document.querySelector('body>aside'), main=document.querySelector('body>main');
 const media=matchMedia('(max-width:750px)'), bar=make('div','atlasBar'), mobileNav=make('nav','atlasTabs');
 const scrim=btn('atlasScrim','',()=>drawer(false));scrim.setAttribute('aria-label','关闭导航');scrim.hidden=true;
 const hamb=btn('atlasHamb','☰',()=>{if(media.matches)drawer(true);else hamb.setAttribute('aria-expanded',String(!document.body.classList.toggle('atlasFold')))});hamb.setAttribute('aria-label','切换侧栏');hamb.setAttribute('aria-expanded',String(!media.matches));
 const inGlass=()=>document.documentElement.dataset.material==='glass';
 const workspace=()=>inGlass()&&detail.open&&detail.hasAttribute('data-workspace');
 const detailToggle=btn('detailRailToggle','',()=>hamb.click());
 detailToggle.hidden=true;detailToggle.title='切换侧栏';side.id=side.id||'workspaceRail';
 detailToggle.setAttribute('aria-controls',side.id);
 detailToggle.innerHTML='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 5v14"/></svg>';
 detail.querySelector('.dialogChrome').prepend(detailToggle);
 function syncToggle(){
  const open=media.matches?side.classList.contains('atlasOpen'):!document.body.classList.contains('atlasFold');
  detailToggle.setAttribute('aria-expanded',String(open));
  detailToggle.setAttribute('aria-label',open?'收起侧栏':'展开侧栏');
 }
 new MutationObserver(syncToggle).observe(document.body,{attributes:true,attributeFilter:['class']});
 new MutationObserver(syncToggle).observe(side,{attributes:true,attributeFilter:['class']});syncToggle();
 const brand=make('span','atlasWord','Velvet');brand.prepend(make('i','atlasMark','V'));
 bar.append(hamb,brand);main.before(bar);side.after(scrim);document.body.append(mobileNav);
 const theme=make('button','atlasTheme','◐ 外观');theme.type='button';theme.dataset.appearanceSettings='';theme.setAttribute('aria-label','切换外观');theme.title='切换外观';
 bar.append(theme,privacyButton());
 let opener=null;
 function drawer(open){
  if(open)opener=document.activeElement;
  side.classList.toggle('atlasOpen',open);scrim.hidden=!open;for(const surface of [main,$id('managerView'),bar,mobileNav])surface.inert=open||workspace();
  if(workspace()){side.inert=!open&&media.matches;detail.inert=open}
  hamb.setAttribute('aria-expanded',String(open));
  if(open){side.setAttribute('role','dialog');side.setAttribute('aria-label','导航');side.setAttribute('aria-modal','true');$id('navigationToggle').focus()}
  else{side.removeAttribute('role');side.removeAttribute('aria-modal');opener?.focus({preventScroll:true});opener=null}
 }
 $id('navigationToggle').textContent='关闭';$id('navigationToggle').onclick=()=>drawer(false);
 side.addEventListener('click',e=>{if(side.classList.contains('atlasOpen')&&e.target.closest('nav button'))drawer(false)});
 side.addEventListener('keydown',e=>{
  if(!side.classList.contains('atlasOpen'))return;
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();drawer(false);return}
  if(e.key!=='Tab')return;
  const controls=[...side.querySelectorAll('button')].filter(b=>!b.disabled&&b.getClientRects().length);
  if(e.shiftKey&&document.activeElement===controls[0]){e.preventDefault();controls.at(-1).focus()}
  if(!e.shiftKey&&document.activeElement===controls.at(-1)){e.preventDefault();controls[0].focus()}
 });
 media.addEventListener('change',()=>drawer(false));
 const destinations=make('div','dockDestinations'),lens=make('span','dockLens rounded-full bg-white dark:bg-neutral-700');
 lens.setAttribute('aria-hidden','true');destinations.append(lens);
 const dockItems=[
  ['all','片库','[data-mode=all]'],['actors','演员','[data-mode=actors]'],
  ['categories','分类','[data-mode=categories]'],['overview','管理','[data-manage=overview]']
 ].map(([key,label,selector])=>{
  const source=side.querySelector(selector),button=btn('',label,()=>source.click());
  const icon=source.querySelector('svg:not(.glassRailGlyph)')||side.querySelector('[data-manage=storage] svg');
  if(icon)button.prepend(icon.cloneNode(true));mobileNav.append(button);
  return {key,button};
 });
 function pageSection(){
  if(!$id('managerView').hidden)return 'overview';
  if(!$id('categoriesPage').hidden)return 'categories';
  if(!$id('actorsPage').hidden||(!$id('actorProfile').hidden&&currentActor))return 'actors';
  return 'all';
 }
 function mark(el,current){
  if(current&&el.getAttribute('aria-current')!=='page')el.setAttribute('aria-current','page');
  if(!current&&el.hasAttribute('aria-current'))el.removeAttribute('aria-current');
 }
 function reflectPage(){
  const glass=inGlass(),section=pageSection();
  if(glass&&!destinations.isConnected){mobileNav.prepend(destinations);destinations.append(...dockItems.map(i=>i.button))}
  if(!glass&&destinations.isConnected){destinations.before(...dockItems.map(i=>i.button));destinations.remove()}
  dockItems.forEach(({key,button})=>mark(button,key===section));
  if(!glass)return;
  const managed=side.querySelector('button[data-manager-active]')||side.querySelector('[data-manage=overview]');
  const active=section==='overview'?managed:side.querySelector('[data-mode="'+(section==='all'?mode:section)+'"]');
  for(const item of side.querySelectorAll('button[data-mode],button[data-manage]')){
   mark(item,item===active);
   if(item.dataset.mode)item.classList.toggle('nav-active',item===active);
  }
  destinations.style.setProperty('--dock-index',String(dockItems.findIndex(i=>i.key===section)));
 }
 const pageObserver=new MutationObserver(reflectPage);
 for(const id of ['actorProfile','actorsPage','categoriesPage','libraryPage','managerView'])
  pageObserver.observe($id(id),{attributes:true,attributeFilter:['hidden']});
 pageObserver.observe(side,{subtree:true,attributes:true,attributeFilter:['data-manager-active','aria-current','class']});
 pageObserver.observe(document.documentElement,{attributes:true,attributeFilter:['data-material']});reflectPage();
 // Preserve the departing view before the existing action paints its destination.
 // History restoration calls those view functions directly and never adds a visit.
 const departingVisits=new WeakMap(),categoryChanges=new WeakSet();
 document.addEventListener('click',event=>{
  if(!inGlass()||detail.open||!$id('managerView').hidden)return;
  if(event.target.closest('.categoryTabs>button'))categoryChanges.add(event);
  if(event.target.closest('.browseLinks>button[data-mode],.categoryOpen,.facetHeader button'))
   departingVisits.set(event,{section:pageSection(),view:captureView()});
 },true);
 document.addEventListener('click',event=>{
  if(!inGlass())return;
  if(categoryChanges.has(event))saveViewState();
  const from=departingVisits.get(event);
  if(from&&pageSection()!==from.section){persistViewState(from.view);pushViewState()}
 });
 const dockSearch=btn('dockSearch','',()=>{
  if(!$id('managerView').hidden||$id('libraryPage').hidden){
   dockItems[0].button.click();
   requestAnimationFrame(()=>requestAnimationFrame(()=>{if(pageSection()==='all'&&!$id('libraryPage').hidden)dockSearch.click()}));
   return;
  }
  if(search.querySelector('[data-control=search]'))return;
  const open=search.toggleAttribute('data-native-open');dockSearch.setAttribute('aria-expanded',String(open));
  if(open)$id('q').focus({preventScroll:true});
 });
 dockSearch.hidden=true;dockSearch.setAttribute('aria-label','搜索片库');dockSearch.setAttribute('aria-expanded','false');
 dockSearch.innerHTML='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>';
 mobileNav.append(dockSearch);mobileNav.setAttribute('aria-label','主导航');
 const header=document.querySelector('.libraryHeader'), menu=$id('viewMenu'),items=menu.querySelector('.toolbarMenuItems');
 function fitViewMenu(){
  const trigger=menu.querySelector('summary').getBoundingClientRect();
  const available=innerHeight-trigger.bottom-(media.matches?84:14);
  const above=trigger.top-bar.offsetHeight-14;
  const flip=available<250&&above>available;
  menu.toggleAttribute('data-open-above',flip);
  items.style.setProperty('--menu-room',Math.max(60,Math.floor(flip?above:available))+'px');
 }
 menu.addEventListener('toggle',()=>{
  if(menu.open){fitViewMenu();window.addEventListener('resize',fitViewMenu);window.addEventListener('scroll',fitViewMenu,{passive:true})}
  else{window.removeEventListener('resize',fitViewMenu);window.removeEventListener('scroll',fitViewMenu)}
 });
 const search=document.querySelector('#libraryPage .searchBox');header.before(search);search.classList.add('atlasSearch');search.setAttribute('data-glass-skip','');
 $id('q').addEventListener('keydown',event=>{
  if(event.key==='Escape'&&search.hasAttribute('data-native-open')){
   search.removeAttribute('data-native-open');dockSearch.setAttribute('aria-expanded','false');dockSearch.focus({preventScroll:true});
  }
 });
 $id('q').setAttribute('aria-label','搜索片库');const count=make('small','atlasCount');$id('pageTitle').after(count);
 const filters=make('nav','atlasFilters');filters.setAttribute('aria-label','快捷筛选');
 const modes=[['全部','all'],['未观看','unwatched'],['已收藏','favorite']];
 for(const [label,value] of modes){const b=btn('',label,()=>{if(value==='all')resetFilters();side.querySelector('[data-mode="'+value+'"]').click()});b.dataset.quick=value;if(value==='unwatched')b.title='未标记为已看，包含已开始但未看完的影片';filters.append(b)}
 const four=btn('','4K',()=>{const select=$id('resolution');select.value=select.value==='2160'?'0':'2160';page=1;render();pushViewState(true)});$id('openFilters').textContent='更多筛选';filters.append(four,$id('openFilters'));
 header.after(filters);const rail=make('section','atlasResume'),list=make('div','atlasResumeList');rail.hidden=true;rail.append(make('h3','','继续观看'),list);
 const recent=btn('atlasRecent','最近添加',()=>{$id('sort').value='added';page=1;render();pushViewState(true)});recent.id='recentlyAdded';$id('topPagination').before(rail,recent);
 const resumeHeading=make('div','atlasShelfHeading'),allResume=btn('atlasAll','查看全部 ›',()=>side.querySelector('[data-mode=recent]').click());
 allResume.setAttribute('aria-label','查看全部续播影片');resumeHeading.append(rail.querySelector('h3'),allResume);rail.prepend(resumeHeading);
 const collected=[...header.querySelectorAll('.libraryActions>button:not(.privacyToggle)'),$id('stats'),document.querySelector('#libraryPage button[onclick="scan(false)"]'),document.querySelector('#libraryPage button[onclick="openMetadataRepair()"]'),$id('savedFilterSlot')].filter(Boolean);
 items.append(...collected);menu.querySelector('summary').textContent='更多';
 items.insertAdjacentHTML('beforeend','<label>每页 <select id="cinemaPageSize" aria-label="每页数量" onchange="changePageSize(this.value)"><option>24</option><option>48</option><option>96</option></select></label>');$id('cinemaPageSize').value=pageSize;
 const pins=make('nav','atlasPins');side.querySelector('#managerLinks').before(pins);
 function paintPins(){
  const selector=$id('savedFilterChoice');pins.replaceChildren();
  for(const option of selector.options){if(!option.value)continue;
   pins.append(btn('',option.textContent,async()=>{if(managerNavigationState.route&&!await exitManager())return;selector.value=option.value;SavedFilters.apply()}))}
  pins.hidden=!pins.childElementCount;if(!pins.hidden)pins.prepend(make('p','navLabel','已保存的筛选'));
 }
 paintPins();new MutationObserver(paintPins).observe($id('savedFilterChoice'),{childList:true});
 let plain=true,historyItems=[],seq=0;
 const feature=make('section','glassFeature');feature.hidden=true;
 const featureArt=make('img');featureArt.alt='';featureArt.decoding='async';
 const copy=make('div','glassFeatureCopy'),kind=make('small'),title=make('h2');
 const featureAction=btn('glassFeatureAction','查看影片',async()=>{
  const id=Number(feature.dataset.id);if(!id)return;
  if(await openVideo(id,true)!==false&&detail.open&&selected?.id===id)internalPlay();
 });
 const featureFacts=make('p','featureFacts'),featureActions=make('div','featureActions');
 const featureDetail=btn('featureDetail','影片详情',()=>openVideo(Number(feature.dataset.id),true));
 featureActions.append(featureAction,featureDetail);copy.append(kind,title,featureFacts,featureActions);
 feature.append(featureArt,copy);search.before(feature);
 const shelfTools=make('div','libraryShelfTools');search.before(shelfTools);shelfTools.append(header,search,filters);
 function measureFeature(){
  if(feature.hidden||document.documentElement.dataset.material!=='glass')return;
  const end=Math.ceil(feature.getBoundingClientRect().bottom-document.body.getBoundingClientRect().top);
  if(end>0)document.body.style.setProperty('--library-hero-height',end+'px');
 }
 const featureSize=new ResizeObserver(measureFeature);featureSize.observe(feature);featureSize.observe(bar);
 function updateFeature(){
  const root=document.documentElement;
  const allowed=(root.dataset.material==='glass'||historyItems.length>0)&&plain&&page===1&&(root.dataset.material==='glass'||!root.classList.contains('privacyMode'))&&!$id('grid').matches('[data-selecting=true]');
  const grid=$id('grid'),glass=root.dataset.material==='glass';
  const posters=grid.querySelectorAll(':scope > .movieCard');
  const insertAfter=glass&&allowed&&historyItems.length&&document.body.dataset.videoLayout==='poster'&&posters.length>=6?posters[5]:grid;
  if((glass||allowed)&&insertAfter.nextElementSibling!==rail)insertAfter.after(rail);
  if(!glass&&!allowed&&rail.nextElementSibling!==recent)recent.before(rail);
  const card=grid.querySelector('.movieCard[data-video-id]');
  const item=allowed&&card?(historyItems[0]||{id:Number(card.dataset.videoId),title:card.querySelector('.movieCardOpen')?.textContent||card.querySelector('.info b')?.textContent}):null;
  feature.hidden=!item;
  recent.hidden=Boolean(item)||!plain||$id('sort').value!=='added';
  if(!item){delete document.body.dataset.coverShape;document.body.style.removeProperty('--library-artwork');delete feature.dataset.id;featureArt.onerror=null;featureArt.removeAttribute('src');return}
  title.textContent=item.title;title.classList.toggle('longFilmTitle',Array.from(item.title||'').length>32);kind.dataset.resume=item.position>0?'yes':'no';
  kind.textContent=item.position>0?'继续观看 · 已看 '+(item.position<60?Math.floor(item.position)+' 秒':Math.floor(item.position/60)+' 分钟'):'片库精选';
  const listed=window.serverBrowse?.currentListing(item.id);
  const year=String(item.date||listed?.date||'').match(/^\d{4}/)?.[0];
  featureFacts.textContent=[year,item.code||listed?.code,listed?.resolution_label,item.duration>0?Math.round(item.duration/60)+' 分钟':''].filter(Boolean).join(' · ');
  featureFacts.hidden=!featureFacts.textContent;
  featureAction.textContent=item.position>0?'继续播放 · '+Math.floor(item.position/60)+':'+String(Math.floor(item.position%60)).padStart(2,'0'):'播放';
  if(feature.dataset.id===String(item.id))return;
  feature.dataset.id=String(item.id);featureArt.hidden=false;document.body.style.removeProperty('--library-artwork');
  featureArt.onload=()=>{if(!feature.hidden&&feature.dataset.id===String(item.id)){
    document.body.style.setProperty('--library-artwork','url("'+featureArt.getAttribute('src')+'")');
    document.body.dataset.coverShape=featureArt.naturalWidth<featureArt.naturalHeight?'portrait':'wide';
    measureFeature();
   }};
  loadFilmCover(featureArt,item.id,()=>{featureArt.hidden=true});
 }
 new MutationObserver(updateFeature).observe(document.documentElement,{attributes:true,attributeFilter:['data-material','class']});
 new MutationObserver(updateFeature).observe($id('grid'),{attributes:true,attributeFilter:['data-selecting']});
 function update(total,unfiltered){
  plain=unfiltered&&mode==='all'&&!currentActor&&!activeCatalogFacet;
  count.textContent=Number.isFinite(total)?total+' 部作品':'';
  if(activeCatalogFacet)$id('pageTitle').textContent=activeCatalogFacet.name+'的影片';
  else if(currentActor)$id('pageTitle').textContent=currentActor+'的作品';
  if(mode==='all'&&!currentActor&&!activeCatalogFacet&&$id('pageTitle').textContent==='全部视频')$id('pageTitle').textContent='片库';
  rail.hidden=!plain||!historyItems.length||page!==1;recent.hidden=!plain||$id('sort').value!=='added';
  for(const b of filters.querySelectorAll('[data-quick]'))b.setAttribute('aria-pressed',String(b.dataset.quick===mode&&(mode!=='all'||plain)));
  four.setAttribute('aria-pressed',String($id('resolution').value==='2160'));updateFeature();
 }
 async function historyShelf(){
  const token=++seq;try{const r=await fetch('/api/playback-history');if(!r.ok)return;const data=await r.json();if(token!==seq)return;
   historyItems=data.items.filter(x=>!x.watched&&x.position>0).slice(0,2);list.replaceChildren();
   historyItems.forEach((item,i)=>{const b=btn('atlasResumeCard','',()=>openVideo(item.id,true));if(!i)b.id='resumeLatest';
    const image=make('img');image.alt='';image.src='/thumb/'+item.id+'-cover.jpg';image.onerror=()=>{image.hidden=true};
    const caption=make('span','atlasResumeCaption');caption.append(make('strong','',item.title),make('small','','已看 '+Math.floor(item.position/60)+' 分钟'));
    const art=make('span','atlasResumeArt');art.append(image,make('i','atlasResumePlay','▶'));b.append(art,caption);if(item.duration>0){const prog=make('progress');prog.max=item.duration;prog.value=item.position;prog.setAttribute('aria-label','观看进度');art.append(prog)}list.append(b)});
   rail.hidden=!plain||page!==1||!historyItems.length;updateFeature();
  }catch{if(token===seq)rail.hidden=true}
 }
 window.AtlasView={update};if(window.serverBrowse?.ready)serverBrowse.redraw();historyShelf();detail.addEventListener('close',historyShelf);
 // Derive mobile row labels from real headers, including rows refreshed by polling.
 const manager=$id('managerView');
 function labelRows(row){
  const table=row.closest('table.sourceTable');
  if(!table||!table.tHead||row.closest('thead')||row.cells.length!==table.tHead.rows[0].cells.length)return;
  for(let i=0;i<row.cells.length;i++)row.cells[i].dataset.atlasLabel=table.tHead.rows[0].cells[i].textContent.trim();
 }
 const labelTables=root=>{if(root.matches('tr'))labelRows(root);else root.querySelectorAll('tr').forEach(labelRows)};
 labelTables(manager);
 new MutationObserver(changes=>{for(const change of changes)for(const node of change.addedNodes)if(node.nodeType===1)labelTables(node)})
  .observe(manager,{subtree:true,childList:true});
 const themeMedia=matchMedia('(prefers-color-scheme:dark)');
 themeMedia.addEventListener('change',()=>{if((localStorage.getItem('velvet-theme')||'system')==='system')applyTheme('system')});
 window.addEventListener('storage',e=>{if(e.key==='velvet-theme')applyTheme(e.newValue||'system')});
});

(function(){
 const player=$('player');
 window.filmStage=FloatingPlayback.stage($('filmPlayback'),()=>{
  saveCurrentPlayback();player.pause();$('filmPlayback').hidden=true;
  (detail.querySelector('[data-control="play"] button')||detail.querySelector('[onclick="internalPlay()"]'))?.focus({preventScroll:true});
 });
 detail.addEventListener('close',()=>{if(!detail.open)filmStage.hide()});
 FloatingPlayback.controls(player,$('filmPlayback'),()=>{
  const id=selected.id,title=selected.title,tracks=[...player.querySelectorAll('track')].map(t=>t.cloneNode(true));
  return {title,tracks,
   openOrigin:async()=>await openVideo(id,true)!==false&&detail.open&&selected?.id===id,
   presentLive:()=>{$('filmPlayback').hidden=false;filmStage.show(title);fitPlayerToDetail()},
   leave:()=>closeDetail(true),restoreReady:()=>!detail.open||!detailHasChanges()||allowManagementLeave(true),
   persist:(position,ended,keepalive=false)=>api('/api/progress',{id,position,ended},{quiet:true,keepalive}).catch(()=>{}),
   focus:()=>document.querySelector('.movieCardOpen')?.focus({preventScroll:true}),
   restore:async record=>{
    if(await openVideo(id,true)===false||selected.id!==id)return;
    selected.position=record.position;internalPlay();
    player.addEventListener('loadedmetadata',()=>FloatingPlayback.applyState(player,record),{once:true});
   }}
 });
})();
