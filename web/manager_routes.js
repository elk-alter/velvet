/* The management router owns navigation. management.js functions only render pages. */
let managerRouteEpoch=0,managerController=null,managerDirty=false,managerRendering=false,duplicatesTimer;
const managerNavigationState={route:null,params:{},browseReturn:null};window.managerNavigationState=managerNavigationState;
const managerRenderers={libraries:showMediaLibraries,tasks:showTaskCenter,sources:showScrapingOptions,priorities:showNativeOptions,sites:showSiteSettings,network:showNetwork,connection:showScrapeConnection,files:showLibraryFiles,edit:editMediaLibrary};
const managerRouteInfo={
 overview:{group:'overview',title:'管理'},
 'auto-archive':{group:'storage',title:'归档与整理'},
 discovery:{group:'discovery',title:'关注与新作'},
 libraries:{group:'libraries',title:'媒体库'},'library-files':{group:'libraries',title:'媒体库文件',parent:'libraries'},'library-edit':{group:'libraries',title:'配置媒体库',parent:'libraries'},'library-new':{group:'libraries',title:'添加媒体库',parent:'libraries'},duplicates:{group:'libraries',title:'重复检查'},review:{group:'libraries',title:'待处理与文件质量'},storage:{group:'storage',title:'硬盘管理'},'storage-reconnect':{group:'storage',title:'重连盘点位置'},'storage-files':{group:'storage',title:'硬盘文件'},'storage-file':{group:'storage',title:'物理文件详情'},'storage-video':{group:'storage',title:'视频的物理位置'},'organization-plan':{group:'storage',title:'制定整理计划'},'organization-review':{group:'storage',title:'审阅整理预览'},'organization-draft':{group:'storage',title:'确认执行计划'},'organization-tasks':{group:'storage',title:'整理任务'},'organization-task':{group:'storage',title:'整理任务'},'organization-cleanup':{group:'storage',title:'复制暂存清理'},'organization-skip':{group:'storage',title:'跳过文件组'},
 tasks:{group:'scrape',title:'刮削任务'},ledger:{group:'settings',title:'全部后台任务'},sources:{group:'scrape',title:'来源目录'},priorities:{group:'scrape',title:'来源顺序与字段择优',parent:'sources'},sites:{group:'scrape',title:'站点凭据'},connection:{group:'scrape',title:'执行与网络'},network:{group:'scrape',title:'网络检测'},
 people:{group:'settings',title:'演员身份'},general:{group:'settings',title:'常规设置'},rules:{group:'settings',title:'分类规则'},backups:{group:'settings',title:'备份与恢复'},lan:{group:'settings',title:'局域网访问'}
};
const managerGroupNames={overview:'管理',discovery:'发现',storage:'硬盘管理',libraries:'媒体库',scrape:'刮削中心',settings:'设置'};
const managerParents={'auto-archive':'storage','library-files':'libraries','library-edit':'libraries','library-new':'libraries',
 'storage-reconnect':'storage','storage-files':'storage','storage-file':'storage-files',
 'storage-video':'storage-files','organization-plan':'storage-files','organization-review':'organization-plan',
 'organization-draft':'organization-review','organization-tasks':'storage','organization-task':'organization-tasks',
 'organization-cleanup':'organization-task','organization-skip':'organization-task',priorities:'sources'};
const managerTabs={overview:[['overview','管理']],discovery:[['discovery','新作发现']],storage:[['storage','设备与目录'],['auto-archive','整理文件'],['organization-tasks','整理任务']],libraries:[['libraries','媒体库'],['duplicates','重复检查'],['review','待处理与质量']],scrape:[['tasks','刮削任务'],['sources','来源与择优'],['sites','站点凭据'],['connection','执行与网络'],['network','网络检测']],settings:[['general','常规'],['rules','分类规则'],['people','演员身份'],['backups','备份恢复'],['ledger','全部后台任务'],['lan','局域网访问']]};
const managerQueryKeys={origin_video:'m_from_video',path:'m_lib',source:'m_source',status:'m_status',reason:'m_reason',search:'m_q',offset:'m_offset',online:'m_online',quality:'m_quality',duplicate:'m_duplicate',sort:'m_sort',directory:'m_directory',snapshot:'m_snapshot',selection_device:'m_sel_device',file:'m_file',video:'m_video',resource_offset:'m_resource',location:'m_location'};
function managementLocation(){const url=new URL(location.href),raw=url.searchParams.get('manage');if(!raw)return null;const route=Object.hasOwn(managerRouteInfo,raw)?raw:'tasks';return {route,params:Object.fromEntries(Object.entries(managerQueryKeys).map(([key,param])=>[key,url.searchParams.get(param)||'']))}}
function writeManagementLocation(route,params,replace=false){const url=new URL(location.href);url.searchParams.delete('manage');for(const key of Object.values(managerQueryKeys))url.searchParams.delete(key);if(route){url.searchParams.set('manage',route);for(const [key,param]of Object.entries(managerQueryKeys))if(params[key]!==undefined&&params[key]!==''&&params[key]!==null)url.searchParams.set(param,String(params[key]));}history[replace?'replaceState':'pushState']({...(replace?history.state:{}),velvetManager:route,browseReturn:managerNavigationState.browseReturn,diskFileReturn:managerNavigationState.diskFileReturn||null,managerUp:managerNavigationState.up||null,workflowSteps:managerNavigationState.workflowSteps||[]},'',url)}
function sameManagerPage(route,params){return managerNavigationState.route===route&&Object.keys(managerQueryKeys).every(key=>String(managerNavigationState.params[key]||'')===String(params[key]||''))}
let managerLeavePromise=null;
function allowManagementLeave(dirty=managerDirty){if(!dirty)return Promise.resolve(true);if(managerLeavePromise)return managerLeavePromise;const dialog=document.createElement('dialog');dialog.className='leaveDialog';dialog.setAttribute('aria-labelledby','leaveManagerTitle');dialog.innerHTML='<form method="dialog">'+workflowHeader('leaveManagerTitle','保留未保存的修改？')+'<div class="dialogBody"><p>离开此页会放弃尚未保存的修改。</p></div><div class="dialogFooter"><button value="cancel" autofocus>继续编辑</button><button value="discard">放弃修改并离开</button></div></form>';managerLeavePromise=new Promise(resolve=>{dialog.addEventListener('close',()=>{const allowed=dialog.returnValue==='discard';dialog.remove();managerLeavePromise=null;resolve(allowed)},{once:true})});document.body.append(dialog);dialog.showModal();return managerLeavePromise}

