/* Keep the existing playback/edit handlers; make reading the default detail view. */
let filmArtwork=[],artworkFilter='all',detailGeneration=0,artworkPollTimer,artworkPollRounds=0;
const detailBody=detail.querySelector('.dialogBody');
const originalFigure=$('coverPreview').parentElement;
const playbackActions=detailBody.querySelector('.playback-actions');
const phonePlayer=document.createElement('button');
phonePlayer.type='button';phonePlayer.hidden=true;
phonePlayer.onclick=()=>FilmPlayback.phone();
const hostPlayer=$('externalPlayback'),hostFolder=$('revealPlayback');
hostPlayer.before(phonePlayer);
const playbackHint=$('player').nextElementSibling;
playbackHint.id='playbackFeedback';playbackHint.setAttribute('role','status');
const hero=document.createElement('section');hero.className='filmHero';hero.innerHTML='<div class="filmPoster"></div><div class="filmSummary"><div id="filmSummary"></div></div>';
hero.querySelector('.filmPoster').append($('coverPreview'));originalFigure.remove();hero.querySelector('.filmSummary').append(playbackActions);
const playbackSection=document.createElement('section');playbackSection.id='filmPlayback';playbackSection.hidden=true;playbackSection.append($('player'),playbackHint);
playbackSection.insertAdjacentHTML('beforeend','<div id="playbackRecovery" class="row"></div><div id="lanPlayerLinks"></div><div class="row playbackTracks"><div id="playbackSubtitles"></div><div id="playbackAudio"></div></div>');
const credits=$('actorLinks');credits.id='filmCreditLinks';credits.removeAttribute('style');credits.className='';
const facts=document.createElement('section');facts.className='atlasFacts';facts.innerHTML='<h3>基础资料</h3>';const versionTools=detail.querySelector('.dialogTools');facts.append(credits,versionTools);hero.append(facts);
function placeVersionTools(){
 const glass=document.documentElement.dataset.material==='glass';
 const summary=hero.querySelector('.filmSummary');
 if(glass&&playbackActions.parentNode!==hero)hero.append(playbackActions);
 if(!glass&&playbackActions.parentNode!==summary)summary.append(playbackActions);
 if(versionTools.classList.contains('singlePartOnly'))versionTools.hidden=!glass;
 if(glass&&versionTools.parentNode!==detailBody)hero.after(versionTools);
 if(!glass&&versionTools.parentNode!==facts)facts.append(versionTools);
}
new MutationObserver(placeVersionTools).observe(document.documentElement,{attributes:true,attributeFilter:['data-material']});
const backdrop=document.createElement('img');backdrop.className='cinemaBackdrop';backdrop.alt='';backdrop.hidden=true;
hero.querySelector('.filmPoster').append(backdrop);
const heroPreview=document.createElement('button');heroPreview.type='button';heroPreview.className='atlasSceneLink';heroPreview.hidden=true;
hero.querySelector('.filmPoster').append(heroPreview);
backdrop.onerror=()=>{backdrop.hidden=heroPreview.hidden=true};
const gallerySection=document.createElement('section');gallerySection.className='filmGallery';gallerySection.innerHTML='<div class="filmSectionHeader"><div><h3>剧照与预览</h3><small id="filmGalleryStatus" class="muted">正在加载图片…</small></div><button onclick="retryFilmArtwork()">获取 / 重试剧照</button></div><nav id="filmGalleryFilters" class="filmGalleryFilters"></nav>';gallerySection.append($('shots'));
const editor=document.createElement('details');editor.id='filmEditor';editor.className='filmEditor filmDisclosure';editor.innerHTML='<summary>更多资料</summary><div id="filmEditorBody"></div>';
while(detailBody.firstChild)editor.querySelector('#filmEditorBody').append(detailBody.firstChild);
editor.querySelector('#filmEditorBody').append($('autoTagDetail'));
const secondary=document.createElement('div');secondary.id='filmSecondary';
editor.querySelector('#filmEditorBody').prepend(secondary,hostFolder);
const returnLabel=document.createElement('span');returnLabel.className='glassReturnLabel';returnLabel.textContent='返回';
detail.querySelector('.dialogChrome .close').append(returnLabel);
const versionHeading=document.createElement('h3');versionHeading.className='glassVersionHeading';versionHeading.textContent='版本与分段';versionTools.prepend(versionHeading);
const overview=document.createElement('section');overview.className='atlasPlot';overview.hidden=true;
detailBody.append(hero,playbackSection,overview,gallerySection,editor,$('detailSequence'));placeVersionTools();
playbackActions.append($('fav'));
const saveButton=detail.querySelector('button[onclick="saveVideo()"]');saveButton.hidden=true;
const forgetButton=detail.querySelector('button[onclick="forget()"]');editor.querySelector('#filmEditorBody').append(forgetButton);
const identification=document.createElement('p');
identification.className='muted';
identification.setAttribute('role','status');
$('fields').before(identification);
let identificationRequest;
editor.addEventListener('toggle',()=>{
 saveButton.hidden=!editor.open;
 if(editor.open&&selected?.id)loadIdentification();
 else identificationRequest?.abort();
});
detail.addEventListener('close',()=>identificationRequest?.abort());
async function loadIdentification(){
 identificationRequest?.abort();
 const request=identificationRequest=new AbortController();
 const id=selected.id,generation=detailGeneration;
 identification.textContent='正在读取编号识别依据…';
 try{
  const response=await fetch('/api/identification/'+id,{signal:request.signal});
  if(!response.ok)throw Error('读取失败');
  const result=await response.json();
  if(request.signal.aborted||generation!==detailGeneration||!editor.open)return;
  const {filename,directory,nfo}=result.candidates;
  identification.textContent=`当前编号：${result.code||'未识别'}${result.locked?'（已锁定）':''} · 文件名：${filename||'无'} · 父目录：${directory||'无'} · NFO：${nfo||'无'}${result.warning?' · '+result.warning:''}。修改编号并保存后会锁定。`;
  if(result.conflict){
   const choices=document.createElement('span');choices.className='row';
   choices.append('编号有冲突，请选择后保存');
   for(const code of result.alternatives){
    const button=document.createElement('button');
    button.type='button';button.textContent=code;
    button.onclick=()=>{
     const field=$('edit_code');field.value=code;
     field.dispatchEvent(new Event('input',{bubbles:true}));field.focus();
    };
    choices.append(button);
   }
   identification.append(choices);
  }
 }catch(error){if(!request.signal.aborted&&generation===detailGeneration)identification.textContent='暂时无法读取编号识别依据，仍可手动填写编号。'}
}
const imageDialog=document.createElement('dialog');imageDialog.id='artworkLightbox';imageDialog.setAttribute('aria-labelledby','artworkLightboxTitle');imageDialog.innerHTML=workflowHeader('artworkLightboxTitle','图片预览','closeArtworkLightbox()')+'<div class="dialogBody"><img id="artworkLightboxImage" alt=""></div><div class="lightboxNav"><button onclick="moveArtwork(-1)" aria-label="上一张">← 上一张</button><button onclick="moveArtwork(1)" aria-label="下一张">下一张 →</button></div>';document.body.append(imageDialog);
let lightboxIndex=0,lightboxOpener,lightboxItems=[],lightboxFromCard=false,cardArtworkRequest=null;
imageDialog.addEventListener('close',()=>{
 if(imageDialog.open)return;
 $('artworkLightboxImage').removeAttribute('src');
 lightboxItems=[];lightboxFromCard=false;
 const opener=lightboxOpener;
 lightboxOpener=null;
 if(opener?.isConnected){
  const target=opener.getClientRects().length?opener:opener.closest('.movieCard')?.querySelector('.movieCardOpen');
  target?.focus({preventScroll:true});
 }
});
function closeArtworkLightbox(){imageDialog.close()}
function showArtwork(items,index,opener,fromCard=false){
 const item=items[index];if(!item)return;
 lightboxItems=items;lightboxIndex=index;lightboxFromCard=fromCard;
 imageDialog.classList.toggle('artworkSingle',items.length<=1);
 $('artworkLightboxImage').src=item.url;$('artworkLightboxImage').alt=item.label;
 $('artworkLightboxTitle').textContent=item.label+' · '+(index+1)+' / '+items.length;
 if(!imageDialog.open){lightboxOpener=opener;imageDialog.showModal()}
}
function openArtwork(index){showArtwork(filmArtwork,index,document.activeElement)}
function moveArtwork(delta){
 if(lightboxItems.length>1)showArtwork(lightboxItems,(lightboxIndex+delta+lightboxItems.length)%lightboxItems.length,lightboxOpener,lightboxFromCard)
}
function cancelCardArtwork(){
 cardArtworkRequest?.abort();cardArtworkRequest=null;
 if(lightboxFromCard&&imageDialog.open){
  $('artworkLightboxImage').removeAttribute('src');imageDialog.close();
 }
}
async function previewCardArtwork(event,button,id){
 event.stopPropagation();
 const available=()=>button.isConnected&&!detail.open&&!document.documentElement.classList.contains('privacyMode')&&button.closest('#grid')?.dataset.selecting!=='true';
 if(!available())return;
 cancelCardArtwork();
 if(typeof stopCardPreview==='function')stopCardPreview(button.closest('.picture'));
 const request=cardArtworkRequest=new AbortController(),{signal}=request;
 const current=()=>!signal.aborted&&cardArtworkRequest===request&&available();
 button.setAttribute('aria-busy','true');
 const clear=()=>button.removeAttribute('aria-busy');
 signal.addEventListener('abort',clear,{once:true});
 try{
  const response=await fetch('/api/video-artwork/'+id,{signal});
  if(!response.ok)throw Error('artwork unavailable');
  const {items}=await response.json();
  if(!current())return;
  const shots=items.filter(item=>item?.kind==='still'||item?.kind==='screenshot');
  if(shots.length)showArtwork(shots,0,button,true);
  else toast('暂无可预览的剧照或截图');
 }catch(error){if(current())toast('暂时无法读取预览图片')}
 finally{if(cardArtworkRequest===request){cardArtworkRequest=null;clear()}}
}
imageDialog.addEventListener('keydown',event=>{if(event.key==='ArrowLeft'){event.preventDefault();moveArtwork(-1)}if(event.key==='ArrowRight'){event.preventDefault();moveArtwork(1)}});
// The desktop detail shares the workspace with the live navigation rail.
const filmViewport=matchMedia('(min-width:751px)'),lockedFilmSurfaces=new Set();
function syncFilmSurfaces(){
 const workspace=detail.open&&detail.hasAttribute('data-workspace');
 const drawer=workspace&&document.documentElement.dataset.material==='glass'&&document.querySelector('body>aside').classList.contains('atlasOpen');
 const railActive=workspace&&(filmViewport.matches||drawer);
 detail.inert=Boolean(drawer);
 for(const el of document.querySelectorAll('body>main,body>aside,body>.atlasBar,body>.atlasTabs,#managerView')){
  const lock=workspace&&!(railActive&&el.matches('aside'));
  if(lock&&!el.inert){el.inert=true;lockedFilmSurfaces.add(el)}
  else if(!lock&&lockedFilmSurfaces.delete(el))el.inert=false;
 }
 if(workspace)detail.setAttribute('aria-modal',String(!railActive));
 else{detail.removeAttribute('aria-modal');detail.removeAttribute('data-workspace')}
}
let featureOrigin=null;
detail.addEventListener('close',()=>{
 if(!featureOrigin||detail.open)return;
 const origin=featureOrigin;featureOrigin=null;
 requestAnimationFrame(()=>{
  if(!detail.open&&origin.isConnected&&!origin.closest('[inert],[hidden]'))origin.focus({preventScroll:true});
 });
});
function presentFilmDetail(){
 featureOrigin=document.documentElement.dataset.material==='glass'?document.activeElement.closest('.featureDetail'):null;
 detail.setAttribute('data-workspace','');detail.show();syncFilmSurfaces();
}
filmViewport.addEventListener('change',syncFilmSurfaces);
new MutationObserver(syncFilmSurfaces).observe(document.documentElement,{attributes:true,attributeFilter:['data-material']});
new MutationObserver(syncFilmSurfaces).observe(detail,{attributes:true,attributeFilter:['open']});
document.addEventListener('keydown',event=>{
 if(!detail.open||!detail.hasAttribute('data-workspace')||document.querySelector(':modal')||event.defaultPrevented)return;
 if(event.key==='Escape'){event.preventDefault();closeDetail(true);return}
 if(event.key!=='Tab'||detail.getAttribute('aria-modal')!=='true')return;
 const items=[...detail.querySelectorAll('button,select,input,textarea,summary,a[href],[tabindex="0"]')].filter(el=>el.tabIndex>=0&&!el.disabled&&el.getClientRects().length);
 if(!items.length)return;
 const end=event.shiftKey?items[0]:items.at(-1);
 if(document.activeElement===end||!detail.contains(document.activeElement)){event.preventDefault();(event.shiftKey?items.at(-1):items[0]).focus()}
});
let leavingViaRail=false;
document.querySelector('body>aside').addEventListener('click',async event=>{
 const button=event.target.closest('button');
 if(!button||button.id==='navigationToggle'||button.closest('.officialGlass')||!detail.open||!detail.hasAttribute('data-workspace'))return;
 event.preventDefault();event.stopImmediatePropagation();
 if(leavingViaRail)return;leavingViaRail=true;
 try{
  if(!await closeDetail())return;
  syncFilmSurfaces();button.focus({preventScroll:true});button.click();
 }finally{leavingViaRail=false}
},true);
const previousOpenVideo=openVideo;
openVideo=async function(id,exact=false){cancelCardArtwork();if(window.serverBrowse)return serverBrowse.openMovie(id,exact,showMovieDetail);return showMovieDetail(id,exact)};
function showMovieDetail(id,exact=false){
 window.filmStage?.hide();FilmPlayback.reset();identificationRequest?.abort();identification.textContent='';previousOpenVideo(id,exact,false);clearTimeout(artworkPollTimer);artworkPollRounds=0;const generation=++detailGeneration;editor.open=false;saveButton.hidden=true;saveButton.disabled=false;playbackSection.hidden=true;artworkFilter='all';filmArtwork=[];
 const v=selected;
 backdrop.hidden=heroPreview.hidden=true;backdrop.removeAttribute('src');detailBody.scrollTop=0;
 const primary=playbackActions.querySelector('[onclick="internalPlay()"]');
 primary.textContent=v.position>0&&!v.watched?'▶ 继续播放 · '+Math.floor(v.position/60)+':'+String(Math.floor(v.position%60)).padStart(2,'0'):'▶ 播放';primary.disabled=Boolean(v.missing);
 $('fav').hidden=false;
 hostPlayer.hidden=hostFolder.hidden=Boolean(library.server_mode);
 hostPlayer.textContent=library.lan_owner?'在主机上播放':'系统播放器';
 hostFolder.textContent=library.lan_owner?'在主机打开目录':'打开所在目录';
 phonePlayer.textContent=LANPlayer.isPico()?'VR 全屏播放':'用手机播放器';
 phonePlayer.hidden=!library.lan_owner;phonePlayer.disabled=Boolean(v.missing);
 const cover=$('coverPreview');const poster=cover.parentElement;
 poster.style.removeProperty('--detail-cover');
 cover.onload=()=>{if(generation===detailGeneration)poster.style.setProperty('--detail-cover','url("'+cover.getAttribute('src')+'")')};
 cover.style.display='block';cover.style.visibility='';
 loadFilmCover(cover,v.id,()=>{
  cover.style.display='none';backdrop.hidden=!backdrop.hasAttribute('src');
 });
 renderSelectedFilmSummary();
 $('shots').innerHTML='<div class="galleryEmpty">正在读取剧照与本地截图…</div>';$('filmGalleryStatus').textContent='正在加载';$('filmGalleryFilters').innerHTML='';
 const movie=(library.movies||[]).find(m=>m._versions.some(version=>version._parts.some(part=>part.id===v.id)));
 detail.querySelector('.dialogTools').hidden=!(movie?._versions.length>1||movie?._versions.some(version=>version._parts.length>1));
 loadFilmArtwork(v.id,generation);
};
async function loadFilmArtwork(id,generation){
 clearTimeout(artworkPollTimer);if(!detail.open||generation!==detailGeneration)return;
 try{const response=await fetch('/api/video-artwork/'+id);if(!response.ok)throw Error();const data=await response.json();if(generation!==detailGeneration||selected.id!==id)return;
 filmArtwork=data.items;
 const scene=filmArtwork.find(item=>item.kind==='still')||filmArtwork.find(item=>item.kind==='screenshot');
 heroPreview.hidden=!scene;
 backdrop.hidden=!scene||$('coverPreview').style.display!=='none';
 if(scene){
  const scenes=filmArtwork.filter(item=>item.kind===scene.kind);
  heroPreview.textContent=(scene.kind==='still'?'剧照':'截图')+' · 1 / '+scenes.length;
  heroPreview.setAttribute('aria-label','放大'+heroPreview.textContent);heroPreview.onclick=()=>showArtwork(scenes,0,heroPreview);backdrop.src=scene.url;
 }
 $('filmGalleryStatus').textContent=`${data.stills} 张剧照 · ${data.screenshots} 张本地截图${data.pending?' · '+data.pending+' 张待下载':''}${data.failed?' · '+data.failed+' 张失败，可重试':''}`;renderFilmArtwork();if(data.pending&&artworkPollRounds++<30)artworkPollTimer=setTimeout(()=>loadFilmArtwork(id,generation),4000);
 }catch(e){if(generation!==detailGeneration)return;filmArtwork=Array.from({length:6},(_,i)=>({url:'/thumb/'+id+(i?'-'+i:'')+'.jpg',kind:'screenshot',label:'本地截图 '+(i+1)}));$('filmGalleryStatus').textContent='剧照接口暂不可用，显示本地截图';renderFilmArtwork()}
}
function renderFilmArtwork(){
 $('filmGalleryFilters').innerHTML=[['all','全部'],['still','剧照'],['screenshot','本地截图']].map(([kind,label])=>`<button class="${artworkFilter===kind?'active':''}" onclick="artworkFilter='${kind}';renderFilmArtwork()">${label}</button>`).join('');
 $('shots').innerHTML=filmArtwork.filter(item=>artworkFilter==='all'||item.kind===artworkFilter).map(item=>`<figure><button onclick="openArtwork(${filmArtwork.indexOf(item)})" aria-label="放大${esc(item.label)}"><img src="${esc(item.url)}" loading="lazy" alt="${esc(item.label)}" onerror="this.closest('figure').hidden=true"></button><figcaption>${esc(item.label)}</figcaption></figure>`).join('')||'<div class="galleryEmpty">暂无这类图片。刮削有图片的来源或安装 FFmpeg 后扫描，可补充剧照与本地截图。</div>';
}
const previousInternalPlay=internalPlay;
function fitPlayerToDetail(){
 if(!detail.open||playbackSection.hidden)return;
 const body=getComputedStyle(detailBody),hint=getComputedStyle(playbackHint),number=value=>parseFloat(value)||0;
 const available=detailBody.clientHeight-number(body.paddingTop)-number(body.paddingBottom)-playbackHint.offsetHeight-number(hint.marginTop)-number(hint.marginBottom)-24;
 const maximum=Math.max(72,Math.floor(available))+'px';if($('player').style.maxHeight!==maximum)$('player').style.maxHeight=maximum;
}
internalPlay=function(){
 playbackSection.hidden=false;
 window.filmStage?.show([selected.title,$('versionSelect')?.selectedOptions[0]?.textContent,selected.part_index?'第 '+selected.part_index+' 段':''].filter(Boolean).join(' · '));
 fitPlayerToDetail();previousInternalPlay();
 if(document.documentElement.dataset.material!=='glass')playbackSection.scrollIntoView({block:'start'});
};
if(typeof ResizeObserver==='function')new ResizeObserver(fitPlayerToDetail).observe(detailBody);else window.addEventListener('resize',fitPlayerToDetail);
async function retryFilmArtwork(){try{await api('/api/artwork-retry',{id:selected.id});toast('已加入剧照下载队列；不重新刮削文字资料');artworkPollRounds=0;loadFilmArtwork(selected.id,detailGeneration)}catch(e){toast(e.message)}}

