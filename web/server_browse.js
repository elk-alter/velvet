/* Paged browsing owns requests, fixed selection and lazy movie hydration. */
const serverBrowse=(()=>{
 let timer,controller,progressController,movieRequest,viewScroll,epoch=0,movieEpoch=0,snapshot='',scope='',lastRevision='',total=0,collectionReturn=null;
 const chosen=new Map(),details=new Map();let data=null,selectionBusy=false,selectionMode=false,returnCardKey='',pending=false,queryFailed=false;
 let detailSequence=[],detailIndex=-1,sequenceBusy=false;
 const collectionId=()=>new URL(location.href).searchParams.get('collection')||'';
 function criteria(){
  const input=window.WorkflowFilters?.values(),read=id=>input?input.filters[id]:$(id).value;
  const tags=input?.tags||[...activeTags];
  return {q:read('q').trim(),mode,length:read('length'),censorship:read('censorFilter'),
   domestic:read('domesticFilter'),amateur:read('amateurFilter'),vr:read('vrFilter')==='nonvr'?'flat':read('vrFilter'),height:read('resolution'),
   tags:JSON.stringify([...tags,...(read('tag')?[read('tag')]:[])]),tag_logic:read('tagLogic'),
   exclude_tag:read('excludeTag'),actor:currentActor||read('actor'),studio:read('studio'),source:read('scrapeState'),
   quality:read('reviewFilter'),gap:read('metadataGap'),sort:read('sort'),collections:folderCollectionsEnabled?'on':'off',collection:collectionId(),
   facet_kind:activeCatalogFacet?.kind||'',facet_name:activeCatalogFacet?.name||''}
 }
 async function get(url,signal){const response=await fetch(url,{signal});const result=await response.json();if(!response.ok){const error=Error(result.error||'读取失败，请稍后重试');error.status=response.status;throw error}return result}
 function showLoadingProgress(value){
  const panel=$('libraryLoadProgress');
  if(!panel)return;
  if(!value){
   progressController?.abort();progressController=null;panel.hidden=true;
   return;
  }
  if(progressController||data)return;
  const lifecycle=new AbortController();
  progressController=lifecycle;
  const {signal}=lifecycle;
  const label=$('libraryLoadLabel'),bar=$('libraryLoadBar');
  async function poll(){
   if(signal.aborted)return;
   panel.hidden=false;
   try{
    const progress=await get('/api/library/query-progress',signal);
    if(signal.aborted)return;
    let message={checking:'正在检查片库索引',indexing:'正在建立索引',aggregating:'正在整理影片与合集'}[progress.stage]||'正在加载首页';
    if(progress.stage==='indexing'&&progress.total>0){
     bar.max=progress.total;bar.value=progress.processed;
     message+=` · ${progress.processed} / ${progress.total}`;
    }else bar.removeAttribute('value');
    if(label.textContent!==message)label.textContent=message;
   }catch(error){
    if(signal.aborted)return;
    label.textContent='正在加载片库';bar.removeAttribute('value');
   }
   if(!signal.aborted)setTimeout(poll,350);
  }
  label.textContent='正在加载片库';bar.removeAttribute('value');
  setTimeout(poll,400);
 }
 function busy(value,failed=false){showLoadingProgress(value);pending=value;queryFailed=failed;$('grid').setAttribute('aria-busy',String(value));const chooser=document.querySelector('button[onclick="choosePage()"]');if(chooser)chooser.disabled=value||failed||!data?.items.length;document.querySelectorAll('#grid input[type=checkbox]').forEach(input=>input.disabled=value||failed)}
 function stopPreviews(){if(typeof cancelCardArtwork==='function')cancelCardArtwork();if(typeof stopCardPreview==='function')document.querySelectorAll('#grid .movieCard .picture').forEach(stopCardPreview)}
 function render(immediate=false){
  if(window.WorkflowFilters?.editing)return;
  stopPreviews();cancelMovieOpen();clearTimeout(timer);
  if(actorsView||window.managerNavigationState?.route)return;
  controller?.abort();++epoch;busy(true);
  if(data&&JSON.stringify(criteria())!==scope)window.AtlasView?.update(null,false);
  const request=()=>load(false).catch(showError);
  if(immediate)request();
  else timer=setTimeout(request,80);
 }
 function showError(error){if(error.name==='AbortError')return;busy(false,true);if(data){toast(error.message);return;}$('grid').innerHTML=`<div class="empty"><h2>暂时无法加载</h2><p>${esc(error.message)}</p><button onclick="serverBrowse.refresh(true)">重新加载</button></div>`}
 async function refresh(force=false){
  const managerActive=()=>window.managerNavigationState?.route||new URL(location.href).searchParams.has('manage');
  if(!data&&!actorsView&&!managerActive())showLoadingProgress(true);
  const context=await get('/api/context');library={...library,...context,_paged:true};token=context.token;updateLibraryChrome();
  if(context.lan_owner&&!$('lanLogout')){
   const form=document.createElement('form');
   form.id='lanLogout';form.method='post';form.action='/api/lan/logout';
   const button=document.createElement('button');
   button.type='submit';button.textContent='退出局域网登录';
   form.append(button);document.querySelector('aside').append(form);
  }
  if(managerActive()){showLoadingProgress(false);return}
  restoreInitialView();clearTimeout(timer);if(actorsView){showLoadingProgress(false);await loadActors();return}
  if(!force&&data&&JSON.stringify(criteria())===scope&&data.offset===(page-1)*pageSize&&data.limit===pageSize){
   const revision=JSON.stringify(await get('/api/library/query-revision?quality='+encodeURIComponent(criteria().gap==='cover'?'no_cover':criteria().quality)));
   if(revision===lastRevision){if(!data.items.length)drawEmptyGrid();return;}
  }
  await load(force||!!data);
  if(detail.open&&selected?.id&&!movieRequest){
   const id=selected.id,ticket=movieEpoch;
   try{await loadMovie(id,{exact:true,accept:()=>detail.open&&selected?.id===id&&ticket===movieEpoch})}
   catch(error){if(error.status!==409&&error.status!==400)throw error}
  }
  if(currentActor)loadActors();
 }
 async function load(force=false){
  if(window.managerNavigationState?.route||actorsView)return;
  clearTimeout(timer);controller?.abort();controller=new AbortController();const signal=controller.signal,ticket=++epoch,filters=criteria(),key=JSON.stringify(filters);
  if(force||key!==scope)snapshot='';
  if(!force&&!data&&!snapshot){
   try{
    const previous=JSON.parse(sessionStorage.getItem('velvet-browse-snapshot')||'null');
    if(previous?.scope===key&&typeof previous.id==='string')snapshot=previous.id;
   }catch(error){}
  }
  busy(true);
  let result;
  for(let attempt=0;attempt<2;attempt++){
   try{result=await get('/api/library/query?'+new URLSearchParams({...filters,offset:(Math.max(1,page)-1)*pageSize,limit:pageSize,snapshot}),signal);break}
   catch(error){
    if(ticket!==epoch||signal.aborted)return;
    if(error.status!==409||attempt)throw error;
    const hadSnapshot=Boolean(snapshot);
    snapshot='';
    if(chosen.size)clearSelection('片库资料已变化，已清空过期选择');
    if(!hadSnapshot)await new Promise(resolve=>setTimeout(resolve,100));
    if(ticket!==epoch||signal.aborted)return;
   }
  }
  if(ticket!==epoch||signal.aborted||window.managerNavigationState?.route||actorsView)return;
  if(chosen.size&&(key!==scope||data?.revision!==result.revision))clearSelection('筛选或资料已变化，已清空原选择范围');
  scope=key;snapshot=result.snapshot;data=result;
  lastRevision=JSON.stringify({revision:result.revision,covers:result.criteria?._covers??null});
  try{sessionStorage.setItem('velvet-browse-snapshot',JSON.stringify({scope:key,id:snapshot}))}catch(error){}
  total=result.total;maxpage=Math.max(1,Math.ceil(total/pageSize));
  if(page>maxpage){page=maxpage;return load(false)}
  filtered=result.items;busy(false);draw();
  if(viewScroll){
   if(viewScroll.scope===key){
    window.scrollTo(0,viewScroll.top);
    if(viewScroll.focus)focusCard(viewScroll.focus);
   }
   viewScroll=null;
  }
  loadTagOptions();saveViewState();
 }
 const revealThumbnail=image=>{
  if(!image.isConnected||!image.dataset.librarySrc)return;
  image.src=image.dataset.librarySrc;
  delete image.dataset.librarySrc;
 };
 const thumbnailObserver=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
  for(const entry of entries){
   if(!entry.isIntersecting)continue;
   thumbnailObserver.unobserve(entry.target);
   revealThumbnail(entry.target);
  }
 },{rootMargin:'280px 0px'}):null;
 function observeThumbnails(){
  thumbnailObserver?.disconnect();
  for(const image of $('grid').querySelectorAll('img[data-library-src]')){
   if(thumbnailObserver)thumbnailObserver.observe(image);
   else revealThumbnail(image);
  }
 }
 function draw(){
  stopPreviews();
  const focused=document.activeElement;
  const focusedKey=focused?.closest('.movieCard')?.dataset.cardKey;
  const focusSelector=focused?.matches?.('.cardPreviewAction')?'.cardPreviewAction':
   focused?.matches?.('.cardSelection input')?'.cardSelection input':'.movieCardOpen';
  for(const interval of hoverTimers.values())clearInterval(interval);hoverTimers.clear();
  $('grid').setAttribute('aria-busy','false');
  if(data.items.length)$('grid').innerHTML=data.items.map(item=>item.kind==='collection'?collectionCard(item):videoCard(item,true)).join('');
  else drawEmptyGrid();
  if(typeof syncMovieCardTextPrivacy==='function'&&document.documentElement?.matches?.('.privacyMode.privacyText'))syncMovieCardTextPrivacy();
  observeThumbnails();renderCriteria();window.AtlasView?.update(data.movies,criteriaLabels().length===0 && !collectionId());
  const summary=data.summary;$('stats').innerHTML=[[summary.movies,'部作品'],[summary.favorites,'个收藏'],(summary.bytes/1073741824).toFixed(1)+' GB',summary.unwatched].map((item,i)=>{const value=Array.isArray(item)?item[0]:item,label=Array.isArray(item)?item[1]:i===2?'总容量':'部尚未观看';return `<div class="stat"><b>${value}</b><small>${label}</small></div>`}).join('');
  $('clearFiltersButton').hidden=!activeTags.size&&[['q',''],['length','all'],['vrFilter',''],['censorFilter',''],['domesticFilter',''],['amateurFilter',''],['resolution','0'],['tag',''],['excludeTag',''],['actor',''],['studio',''],['scrapeState',''],['reviewFilter','']].every(([id,value])=>$(id).value===value);
  syncTagSelection();
  renderPagination();selectionBar();renderCollectionHeader();if(focusedKey)focusCard(focusedKey,focusSelector);
  if(!document.body.dataset.libraryReadyMs)requestAnimationFrame(()=>requestAnimationFrame(()=>document.body.dataset.libraryReadyMs=String(Math.round(performance.now()))));
 }
 function collectionCard(item){return `<article class="card movieCard" data-card-key="${esc(item.key)}" role="button" tabindex="0" data-id="${item.id}" onclick="serverBrowse.openCollection(this.dataset.id)" onkeydown="activateMovieCard(event,this)"><div class="picture collectionMosaic ${item.custom_cover?'customCollectionCover':''}">${(item.custom_cover?[item.custom_cover]:item.previews).map((id,i)=>`<div class="collectionTile"><span>${String(i+1).padStart(2,'0')}</span><img loading="lazy" decoding="async" data-library-src="/thumb/${id}-cover.jpg" alt="" onerror="collectionImageFallback(this,${id})"></div>`).join('')}<label class="cardSelection ${chosen.has(item.key)?'selected':''}" onclick="event.stopPropagation()"><input type="checkbox" aria-label="选择视频集 ${esc(item.title)}" ${chosen.has(item.key)?'checked':''} data-key="${esc(item.key)}" onchange="serverBrowse.toggleKey(this.dataset.key,this.checked);this.closest('label').classList.toggle('selected',this.checked)"></label><span class="collectionCount">${item.hit_count} / ${item.total_count} 集</span></div><div class="info"><div class="movieCode">视频集</div><b>${esc(item.title)}</b><small class="movieActors">命中 ${item.hit_count} 个条目 · 全集 ${item.total_count} 个</small></div></article>`}
 function toggleKey(key,value){if(!selectionMode||selectionBusy||pending||queryFailed)return;const item=data?.items.find(row=>row.key===key);if(!item)return;if(value){if(chosen.size>=500){toast('一次最多选择500张卡片');return}chosen.set(key,item);if(item.kind==='movie')chosenIds.add(item.id)}else{chosen.delete(key);chosenIds.delete(item.id)}selectionBar()}
 function toggle(id,value){const item=data?.items.find(row=>row.kind==='movie'&&row.id===id);if(item)toggleKey(item.key,value)}
 function selectPage(){if(!selectionMode||pending||queryFailed||!data?.items.length)return;const remove=data.items.every(item=>chosen.has(item.key));for(const item of data.items)toggleKey(item.key,!remove);draw()}
 function clearSelection(message=''){chosen.clear();chosenIds.clear();selectionBar();if(message)toast(message)}
 function updateSelectionControls(){
  const toggle=$('cardSelectionToggle'),choosePage=$('choosePageButton');
  if(!toggle||!choosePage)return;
  $('grid').dataset.selecting=String(selectionMode);
  toggle.hidden=false;
  toggle.textContent=selectionMode?'完成选择':'选择视频';
  toggle.setAttribute('aria-pressed',String(selectionMode));
  choosePage.hidden=!selectionMode;
 }
 function toggleSelectionMode(){
  if(selectionBusy)return;
  selectionMode=!selectionMode;
  if(selectionMode)stopPreviews();
  else{
   clearSelection();
   $('grid').querySelectorAll('.cardSelection input:checked').forEach(input=>{
    input.checked=false;
    input.closest('.cardSelection').classList.remove('selected');
   });
  }
  updateSelectionControls();
 }
 updateSelectionControls();
 function selectionBar(){
  let bar=$('pagedSelection');if(!bar){bar=document.createElement('div');bar.id='pagedSelection';bar.className='pagedSelection';$('grid').before(bar)}
  const entries=[...chosen.values()],movies=entries.reduce((n,item)=>n+(item.kind==='collection'?item.hit_count:1),0),bytes=entries.reduce((n,item)=>n+item.size,0);
  const pageCount=data?.items.filter(item=>chosen.has(item.key)).length||0,collections=entries.filter(item=>item.kind==='collection').length;
  $('chosenCount').textContent=movies;$('batchScrapeAction').hidden=!movies;bar.hidden=!entries.length;
  const expanded=entries.length&&bar.querySelector('details')?.open;
  bar.innerHTML=`<strong>本页已选 ${pageCount} · 跨页共选 ${entries.length} 张卡片 · ${movies} 部作品 · ${diskBytes(bytes)}</strong><button onclick="serverBrowse.clearSelection();serverBrowse.redraw()">清空选择</button>${collections?`<p class="muted">${collections} 个已选合集按当前条件包含命中的作品。</p>`:''}<details ${expanded?'open':''}><summary>查看及移除已选条目</summary>${entries.map(item=>`<div class="row"><span>${esc(item.title)}</span><button data-key="${esc(item.key)}" onclick="serverBrowse.remove(this.dataset.key)">移除</button></div>`).join('')}</details>`;
 }
 async function members(offset=0,limit=100){if(!chosen.size)throw Error('请先选择视频');return api('/api/library/selection',{snapshot,keys:[...chosen.keys()],offset,limit})}
 async function scrape(){
  if(selectionBusy||!chosen.size)return;selectionBusy=true;
  const fixedSnapshot=snapshot,fixedKeys=[...chosen.keys()];let submitted=0,skipped=0,failures=[];
  const requestRange=offset=>api('/api/library/selection',{snapshot:fixedSnapshot,keys:fixedKeys,offset,limit:50});
  try{const first=await requestRange(0);skipped=first.total-first.eligible;
   for(let offset=0;offset<first.total;offset+=50){const batch=offset?await requestRange(offset):first,ids=batch.items.filter(item=>item.code?.trim()).map(item=>item.id);if(!ids.length)continue;const result=await api('/api/amane-submit',{ids});submitted+=result.submitted;skipped+=result.skipped;failures.push(...result.failures)}
   toast(`已按固定范围提交 ${submitted} 个编号 · 跳过 ${skipped}${failures.length?' · 失败 '+failures.length:''}`);if(submitted)showJobs()
  }catch(error){toast(`已提交 ${submitted} 个编号；后续停止：${error.message}`)}finally{selectionBusy=false}
 }
 async function loadMovie(id,options={}){
  const parameters=new URLSearchParams({id,exact:options.exact?'1':'0'});for(const key of ['version_offset','part_offset','version_limit','part_limit','revision'])if(options[key]!==undefined)parameters.set(key,options[key]);
  if(options.edit)parameters.set('max_files','100');
  const result=await get((options.edit?'/api/library/movie?':'/api/library/detail?')+parameters,options.signal);
  if(options.accept&&!options.accept())return null;
  const movie=result.detail?MovieDetailView.movie(result.detail):result.movie;library.review={...library.review,...result.review,files:{...library.review?.files,...result.review?.files}};const incoming=new Set(movie._versions.flatMap(version=>version._parts.map(part=>part.id)));for(const [key,cached]of details)if(key===movie.movie_key||cached._versions.some(version=>version._parts.some(part=>incoming.has(part.id))))details.delete(key);details.set(movie.movie_key,movie);while(details.size>20)details.delete(details.keys().next().value);
  library.movies=[...details.values()];library.videos=library.movies.flatMap(work=>work._versions.flatMap(version=>version._parts));const cachedIds=new Set(library.videos.map(part=>String(part.id)));library.review.files=Object.fromEntries(Object.entries(library.review.files||{}).filter(([id])=>cachedIds.has(id)));return movie;
 }
 function cancelMovieOpen(){
  movieRequest?.abort();
  movieRequest=null;
  ++movieEpoch;
 }
 async function openMovie(id,exact,show){
  if(detail.open&&detailHasChanges()&&!await allowManagementLeave(true)){window.MovieDetailView?.restore();return false}
  cancelMovieOpen();
  window.MovieDetailView?.cancelPending();
  const request=movieRequest=new AbortController(), ticket=movieEpoch, navigation=window.MovieDetailView?.generation;
  // A queued native close event belongs to the previous visit when this request started closed.
  request.startedClosed=!detail.open;
  const card=typeof document.querySelector==='function'?document.querySelector(`#grid [data-video-id="${Number(id)}"]`):null;
  if(card){
   card.setAttribute('aria-busy','true');
   request.signal.addEventListener('abort',()=>card.removeAttribute('aria-busy'),{once:true});
  }
  const accept=()=>!request.signal.aborted&&ticket===movieEpoch&&(!window.MovieDetailView||navigation===window.MovieDetailView.generation);
  try{
   const paging=window.MovieDetailView?.parameters?.(id)||{};
   const options={exact,signal:request.signal,accept};
   let movie;
   try{movie=await loadMovie(id,{...paging,...options})}
   catch(error){
    if(!accept()||(error.status!==409&&(error.status!==400||!Object.keys(paging).length)))throw error;
    if(error.status===409)await new Promise(resolve=>setTimeout(resolve,100));
    if(!accept())return false;
    movie=await loadMovie(id,options);
   }
   if(!movie||!accept())return false;
   if(!detail.open){
    const onPage=card&&data?.items.some(item=>item.id===Number(id)&&item.kind==='movie');
    detailSequence=onPage?data.items.filter(item=>item.kind==='movie'):[];
    returnCardKey=onPage?card.dataset.cardKey:'';
    if(onPage&&typeof rememberCinemaCard==='function')rememberCinemaCard(movie.id,card);
   }
   detailIndex=detailSequence.findIndex(item=>item.movie_key===movie.movie_key);
   show(movie.id??id,true);
   if(movie._detail)MovieDetailView.show(movie._detail);
   renderDetailSequence();
   return true;
  }catch(error){
   if(accept()&&error.name!=='AbortError')toast(error.message);
   return false;
  }finally{
   if(movieRequest===request){movieRequest=null;card?.removeAttribute('aria-busy')}
  }
 }
 function renderDetailSequence(){
  const nav=$('detailSequence');if(!nav)return;
  nav.hidden=detailIndex<0||detailSequence.length<2;
  if(nav.hidden)return;
  $('detailSequenceCount').textContent=`本页作品 ${detailIndex+1} / ${detailSequence.length}`;
  $('previousWork').disabled=sequenceBusy||detailIndex===0;
  $('nextWork').disabled=sequenceBusy||detailIndex+1===detailSequence.length;
 }
 async function stepWork(direction){
  if(!detail.open||sequenceBusy||detailIndex<0||![-1,1].includes(direction))return;
  const target=detailSequence[detailIndex+direction];if(!target)return;
  sequenceBusy=true;renderDetailSequence();
  try{await openVideo(target.id,true)}
  finally{sequenceBusy=false;renderDetailSequence()}
 }
 async function relations(){const range=chosen.size?await members():null;if(range&&range.files>100)throw Error('关系编辑一次最多100个文件，请缩小选择范围');if(range){const works=[];for(let offset=0;offset<range.items.length;offset+=4)works.push(...await Promise.all(range.items.slice(offset,offset+4).map(item=>loadMovie(item.id,{edit:true}))));if(works.reduce((n,work)=>n+work._versions.reduce((sum,version)=>sum+version._parts.length,0),0)>100)throw Error('所选作品含其它版本，合计超过100个文件，请缩小选择范围');library.movies=works;library.videos=works.flatMap(work=>work._versions.flatMap(version=>version._parts));chosenIds.clear();for(const item of range.items)chosenIds.add(item.id)}else if(selected){const work=await loadMovie(selected.id,{exact:true});if(work._edit_file_count>100)return {ids:[selected.id],notice:'此作品包含较多索引文件，本次仅编辑当前文件，不批量修改整部作品。'};await loadMovie(selected.id,{edit:true})}}
 async function random(){try{const result=await get('/api/library/random?snapshot='+snapshot);openVideo(result.id,true)}catch(error){toast(error.message)}}
 function openCollection(id){
  const previous=saveViewState();
  collectionReturn={...previous,cardFocus:'collection:'+id};
  const url=new URL(location.href);
  url.searchParams.set('collection',id);
  history.pushState(null,'',url);
  page=1;saveViewState();render();
 }
 function focusCard(key,selector='.movieCardOpen'){
  const card=document.querySelector('.movieCard[data-card-key="'+CSS.escape(key)+'"]');
  const target=card?.querySelector(selector)||card?.querySelector('.movieCardOpen')||card;
  target?.focus({preventScroll:true});
 }
 detail.addEventListener('close',()=>{
  if(detail.open||movieRequest?.startedClosed)return;
  // A native dialog may already have returned focus, and the user may have tabbed onward.
  const focus=document.activeElement;
  if(returnCardKey&&(!focus||focus===document.body||detail.contains(focus)))focusCard(returnCardKey);
  returnCardKey='';detailSequence=[];detailIndex=-1;
 });
 function leaveCollection(){
  const previous=collectionReturn;
  saveViewState();
  const url=new URL(location.href);
  url.searchParams.delete('collection');
  history.pushState(null,'',url);
  collectionReturn=null;
  if(previous){applyView(previous);persistViewState(previous)}
  else{page=1;saveViewState();render()}
 }
 function renderCollectionHeader(){let header=$('pagedCollectionHeader');if(!header){header=document.createElement('section');header.id='pagedCollectionHeader';$('topPagination').before(header)}const info=data.collection_info;header.hidden=!collectionId();if(!collectionId())return;header.innerHTML=`<div class="facetHeader"><button onclick="serverBrowse.leaveCollection()">← 返回片库</button><h3>${esc(info?.title||'视频集')}</h3><span>当前命中 ${data.movies} / 全集 ${info?.total_count||0} 个条目</span><button onclick="resetFilters()">查看本合集全部 · 清除筛选</button></div>`+collectionCoverOptions(info)}
 function collectionCoverOptions(info){
  if(!info||(!data.items.length&&!info.custom_cover))return '';
  const options=data.items.filter(item=>item.kind==='movie').map(item=>`<option value="${item.id}" ${item.id===info.custom_cover?'selected':''}>${esc(item.title)}</option>`).join('');
  return `<details class="collectionCoverSettings"><summary>合集封面</summary><div class="row">
   <label>选择本页作品<select id="collectionCoverChoice"><option value="">选择作品</option>${options}</select></label>
   <button onclick="serverBrowse.saveCollectionCover(this)">保存封面</button>
   ${info.custom_cover?'<button onclick="serverBrowse.saveCollectionCover(this,true)">恢复自动封面</button>':''}</div></details>`;
 }
 async function saveCollectionCover(button,reset=false){
  const collection=collectionId(),choice=$('collectionCoverChoice').value;
  if(button.disabled||(!reset&&!choice))return;
  button.disabled=true;
  try{
   await api('/api/library/collection-cover',{collection,video_id:reset?null:Number(choice)});
   if(collection===collectionId()){await refresh(true);toast('合集封面已更新')}
  }catch(error){toast(error.message)}
  finally{if(button.isConnected)button.disabled=false}
 }
 const filterDefaults={length:'all',censorFilter:'',domesticFilter:'',amateurFilter:'',vrFilter:'',
  resolution:'0',scrapeState:'',reviewFilter:'',metadataGap:'',q:'',actor:'',studio:'',excludeTag:''};
 function criteriaLabels(){
  const prefixes={q:'搜索',actor:'演员',studio:'厂商',excludeTag:'排除标签'};
  const labels=Object.entries(filterDefaults).flatMap(([id,initial])=>{
   const input=$(id),value=(window.WorkflowFilters?.values().filters[id]??input.value).trim();if(value===initial||(id==='actor'&&currentActor))return [];
   const option=Array.from(input.options||[]).find(item=>item.value===value);
   const label=prefixes[id]?prefixes[id]+' · '+value:(option?.textContent||value).trim();
   return [{id,label,value:''}];
  });
  if(currentActor)labels.push({id:'actorPage',label:'演员 · '+currentActor,value:''});
  if(activeCatalogFacet)labels.push({id:'facet',label:({studio:'厂商',series:'系列',director:'导演',publisher:'发行商'}[activeCatalogFacet.kind]||'分类')+' · '+activeCatalogFacet.name,value:''});
  const draft=window.WorkflowFilters?.values();
  const tagLogic=(draft?.filters.tagLogic||$('tagLogic').value)==='any'?'任一标签':'全部标签';
  for(const tag of draft?.tags||activeTags)labels.push({id:'tag',label:tagLogic+' · '+tag,value:tag});
  return labels;
 }
 function renderCriteria(){
  const panel=$('filterSummary');if(!panel)return;
  const labels=criteriaLabels();const hasOrigin=Boolean(history.state?.velvetOrigin);
  if(hasOrigin&&panel.nextElementSibling!==$('actorProfile'))$('actorProfile').before(panel);
  if(!hasOrigin&&panel.previousElementSibling!==$('activeTags'))$('activeTags').after(panel);
  panel.hidden=!labels.length&&!hasOrigin;
  if($('openFilters'))$('openFilters').textContent=labels.length?'筛选 ('+labels.length+')':'筛选';
  panel.innerHTML=(hasOrigin?'<button type="button" onclick="returnToSourceFilm()">← 返回原影片</button>':'')+(labels.length?`<span class="muted" role="status">命中 ${data.movies} 部作品</span>`+
   labels.map(({id,label,value})=>`<button type="button" data-filter="${id}" data-value="${esc(value)}" onclick="serverBrowse.clearCriterion(this)" aria-label="移除 ${esc(label)}"><span class="criteriaValue">${esc(label)}</span><span aria-hidden="true">×</span></button>`).join(''):'');
 }
 function clearCriterion(button){
  const {filter,value}=button.dataset;
  if(filter==='actorPage'){currentActor='';actorReturn=null;$('actor').value='';$('actor').disabled=false;$('actorProfile').hidden=true;$('pageTitle').textContent='全部视频'}
  else if(filter==='tag'){activeTags.delete(value);syncTagSelection()}
  else if(filter==='facet'){activeCatalogFacet=null;$('actorProfile').hidden=true}
  else if(Object.hasOwn(filterDefaults,filter))$(filter).value=filterDefaults[filter];
  else return;
  page=1;$('q').focus({preventScroll:true});render(true);
 }
 function drawEmptyGrid(){
  const grid=$('grid'),summary=criteriaLabels().map(item=>item.label).join(' · '),status=library.status||{};
  const add='<button class="accent" onclick="folderDialog.showModal()">导入目录</button>';
  const isMain=mode==='all'&&!collectionId()&&!summary;
  let heading='当前范围内没有视频',description='可返回片库浏览全部视频。';
  let actions=`<button onclick="setMode('all')">返回全部视频</button>`;
  if(!library.folders?.length&&data.summary.movies===0){
   heading='导入你的第一批视频';description='选择一个视频目录。Velvet 会扫描子目录，但不会移动原文件。';actions=add;
  }else if(isMain&&status.running){
   heading='正在扫描目录';description='找到的视频会逐步出现在这里。';actions='';
  }else if(isMain&&data.summary.movies===0){
   heading=status.finished&&!status.errors?'扫描完成，片库里还没有视频':'片库里还没有视频';
   description=status.errors?'有目录或文件未能处理，可查看扫描状态，也可以换个目录。':'确认目录里有支持的视频文件，或选另一个目录。';
   actions=add;
  }else if(summary){
   heading='没有符合条件的视频';description='当前条件 · '+summary;
   actions='<button onclick="resetFilters()">清除筛选</button>';
  }else if(mode==='recent'){
   heading='暂无可续播的视频';description='播放一段视频后，可在这里继续观看。';
  }
  const key=JSON.stringify([heading,description,actions]);
  if(grid.firstElementChild?.dataset.emptyState===key)return;
  grid.innerHTML=`<div class="empty"><h2>${esc(heading)}</h2><p class="emptyFilterDescription" role="status">${esc(description)}</p>${actions}</div>`;
  grid.firstElementChild.dataset.emptyState=key;
 }
 function restoreCollection(state){const url=new URL(location.href);if(state?.collection)url.searchParams.set('collection',state.collection);else url.searchParams.delete('collection');history.replaceState(history.state,'',url);collectionReturn=state?.collectionReturn||null}
 let relationTimer,relationController;
 async function relationOptions(query=''){
  relationController?.abort();relationController=new AbortController();
  try{const result=await get('/api/library/relationship-options?q='+encodeURIComponent(query),relationController.signal);
   for(const [kind,map,id] of [['movies',relationMovieNames,'relationMovieOptions'],['versions',relationVersionNames,'relationVersionOptions']]){
    for(const option of result[kind])if(!map.has(option.key))map.set(option.key,option.label);
    const list=$(id);if(list)list.innerHTML=[...map.values()].map(label=>`<option value="${esc(label)}">`).join('');
   }
  }catch(error){if(error.name!=='AbortError')throw error}
 }
 function bindRelationSuggestions(){document.querySelectorAll('input[list="relationMovieOptions"],input[list="relationVersionOptions"]').forEach(input=>input.addEventListener('input',()=>{clearTimeout(relationTimer);relationTimer=setTimeout(()=>relationOptions(input.value).catch(error=>toast(error.message)),180)}))}
 async function ensureRelationOptions(){clearTimeout(relationTimer);for(const input of document.querySelectorAll('input[list="relationMovieOptions"],input[list="relationVersionOptions"]')){const map=input.list.id==='relationMovieOptions'?relationMovieNames:relationVersionNames;if(![...map.values()].includes(input.value.trim()))await relationOptions(input.value.trim())}}
 async function retryCode(code){try{const result=await get('/api/library/lookup?code='+encodeURIComponent(code));await submitIds([result.id])}catch(error){toast(error.message)}}
 let tagRequest,tagTimer,loadedTagKey;
 function syncTagSelection(){
  const list=$('tagOptions');
  if(!list)return;
  $('tagSelectionCount').textContent=activeTags.size?`已选 ${activeTags.size} 项`:'未选择';
  $('clearTagSelection').disabled=!activeTags.size;
  list.querySelectorAll('input').forEach(input=>{input.checked=activeTags.has(input.value)});
 }
 async function loadTagOptions(){
  const panel=$('tagPanel');
  if(!panel?.open||!data)return;
  const q=$('tagSearch').value.trim(),key=JSON.stringify([q,data.revision]);
  if(loadedTagKey===key||tagRequest?.key===key)return;
  tagRequest?.controller.abort();
  const request=tagRequest={key,controller:new AbortController()};
  const list=$('tagOptions'),status=$('tagOptionsStatus');
  status.textContent='正在读取标签…';
  try{
   const result=await get('/api/library/facets?'+new URLSearchParams({kind:'tags',q}),request.controller.signal);
   if(tagRequest!==request)return;
   list.innerHTML=result.items.map(item=>`<label class="tagOption"><input type="checkbox" value="${esc(item.name)}"><span>${esc(item.name)}</span><small>${item.movies}</small></label>`).join('');
   status.textContent=!result.items.length?'没有匹配的标签':result.items.length===result.limit?'显示前 100 项，可输入名称查找其他标签':'';
   loadedTagKey=key;syncTagSelection();
  }catch(error){if(tagRequest===request&&error.name!=='AbortError')status.textContent='读取标签失败，可修改搜索词或重新展开。'}
  finally{if(tagRequest===request)tagRequest=null}
 }
 const tagPanel=$('tagPanel');
 if(tagPanel?.querySelector){
  tagPanel.addEventListener('toggle',()=>{if(tagPanel.open)loadTagOptions();else{tagRequest?.controller.abort();tagRequest=null}});
  $('tagSearch').addEventListener('input',()=>{
   tagRequest?.controller.abort();tagRequest=null;
   clearTimeout(tagTimer);tagTimer=setTimeout(loadTagOptions,150);
  });
  $('tagOptions').addEventListener('change',event=>{
   const input=event.target;
   if(input.type!=='checkbox')return;
   if(input.checked)activeTags.add(input.value);else activeTags.delete(input.value);
   syncTagSelection();if(!window.WorkflowFilters?.editing){page=1;render()}
  });
  $('clearTagSelection').addEventListener('click',()=>{activeTags.clear();syncTagSelection();if(!window.WorkflowFilters?.editing){page=1;render()}});
 }
 let suggestTimer;
 async function suggest(id,kind){try{const result=await get('/api/library/facets?'+new URLSearchParams({kind,q:$(id).value}));$('suggest-'+id).innerHTML=result.items.map(item=>`<option value="${esc(item.name)}" label="${item.movies} 部作品">`).join('')}catch(error){}}
 for(const [id,kind]of [['excludeTag','tags'],['actor','actors'],['studio','studio']]){
  const old=$(id),input=document.createElement('input');input.id=id;input.placeholder=old.options[0].textContent;input.setAttribute('list','suggest-'+id);input.onchange=old.onchange||(()=>{page=1;render()});input.onfocus=()=>suggest(id,kind);input.oninput=()=>{clearTimeout(suggestTimer);suggestTimer=setTimeout(()=>suggest(id,kind),180)};old.replaceWith(input);input.insertAdjacentHTML('afterend',`<datalist id="suggest-${id}"></datalist>`);
 }
 async function searchTitles(q,signal){
  const result=await get('/api/library/query?'+new URLSearchParams({...criteria(),q,limit:6,offset:0}),signal);
  return result.items;
 }
 return {currentListing:id=>data?.items.find(item=>item.kind!=='collection'&&Number(item.id)===Number(id)),searchTitles,render,refresh,syncTags:syncTagSelection,refreshTagOptions:loadTagOptions,clearCriterion,stepWork,restoreScroll(top,focus){viewScroll={scope:JSON.stringify(criteria()),top:Number(top)||0,focus}},error:showError,relationOptions,bindRelationSuggestions,ensureRelationOptions,retryCode,resetCollection(){const url=new URL(location.href);url.searchParams.delete('collection');history.replaceState(history.state,'',url);collectionReturn=null},loadMovie,openMovie,toggle,toggleKey,toggleSelectionMode,selectPage,clearSelection,scrape,random,relations,openCollection,leaveCollection,restoreCollection,collectionCard,saveCollectionCover,get reopeningDetail(){return Boolean(movieRequest?.startedClosed)},get collectionId(){return collectionId()},get collectionReturn(){return collectionReturn},async repairSnapshot(){const filters=criteria();if(!pending&&!queryFailed&&snapshot&&JSON.stringify(filters)===scope)return snapshot;const first=await get('/api/library/query?'+new URLSearchParams({...filters,limit:1}));return first.snapshot},get total(){return total},get ready(){return !!data},cancel(){viewScroll=null;stopPreviews();clearTimeout(timer);controller?.abort();busy(false);++epoch;cancelMovieOpen()},redraw:()=>data&&draw(),remove(key){const item=chosen.get(key);chosen.delete(key);if(item)chosenIds.delete(item.id);draw()}};
})();window.serverBrowse=serverBrowse;