async function managerGoUp(){
 const route=managerNavigationState.route;
 const origin=managerNavigationState.up;
 const params=managerNavigationState.params;
 if(route==='storage-video'&&String(params.origin_video||'')===String(params.source)&&Number(params.source)>0){
  const id=Number(params.source);if(await exitManager())await openVideo(id,true);return;
 }
 if(route==='storage-file'&&!origin)return DiskFileView.back();
 const target=origin?.route||managerParents[route];
 if(!target)return exitManager();
 if(!origin&&['organization-draft','organization-review','organization-cleanup','organization-skip'].includes(route))return goManage('organization-tasks');
 return goManage(target,origin?.params||{},{replace:true,up:origin?.up||null,restorePosition:origin?.position});
}

function clearManagerTimers(){DiscoveryView.stop();clearTimeout(diskTaskTimer);clearTimeout(diskInventoryTimer);clearTimeout(reviewTimer);clearTimeout(managerTaskTimer);clearTimeout(managerNetworkTimer);clearTimeout(duplicatesTimer);managerController?.abort();}
async function managerFetch(url){const ticket=managerRouteEpoch;const response=await fetch(url,{signal:managerController?.signal});const read=response.json.bind(response);response.json=async()=>{const data=await read();if(ticket!==managerRouteEpoch)throw new DOMException('页面已切换','AbortError');return data};return response}
async function managerGet(url){const response=await managerFetch(url);if(!response.ok)throw Error('读取失败，请检查服务后重试');return response.json()}
function renderManagerShell(title,body,footer=''){
 const route=managerNavigationState.route,info=managerRouteInfo[route];if(!info)return;
 if(toolDialog.open)toolDialog.close();if(settingsDialog.open)settingsDialog.close();if(duplicatesDialog.open)duplicatesDialog.close();
 document.querySelector('main').hidden=true;document.body.classList.add('manager-open');const view=$('managerView');view.hidden=false;
 const activeTab=route==='storage-reconnect'?'storage':route==='priorities'?'sources':route.startsWith('library-')?'libraries':['storage-file','storage-video'].includes(route)?'storage':route.startsWith('organization-')?(['organization-tasks','organization-task','organization-cleanup','organization-skip'].includes(route)?'organization-tasks':'auto-archive'):route==='storage-files'?'storage':route;
 const parent=info.parent;
 const origin=managerNavigationState.up?.route||managerParents[route];
 const backLabel=route==='storage-video'&&managerNavigationState.params.origin_video?'返回影片详情':origin?'返回'+managerRouteInfo[origin].title:'返回片库';
 const tabOptions=managerTabs[info.group];
 const tabButton=([page,label])=>`<button class="${activeTab===page?'active':''}" ${activeTab===page?'aria-current="page"':''} onclick="goManage('${page}')">${esc(label)}</button>`;
 const tabs=info.group==='scrape'?tabButton(tabOptions[0])+`<details class="managerConfig"><summary>刮削配置</summary><div>${tabOptions.slice(1).map(tabButton).join('')}</div></details>`:tabOptions.map(tabButton).join('');
 const narrowNav=tabOptions.length>1?`<label class="managerSectionPicker">分区<select aria-label="切换${managerGroupNames[info.group]}分区" onchange="goManage(this.value)">${tabOptions.map(([page,label])=>`<option value="${page}" ${page===activeTab?'selected':''}>${esc(label)}</option>`).join('')}</select></label>`:'';
 view.innerHTML=`<header class="managerHeader"><div><button class="managerBack" onclick="managerGoUp()">← ${esc(backLabel)}</button><div class="managerBreadcrumb"><span>管理</span><span>/</span><button onclick="goManage('${managerTabs[info.group][0][0]}')">${managerGroupNames[info.group]}</button>${parent&&parent!==managerTabs[info.group][0][0]?`<span>/</span><button onclick="goManage('${parent}')">${esc(managerRouteInfo[parent].title)}</button>`:''}</div><h2 tabindex="-1">${esc(title)}</h2></div><div class="row managerHeaderActions"></div></header><nav class="managerNav" aria-label="${managerGroupNames[info.group]}分区">${tabs}</nav>${narrowNav}<div class="managerBody" data-route="${route}">${body}</div>${footer?'<footer class="managerFooter">'+footer+'</footer>':''}`;
 const steps=managerNavigationState.workflowSteps||[];
 if(steps.length){const change=document.createElement('button');change.textContent='调整上一步';change.onclick=()=>{
  const last=steps[steps.length-1];goManage(last.route,last.params,{replace:true,up:managerNavigationState.up,workflowSteps:steps.slice(0,-1)})
 };view.querySelector('.managerHeaderActions').append(change)}
 if(typeof privacyButton==='function')view.querySelector('.managerHeader > .row').prepend(privacyButton());
 for(const button of document.querySelectorAll('aside button')){button.toggleAttribute('data-manager-active',button.dataset.manage===info.group);if(button.dataset.manage===info.group)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current')}
}
async function goManage(route,params={},options={}){
 if(!Object.hasOwn(managerRouteInfo,route))route='tasks';params={...params};if(params.status==='all')delete params.status;if(!Number(params.offset))delete params.offset;
 const same=sameManagerPage(route,params);
 const restorePosition=options.restorePosition||(options.history?history.state?.managerPosition:null);
 if(!options.history&&managerNavigationState.route)saveManagerPosition();
 if(options.history)managerNavigationState.diskFileReturn=history.state?.diskFileReturn||null;
 const retainingDiskEdits=route==='organization-review'&&managerNavigationState.route===route&&params.source===managerNavigationState.params.source;
 if(!options.history&&managerDirty&&!retainingDiskEdits&&!await allowManagementLeave())return false;
 const previous=managerNavigationState.route;
 const forwardStep=(previous==='organization-plan'&&route==='organization-review')||
  (previous==='organization-review'&&route==='organization-draft');
 const steps=managerNavigationState.workflowSteps||[];
 if(options.history)managerNavigationState.workflowSteps=history.state?.workflowSteps||[];
 else if(options.workflowSteps)managerNavigationState.workflowSteps=options.workflowSteps;
 else if(forwardStep)managerNavigationState.workflowSteps=[...steps,{route:previous,params:{...managerNavigationState.params}}];
 else if(!same)managerNavigationState.workflowSteps=[];
 if(options.history)managerNavigationState.up=history.state?.managerUp||null;
 else if(Object.hasOwn(options,'up'))managerNavigationState.up=options.up;
 else if(previous!==route&&!forwardStep){
  const fromParent=previous&&managerParents[route]&&(managerParents[route]===previous||
   (route==='storage-file'&&previous==='storage-video')||(route==='organization-plan'&&previous==='storage')||
   (route==='organization-task'&&['storage','auto-archive','organization-tasks'].includes(previous))||
   (['storage-video','organization-draft'].includes(route)&&previous==='organization-task'));
  managerNavigationState.up=(fromParent||previous==='overview')?{route:previous,params:{...managerNavigationState.params},
   up:managerNavigationState.up||null,position:history.state?.managerPosition||null}:null;
 }

 if(!managerNavigationState.route){const state=captureView();managerNavigationState.browseReturn=(options.history?(history.state?.browseReturn||managerNavigationState.browseReturn):null)||{state,scroll:window.scrollY||0};saveViewState();history.replaceState({...history.state,browseReturn:managerNavigationState.browseReturn},'',location.href)}
 window.serverBrowse?.cancel();clearManagerTimers();const ticket=++managerRouteEpoch;managerController=new AbortController();managerDirty=false;managerNavigationState.route=route;managerNavigationState.params={...params};
 if(!options.history)writeManagementLocation(route,params,same||forwardStep||options.replace);
 renderManagerShell(managerRouteInfo[route].title,'<div class="managerLoading" role="status">正在加载…</div>');window.scrollTo({top:0});managerRendering=true;
 try{
  if(route==='overview'){
   const links=[['libraries','媒体库','添加目录、扫描和管理片库范围'],['tasks','刮削中心','补全资料、重试任务和配置来源'],['storage','硬盘与归档','盘点设备、预览归档和恢复文件'],['review','文件质量','检查缺失、质量标记与待处理文件'],['duplicates','重复检查','比较重复文件和保留版本'],['ledger','全部后台任务','查看处理状态和任务进度'],['general','设置','外观、资料治理、应用备份和访问权限']];
   renderManagerShell('管理','<div class="managementDestinations">'+links.map(([id,label,description])=>`<button onclick="goManage('${id}')"><strong>${label}</strong><small>${description}</small></button>`).join('')+'</div>');
  }
  else if(route==='discovery')await DiscoveryView.render(params);
  else if(['library-files','library-edit','library-new'].includes(route)){
   managedLibraries=(await managerGet('/api/libraries')).items;let index=managedLibraries.findIndex(item=>item.path===params.path);
   if(route!=='library-new'&&index<0){renderManagerShell('媒体库不可用','<p class="muted">这个媒体库已移除或路径已变更，请返回媒体库列表选择。</p>');return true}
   if(route==='library-files'){const desired={...params};await managerRenderers.files(index);if(ticket!==managerRouteEpoch)return false;$('mlFileStatus').value=['all','matched','pending','missing','error'].includes(desired.status)?desired.status:'all';$('mlFileSearch').value=desired.search||'';await loadLibraryFiles(Math.max(0,Number(desired.offset)||0));}
   else managerRenderers.edit(route==='library-new'?-1:index);
  }else if(route==='duplicates'){await renderDuplicatesManager()}
  else if(managerRouteInfo[route].group==='storage'){await renderDiskWorkspace(route,params)}
  else if(route==='ledger'){await renderTaskLedger()}
  else if(route==='review'){await renderReviewManager()}
  else if(route==='general'){await renderGeneralSettings()}
  else if(route==='lan'){await renderLanSettings()}
  else if(route==='rules'){await CatalogTools.tags()}
  else if(route==='people'){await CatalogTools.people()}
  else if(route==='backups'){await renderBackupSettings()}
  else{
   if(route==='tasks'){
    const status=['all','queued','running','done','failed','images'].includes(params.status)?params.status:'all';
    const reason=status==='failed'&&Object.hasOwn(scrapeFailureNames,params.reason)?params.reason:'';
    if(managerTaskFilter!==status||managerRetryFilter!==reason)managerRetrySelection.clear();
    managerTaskFilter=status;managerRetryFilter=reason;
    managerTaskOffset=Math.max(0,Number(params.offset)||0);
   }
   await managerRenderers[route](options.force||false);
   if(ticket!==managerRouteEpoch)return false;
   if(route==='sites'&&params.source){if(nativeSiteSettings.some(site=>site.id===params.source)){$('nativeSite').value=params.source;renderSiteSettings()}else renderManagerShell('来源不存在','<p>此来源未安装或已移除，请从站点凭据列表重新选择。</p>')}
   if(route==='sites'&&$('nativeSite')){$('nativeSite').onchange=async()=>{const previous=managerNavigationState.params.source;const selected=$('nativeSite').value;if(await goManage('sites',{source:selected})===false&&$('nativeSite'))$('nativeSite').value=previous};managerNavigationState.params.source=$('nativeSite').value;writeManagementLocation(route,managerNavigationState.params,true)}
   if(route==='connection')improveConnectionSections();
  }
  if(ticket===managerRouteEpoch){$('managerView').querySelector('h2')?.focus({preventScroll:true});if(restorePosition)requestAnimationFrame(()=>{window.scrollTo(0,Number(restorePosition.scroll)||0);if(restorePosition.focus)document.getElementById(restorePosition.focus)?.focus({preventScroll:true})})}
  return true;
 }catch(error){if(error.name==='AbortError')return false;if(ticket===managerRouteEpoch)renderManagerShell(managerRouteInfo[route].title,`<div class="managerError"><h3>页面暂时无法加载</h3><p>${esc(error.message)}</p><button onclick="retryManagerPage()">重新加载</button></div>`);return false}
 finally{if(ticket===managerRouteEpoch)managerRendering=false}
}
function saveManagerPosition(){if(!managerNavigationState.route)return;history.replaceState({...history.state,managerPosition:{scroll:window.scrollY||0,focus:document.activeElement?.id||''}},'',location.href)}
let managerPositionFrame;
window.addEventListener('scroll',()=>{if(managerPositionFrame||!managerNavigationState.route||managerRendering)return;managerPositionFrame=requestAnimationFrame(()=>{managerPositionFrame=null;saveManagerPosition()})},{passive:true});
function retryManagerPage(){goManage(managerNavigationState.route,managerNavigationState.params,{replace:true})}
function hideManagement(){clearManagerTimers();++managerRouteEpoch;managerNavigationState.route=null;managerNavigationState.up=null;managerNavigationState.params={};managerDirty=false;$('managerView').hidden=true;document.querySelector('main').hidden=false;document.body.classList.remove('manager-open');for(const button of document.querySelectorAll('aside [data-manage]')){button.removeAttribute('data-manager-active');button.removeAttribute('aria-current')}}
async function exitManager(options={}){
 if(!managerNavigationState.route)return true;
 if(!options.history&&managerDirty&&!await allowManagementLeave())return false;
 const snapshot=managerNavigationState.browseReturn;
 hideManagement();
 if(!options.history)writeManagementLocation(null,{},false);
 if(options.restore!==false&&snapshot)applyView({...snapshot.state,scroll:snapshot.scroll});
 if(window.serverBrowse?!window.serverBrowse.ready:!library._fullFetched)await refresh();
 return true;
}
function restoreManagerRoute(){const target=managementLocation();if(target){let state=captureView();try{state=JSON.parse(new URL(location.href).searchParams.get('view')||localStorage.getItem('velvet-view')||'null')||state}catch(error){}managerNavigationState.browseReturn=history.state?.browseReturn||{state,scroll:state.scroll||0};goManage(target.route,target.params,{history:true});}}
async function handleManagerHistory(){if(managerNavigationState.route&&managerDirty&&!await allowManagementLeave()){writeManagementLocation(managerNavigationState.route,managerNavigationState.params,false);return true}const target=managementLocation();if(target){goManage(target.route,target.params,{history:true});return true}if(managerNavigationState.route){exitManager({history:true});return true}return false}
document.querySelector('aside').addEventListener('click',event=>{const button=event.target.closest('button');if(!button||button.dataset.manage||!managerNavigationState.route)return;if(managerDirty){event.preventDefault();event.stopImmediatePropagation();allowManagementLeave().then(allowed=>{if(allowed){managerDirty=false;exitManager({restore:false});button.click()}})}else exitManager({restore:false})},true);
const managerDirtyIds=new Set(['hubProxy','nativeApiToken','nativeClearToken','siteBase','siteTimeout','siteRetries','siteCookie','clearSiteCookie','mlName','mlPath','mlAutomation','mlExclude','mlMinSize','mlSettle','diskRoot','diskAlias','diskTarget','diskLayout','diskPlanOperation','diskPlanDevice','systemInterval','advancedOnline','advancedProvider','advancedKey']);
for(const type of ['input','change'])document.addEventListener(type,event=>{if(managerNavigationState.route&&event.target.closest('.managerBody')&&(managerDirtyIds.has(event.target.id)||event.target.matches('[data-field-source],#nativeSources input')))managerDirty=true});
window.addEventListener('beforeunload',event=>{if(managerDirty||(detail.open&&detailHasChanges())){event.preventDefault();event.returnValue=''}});
const managerOriginalApi=api;api=async function(path,data){const ticket=managerRouteEpoch;const response=await managerOriginalApi(path,data);if(ticket===managerRouteEpoch&&['/api/settings','/api/amane-settings','/api/scrape-sites','/api/scraping-options','/api/libraries'].includes(path))managerDirty=false;return response};
const previousMoveNativeSource=moveNativeSource;moveNativeSource=function(...args){managerDirty=true;return previousMoveNativeSource(...args)};
const previousToggleNativeSource=toggleNativeSource;toggleNativeSource=function(...args){managerDirty=true;return previousToggleNativeSource(...args)};
showMediaLibraries=()=>goManage('libraries');showScrapeHub=()=>goManage('tasks');showTaskCenter=()=>goManage('tasks',{status:managerTaskFilter});
showScrapingOptions=(force=false)=>goManage('sources',{}, {force});showNativeOptions=()=>goManage('priorities');showSiteSettings=()=>goManage('sites',managerNavigationState.route==='sites'?managerNavigationState.params:{});
showNetwork=()=>goManage('network');showScrapeConnection=()=>goManage('connection');
showLibraryFiles=index=>goManage('library-files',{path:managedLibraries[index]?.path});editMediaLibrary=index=>goManage(index<0?'library-new':'library-edit',index<0?{}:{path:managedLibraries[index]?.path});
const managerLoadLibraryFiles=loadLibraryFiles;loadLibraryFiles=async function(offset){if(!managerRendering&&managerNavigationState.route==='library-files'){Object.assign(managerNavigationState.params,{status:$('mlFileStatus').value,search:$('mlFileSearch').value,offset});writeManagementLocation('library-files',managerNavigationState.params,true)}return managerLoadLibraryFiles(offset)};
function showAppSettings(){return goManage('general')}settings=showAppSettings;showBackups=()=>goManage('backups');showDuplicates=()=>goManage('duplicates');
async function browseUnidentified(){
 if(!await exitManager({restore:false}))return;
 setMode('all');
 resetFilters();
 $('scrapeState').value='unidentified';
 page=1;render();pushViewState();
}

const duplicatePage=document.createElement('div');while(duplicatesDialog.querySelector('.dialogBody').firstChild)duplicatePage.append(duplicatesDialog.querySelector('.dialogBody').firstChild);
async function renderDuplicatesManager(){renderManagerShell('重复检查','<div id="managerDuplicateBody"></div>');$('managerDuplicateBody').append(duplicatePage);await loadDuplicates();scheduleDuplicateRefresh()}
function scheduleDuplicateRefresh(){clearTimeout(duplicatesTimer);if(managerNavigationState.route==='duplicates')duplicatesTimer=setTimeout(async()=>{if(managerNavigationState.route!=='duplicates')return;await loadDuplicates();scheduleDuplicateRefresh()},5000)}
async function renderGeneralSettings(){const [data,health,tasks]=await Promise.all([managerGet('/api/context'),managerGet('/api/health'),managerGet('/api/tasks')]);library={...library,...data};token=data.token;const cfg=data.settings;renderManagerShell('常规设置',`<section class="settingsSection"><h3>外观</h3><button type="button" data-appearance-settings>选择界面风格与明暗模式</button></section><section class="settingsSection"><h3>扫描与运行</h3><p class="muted">媒体目录和单库自动化在“媒体库”中配置。这里仅控制全局扫描间隔。</p><label>扫描间隔（秒）<input id="systemInterval" type="number" min="30" value="${Number(cfg.interval)||300}"></label></section><section class="settingsSection"><h3>运行状态</h3><dl class="settingsFacts"><dt>版本</dt><dd>${esc(health.version)}</dd><dt>服务</dt><dd>${health.draining?'正在安全停止':'运行正常'}</dd><dt>后台任务</dt><dd>${esc(taskResourceText(tasks.resources))} <button onclick="goManage('ledger')">查看任务</button></dd><dt>诊断</dt><dd>启动或网络异常时可导出诊断，检查代理、来源凭据和媒体库目录状态。 <button onclick="exportDiagnostics()">导出诊断</button></dd><dt>运行方式</dt><dd>${data.server_mode?'NAS / 网页访问':'本机服务'}</dd><dt>FFmpeg</dt><dd>${data.ffmpeg?'可用':'未安装'}</dd><dt>ffprobe</dt><dd>${data.ffprobe?'可用':'未安装'}</dd><dt>媒体库</dt><dd>${data.folders.length} 个目录 · <button onclick="showMediaLibraries()">管理媒体库</button></dd></dl></section>`,`<button class="accent" onclick="saveGeneralSettings()">保存常规设置</button>`)}
async function saveGeneralSettings(){const ticket=managerRouteEpoch;try{await api('/api/settings',{interval:Number($('systemInterval').value)});toast('常规设置已保存');if(ticket===managerRouteEpoch)goManage('general',{}, {replace:true})}catch(error){toast(error.message)}}
async function renderBackupSettings(){
 const data=await managerGet('/api/backups'),checked=data.latest_verification;
 const bytes=value=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1}).format(Number(value||0)/1048576)+' MB';
 const time=checked?new Date(checked.verified_at*1000).toLocaleString():'';
 renderManagerShell('备份与恢复',`
  <section class="settingsSection">
   <h3>检查与恢复应用数据</h3><p>在线备份用于恢复片库索引、偏好和配置。还原前先检查覆盖范围及文件位置差异。需要撤回物理文件移动，请打开对应整理任务，预览反向移动。</p>
   <button onclick="goManage('organization-tasks')">查找整理任务</button></section><section class="settingsSection"><h3>备份状态</h3>
   <dl class="settingsFacts">
    <dt>磁盘可用</dt><dd>${esc(bytes(data.free_bytes))}</dd>
    <dt>在线备份</dt><dd>${esc(bytes(data.backup_bytes))}</dd>
    <dt>封面和截图缓存</dt><dd>${esc(bytes(data.cache_bytes))}</dd>
    <dt>自动备份</dt><dd>${data.auto_error?'最近一次尝试失败，请检查数据目录和可用空间':'每天运行时创建'}</dd>
    <dt>最近校验</dt><dd>${checked?`${esc(checked.name)} · ${esc(time)} · ${checked.valid?'通过':'失败'}`:'尚无可用校验记录'}</dd>
   </dl>
   <p class="muted">在线备份包含主片库、偏好和配置。含独立刮削库与可选图片缓存的完整备份由主机端离线维护工具创建。</p>
   <button class="accent" onclick="createBackup()">创建在线备份</button>
  </section>
  ${data.can_cleanup?`<section class="settingsSection">
   <h3>预览容量清理</h3>
   <p class="muted">只清理已预览的旧自动备份与可再生成的本地截图。手动备份、最近校验通过的备份、海报、剧照及原视频均保留。</p>
   <form id="backupCleanupForm">
    <div class="row"><label>保留最近几份自动备份 <input name="keep" type="number" min="1" max="365" placeholder="例如 7"></label>
    <label>本地截图容量上限（MiB） <input name="capacity" type="number" min="0" max="1000000" placeholder="例如 2048"></label></div>
    <button type="submit">预览清理范围</button>
   </form><p id="backupCleanupStatus" role="status"></p><div id="backupCleanupPlan"></div>
  </section>`:''}
  <section class="settingsSection"><h3>已有在线备份</h3>
   ${data.backups.map(backup=>`<div class="folder"><div><strong>${esc(backup.name)}</strong><small>${esc(bytes(backup.size))}</small></div><div class="row">
    <button data-name="${esc(backup.name)}" onclick="verifyBackup(this)">校验</button>
    <button data-name="${esc(backup.name)}" onclick="restoreBackup(this.dataset.name)">校验并恢复</button></div></div>`).join('')||'<p class="muted">尚无备份</p>'}
  </section>`);
 if(data.can_cleanup)wireBackupCleanup(bytes);
}