function editFilmCategories(){
 editor.open=true;
 $('edit_category_tags').focus();
}

function rememberCinemaCard(id,card){
 if(!card||history.state?.cinemaDetail||window.managerNavigationState?.route)return;
 const view=captureView();view.cardFocus=card.dataset.cardKey;
 persistViewState(view);
 history.pushState({...history.state,cinemaDetail:{id,view,scroll:0},velvetOpenFilm:id},'',location.href);
}

async function openRelatedFilms(kind,name){
 const libraryOrigin=history.state?.cinemaDetail?.view;
 const id=selected.id,source={id,scroll:detailBody.scrollTop,more:editor.open,
  cast:!!credits.querySelector('details[open]'),kind,name};
 if(!name||!await closeDetail())return false;
 if(window.managerNavigationState?.route==='discovery')await exitManager();
 // Closing a modal can move the page to the formerly focused control.
 const origin=libraryOrigin?{...libraryOrigin}:captureView();
 const card=document.querySelector('#grid [data-video-id="'+Number(id)+'"]');
 if(card)origin.cardFocus=card.dataset.cardKey;
 persistViewState(origin);
 source.view=origin;
 if(history.state?.cinemaDetail)history.replaceState({...history.state,cinemaDetail:source,velvetOpenFilm:id},'',location.href);
 else history.pushState({...history.state,cinemaDetail:source,velvetOpenFilm:id},'',location.href);
 history.pushState({velvetOrigin:{id,depth:1}},'',location.href);
 setMode('all');
 resetFilters();
 if(kind==='tag')activeTags.add(name);
 else if(kind==='actor'){
  currentActor=name;
  actorReturn=origin;
  $('actor').disabled=true;
  $('pageTitle').textContent='参演影片';
  renderActorProfile();
  loadActors();
 }else activeCatalogFacet={kind,name};
 page=1;
 persistViewState(captureView());
 render(true);
 window.scrollTo(0,0);
 return true;
}
async function returnToSourceFilm(){
 const origin=history.state?.velvetOrigin;
 if(!origin)return;
 history.go(-(origin.depth||1));
}
async function restoreCinemaDetail(source){
 applyView(source.view);
 if(!await openVideo(source.id,true))return;
 editor.open=!!source.more;
 const cast=credits.querySelector('details');
 if(cast)cast.open=source.cast;
 const link=[...detail.querySelectorAll('[data-kind][data-name]')].find(el=>el.dataset.kind===source.kind&&el.dataset.name===source.name);
 requestAnimationFrame(()=>{if(detail.open&&selected.id===source.id){
  detailBody.scrollTop=source.scroll;link?.focus({preventScroll:true});
 }});
}
let filmTitleSize;
function renderSelectedFilmSummary(){
 const v=selected,source=v.source_summary||{};
 const categories=v.catalog_tags||[...new Set(String(v.category_tags||'').split(/[,，]/).map(tag=>tag.trim()).filter(Boolean))];
 const score=source.score
  ?`<span class="filmScore">★ ${esc(source.score)}${source.score_max?` / ${esc(source.score_max)}`:''} <small>${esc(source.score_source?.toLowerCase()==='javdb'?'JavDB 评分':source.score_source?source.score_source+' 评分':'来源评分')}</small></span>`
  :v.rating?`<span>★ ${esc(v.rating)} <small>个人评分</small></span>`:'';
 const badges=[['国产',v.domestic,v.domestic_reason],['素人',v.amateur,v.amateur_reason]].filter(([,shown])=>shown);
 const facts=[v.code,String(v.date||'').match(/\b\d{4}\b/)?.[0],v.duration>0?duration(v.duration):source.runtime?`${source.runtime} 分钟`:'',v.height?v.resolution_label:'',v.vr?'VR':'',v.part_index?'第 '+v.part_index+' 段':''].filter(Boolean);
 const named=value=>typeof value==='string'&&value.trim()&&!/^(?:未知(?:演员|厂商|系列)?|待补(?:充|全|演员)?|不详|暂无|未填写|未指定|unknown|n\/a|[-—]+)$/i.test(value.trim());
 const actors=[...new Set((v.catalog_actors||actorNames(v.actors)).filter(named))];
 const links=(kind,values)=>(Array.isArray(values)?values:[values]).filter(named).map(value=>`<button type="button" data-kind="${kind}" data-name="${esc(value)}" onclick="openRelatedFilms(this.dataset.kind,this.dataset.name)">${esc(value)}</button>${kind==='series'?DiscoveryView.followButton(kind,value):''}`).join(' ');
 const credit=(label,content)=>content?`<div><dt>${label}</dt><dd>${content}</dd></div>`:'';
 const actorsHTML=links('actor',actors.slice(0,3))+(actors.length>3?` <details class="additionalCast"><summary>全部演员（${actors.length}）</summary>${links('actor',actors.slice(3))}</details>`:'');
 credits.innerHTML='<dl class="filmCredits">'+credit('演员',actorsHTML)+credit('厂商',links('studio',[v.studio]))+credit('系列',links('series',[source.series]))+'</dl>';
 credits.hidden=!credits.querySelector('dt');
 const synopsis=v.plot?String(v.plot):'';
 $('filmSummary').innerHTML=`${named(source.series)?'<small class="glassSeriesLine">'+esc(source.series)+'</small>':''}<h2 id="filmTitleText" class="${Array.from(v.title||'').length>32?'longFilmTitle':''}">${esc(v.title)}</h2><button type="button" class="filmTitleToggle" aria-controls="filmTitleText" aria-expanded="false" hidden>展开片名</button>${facts.length?`<div class="filmFacts">${facts.map(value=>`<span${value===v.code?' class="filmCode"':''}>${esc(value)}</span>`).join('')}</div>`:''}${synopsis?`<p class="glassSynopsis">${esc(synopsis)}</p>`:''}`;
 const titleNode=$('filmTitleText'),toggle=titleNode.nextElementSibling;
 filmTitleSize?.disconnect();
 function updateTitleToggle(){
  if(!titleNode.isConnected)return;
  toggle.hidden=document.documentElement.dataset.material!=='glass'||(!titleNode.classList.contains('showFullTitle')&&titleNode.scrollHeight<=titleNode.clientHeight+1);
 }
 toggle.onclick=()=>{
  const expanded=titleNode.classList.toggle('showFullTitle');
  toggle.setAttribute('aria-expanded',String(expanded));toggle.textContent=expanded?'收起片名':'展开片名';
 };
 filmTitleSize=new ResizeObserver(updateTitleToggle);filmTitleSize.observe(titleNode);
 secondary.innerHTML=`<div class="filmFacts">${score}${badges.map(([label,,reason])=>`<span title="${esc(reason)}">${label}</span>`).join('')}${v.censorship_label&&v.censorship_label!=='未知'?esc(v.censorship_label):''}</div>
  <div class="filmCategories" aria-label="类别标签">${categories.map(tag=>`<button type="button" data-tag="${esc(tag)}" onclick="openDetailTag(this.dataset.tag)">${esc(tag)}</button>`).join('')}<button type="button" onclick="editFilmCategories()">编辑类别标签</button></div>
  <dl class="filmCredits">${credit('发行商',links('publisher',[source.publisher]))}${credit('导演',links('director',source.directors||[]))}</dl>
  <details class="filmRecognition"><summary>自动识别依据${v.recognition&&Object.values(v.recognition).some(mark=>mark.conflict)?' · 有冲突待确认':''}</summary>${Object.entries(v.recognition||{}).map(([key,mark])=>`<p><strong>${esc(({censorship:'有码／无码',domestic:'国产',amateur:'素人'})[key])}</strong> · ${esc(mark.reason)}${mark.evidence?.length?`<small>${mark.evidence.map(item=>esc(item.source)+' '+esc(item.labels.join('、'))).join(' · ')}</small>`:''}</p>`).join('')}<button type="button" onclick="editor.open=true;$('editCensor').focus()">修正识别结果</button></details>`;
 overview.hidden=!v.plot;overview.replaceChildren();if(v.plot){const heading=document.createElement('h3');heading.textContent='简介';const plot=document.createElement('p');plot.textContent=v.plot;overview.append(heading,plot)}
}



const physicalFileButton=document.createElement('button');physicalFileButton.id='filmPhysicalFiles';physicalFileButton.textContent='物理文件与副本';physicalFileButton.onclick=()=>DiskFileView.fromVideo(selected.id);hostFolder.after(physicalFileButton);