function wireBackupCleanup(formatBytes){
 const form=$('backupCleanupForm'),status=$('backupCleanupStatus'),container=$('backupCleanupPlan');
 const route=managerRouteEpoch;
 const number=field=>field.value===''?null:Number(field.value);
 form.oninput=()=>{container.replaceChildren();status.textContent=''};
 form.onsubmit=async event=>{
  event.preventDefault();
  const button=event.submitter;
  const selection={keep:number(form.elements.keep),limit_mb:number(form.elements.capacity)};
  container.replaceChildren();
  if(selection.keep===null&&selection.limit_mb===null){status.textContent='填写至少一项以预览';return}
  button.disabled=true;
  status.textContent='正在核对备份及截图…';
  try{
   const plan=await api('/api/backup-cleanup-preview',selection);
   if(route!==managerRouteEpoch||selection.keep!==number(form.elements.keep)||selection.limit_mb!==number(form.elements.capacity))return;
   status.textContent=plan.count?`本次可清理 ${plan.snapshots} 份自动备份和 ${plan.count-plan.snapshots} 张截图，预计释放 ${formatBytes(plan.bytes)}。`:'没有符合条件的文件';
   if(!plan.count)return;
   const files=document.createElement('ul');
   for(const name of plan.examples){const item=document.createElement('li');item.textContent=name;files.append(item)}
   const apply=document.createElement('button');
   apply.type='button';apply.textContent='确认清理本批文件';
   apply.onclick=async()=>{
    apply.disabled=true;
    try{
     const result=await api('/api/backup-cleanup',{...selection,digest:plan.digest});
     toast(`清理 ${result.removed} 个文件，释放 ${formatBytes(result.bytes)}${result.skipped?`，${result.skipped} 个文件已跳过`:''}`);
     if(route===managerRouteEpoch)await goManage('backups',{}, {replace:true});
    }catch(error){if(route===managerRouteEpoch){status.textContent=error.message;container.replaceChildren()}}
   };
   container.append(files,apply);
  }catch(error){if(route===managerRouteEpoch)status.textContent=error.message}
  finally{button.disabled=false}
 };
}
async function verifyBackup(button){
 const ticket=managerRouteEpoch;
 button.disabled=true;
 try{await api('/api/backup-validate',{name:button.dataset.name});toast('备份校验通过')}
 catch(error){toast(error.message)}
 finally{if(ticket===managerRouteEpoch)await goManage('backups',{}, {replace:true});}
}
createBackup=async function(){const ticket=managerRouteEpoch;try{const result=await api('/api/backup',{});toast('备份已创建：'+result.name);if(ticket===managerRouteEpoch)goManage('backups',{}, {replace:true})}catch(error){toast(error.message)}};
const managerExecuteRestore=executeRestore;executeRestore=async function(name,reconciliation){if(await managerExecuteRestore(name,reconciliation)&&managerNavigationState.route==='backups')goManage('backups',{}, {replace:true})};

async function renderLanSettings(){
 if(library.lan_owner||library.server_mode){
  renderManagerShell('局域网访问','<section class="settingsSection"><p>请在 Windows 主机上打开本机 Velvet 设置，配置局域网地址和登录账号。</p></section>');
  return;
 }
 const state=await managerGet('/api/lan/setup');
 const options=(state.interfaces||[]).map(item=>
  `<option value="${esc(item.address)}" ${item.category==='Private'?'':'disabled'}>${esc(item.name)} · ${esc(item.address)}${item.category==='Private'?'':'（需设为专用网络）'}</option>`).join('');
 const canEnable=state.dependencies&&state.interfaces.some(item=>item.category==='Private');
 if(state.running){
  renderManagerShell('局域网访问',`
   <section class="settingsSection">
    <div class="row"><h3>局域网已启用</h3><button type="button" id="lanStop">关闭访问</button></div>
    <div class="row"><a id="lanAddress" href="${esc(state.address)}" target="_blank" rel="noopener">${esc(state.address)}</a><button type="button" id="lanCopy">复制地址</button></div>
    <p>让设备连接同一个专用网络，再打开地址或扫码。在客户端首次按系统指引信任证书，然后登录。</p>
    <p>${state.viewer_enabled?'管理员可管理完整片库。观看账号仅可浏览和播放所选媒体库。更改共享范围时，请关闭后重新开启。':'当前使用管理员账号访问，可管理完整片库。'}</p>
    ${state.fingerprint?`<a href="/api/lan/certificate" download="velvet-lan.cer">下载本次 HTTPS 信任证书</a>
     <p class="path">证书 SHA-256 ${esc(state.fingerprint)}</p><img class="lanQr" src="/api/lan/qr" alt="局域网连接地址二维码" width="144" height="144">
     ${state.expires?`<p class="muted">证书有效期至 ${esc(new Date(state.expires*1000).toLocaleString())}</p>`:''}`:''}
    <p class="muted">连不上时，检查 Windows 防火墙是否允许专用网络的本地子网访问该端口，以及路由器是否隔离了访客设备。</p>
    <p id="lanStatus" role="status"></p>
   </section>`);
  $('lanStop').onclick=()=>submitLanAccess($('lanStop'),{action:'stop'});
  $('lanCopy').onclick=async()=>{
   try{await navigator.clipboard.writeText(state.address);$('lanStatus').textContent='地址已复制'}
   catch(error){$('lanStatus').textContent='无法访问剪贴板，可选中上方地址手动复制'}
  };
  return;
 }
 renderManagerShell('局域网访问',`
  <section class="settingsSection">
   <h3>为同一网络中的设备开启访问</h3>
   <p>管理员可在另一台设备登录并管理现有片库。</p>
   <p class="muted">开启后，Windows 主机会在服务重启时按原网络恢复。手动关闭会清除此配置，重新开启时会生成新证书。</p>
   ${state.reason||state.network_error?`<p role="status">${esc(state.reason||state.network_error)}</p>`:''}
   ${state.dependencies?'':'<p>请先安装 requirements-lan.txt 中的局域网组件，再重新打开本页。</p>'}
   ${state.interfaces.some(item=>item.category==='Private')?'':'<p>未找到可用的 Windows 专用网络。确认 Wi-Fi 受信后，可在 Windows 网络设置将其切换为专用。</p>'}
   <form id="lanSetup">
    <div class="row">
     <label>网卡和地址 <select name="address" required><option value="">选择专用网络</option>${options}</select></label>
     <label>端口 <input name="port" type="number" min="1" max="65535" value="${Number(state.default_port)||8765}" required></label>
    </div>
    <div class="row">
     <label>管理员账号 <input name="username" value="velvet" maxlength="64" autocomplete="username" required></label>
     <label>管理员密码 <input name="password" type="password" minlength="6" pattern="([0-9]{6}|.{12,128})" title="6 位数字或 12–128 个字符" placeholder="6 位数字或至少 12 个字符" maxlength="128" autocomplete="new-password" required></label>
    </div>
    ${(state.libraries||[]).length?`
    <label><input name="viewerEnabled" type="checkbox"> 添加只读观看账号</label>
    <fieldset id="lanViewer" hidden disabled>
     <legend>观看账号与共享库</legend>
     <div class="row">
      <label>观看账号 <input name="viewerName" value="viewer" maxlength="64" autocomplete="off" required></label>
      <label>观看密码 <input name="viewerPassword" type="password" minlength="12" maxlength="128" autocomplete="new-password" required></label>
     </div>
     <div class="row">${state.libraries.map(root=>`<label title="${esc(root.path)}"><input type="checkbox" name="viewerRoot" value="${esc(root.path)}"> ${esc(root.name)}</label>`).join('')}</div>
    </fieldset>`:''}
    <div class="row"><button type="submit" class="accent" ${canEnable?'':'disabled'}>启用 HTTPS 访问</button><button type="button" onclick="goManage('lan')">重新检查网络</button></div>
   </form>
   <p id="lanStatus" role="status"></p>
  </section>`);
 const setup=$('lanSetup');
 const viewerToggle=setup.elements.viewerEnabled;
 if(viewerToggle)viewerToggle.onchange=()=>{
  $('lanViewer').disabled=!viewerToggle.checked;
  $('lanViewer').hidden=!viewerToggle.checked;
 };
 setup.onsubmit=event=>{
  event.preventDefault();
  const fields=setup.elements;
  const payload={action:'start-managed',address:fields.address.value,port:Number(fields.port.value),
   username:fields.username.value,password:fields.password.value};
  if(viewerToggle?.checked){
   const roots=new FormData(setup).getAll('viewerRoot');
   if(!roots.length){$('lanStatus').textContent='请至少选择一个共享库';fields.viewerRoot.length?fields.viewerRoot[0].focus():fields.viewerRoot.focus();return}
   payload.viewer={username:fields.viewerName.value,password:fields.viewerPassword.value,roots};
  }
  submitLanAccess(event.submitter,payload);
 };
}

async function submitLanAccess(button,payload){
 const ticket=managerRouteEpoch;
 button.disabled=true;$('lanStatus').textContent='正在处理…';
 try{
  await api('/api/lan/control',payload);
  if(ticket===managerRouteEpoch)await goManage('lan',{}, {replace:true});
 }catch(error){
  if(ticket===managerRouteEpoch)$('lanStatus').textContent=error.message;
 }finally{button.disabled=false}
}
function improveConnectionSections(){const cfg=library.settings;const advanced=document.createElement('details');advanced.className='settingsSection';advanced.innerHTML=`<summary>高级：扫描时补充 JSON 资料接口</summary><p class="muted">仅用于目录扫描的补充资料查询；日常刮削请使用来源目录。</p><label><input type="checkbox" id="advancedOnline" ${cfg.online?'checked':''}>启用补充接口</label><label>HTTPS 地址（包含 {code}）<input id="advancedProvider" value="${esc(cfg.provider||'')}"></label><label>Bearer API Key<input type="password" autocomplete="new-password" id="advancedKey" placeholder="留空保留现有值"></label>`;$('managerView').querySelector('.managerBody').append(advanced);}
