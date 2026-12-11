let managedLibraries=[],managerSection="sources",managerTaskTimer,managerNetworkTimer;
function showScrapeHub(){showTaskCenter()}
let nativeSiteSettings=[];
async function showSiteSettings(){try{managerSection='sources';nativeSiteSettings=(await(await managerFetch('/api/scrape-sites')).json()).items;openManager('内置站点设置',`<p class="muted">独立配置站点地址、超时、重试和登录 Cookie。Cookie 只保存在服务端，留空保留；不会回传到页面。访问验证仍需你在来源站点完成。</p><label>来源<select id="nativeSite" onchange="renderSiteSettings()">${nativeSiteSettings.map(s=>`<option value="${esc(s.id)}">${esc(s.id)}</option>`).join('')}</select></label><div id="nativeSiteForm"></div>`,`<button class="accent" onclick="saveSiteSettings()">保存站点设置</button>`);const site=managerNavigationState.params.site;if(nativeSiteSettings.some(s=>s.id===site))$('nativeSite').value=site;renderSiteSettings()}catch(e){if(e.name==='AbortError')return;toast(e.message)}}
async function signInSource(disable=false){
 const route=managerRouteEpoch;
 await api('/api/scrape-sites/login',{source:'javdb',disable});
 if(route!==managerRouteEpoch)return;
 nativeSiteSettings.find(s=>s.id==='javdb').session_enabled=!disable;
 renderSiteSettings();
 toast(disable?'已停用专用会话':'请在专用 Edge 窗口登录，完成后返回 Velvet');
}
async function recommendedSources(){
 await api('/api/scrape/recommended',{});
 toast('已启用推荐来源，保留字段优先级');
 await showScrapingOptions();
}
async function startRefill(button){
 button.disabled=true;
 try{
  const result=await api('/api/scrape/refill',{});
  toast(result.started?`已开始补全，更新 ${result.updated} 个编号，${result.ambiguous} 项需核对`:'补全正在进行');
  if(managerNavigationState.route==='tasks')await showTaskCenter();
 }finally{button.disabled=false}
}
function renderSiteSettings(){const s=nativeSiteSettings.find(s=>s.id===$('nativeSite').value);$('nativeSiteForm').innerHTML=`${s.id==='javdb'?(s.browser_login?`<div class="row"><button type="button" class="accent" onclick="signInSource()">${s.session_enabled?'重新登录 JavDB':'登录 JavDB'}</button>${s.session_enabled?'<button type="button" onclick="signInSource(true)">停用专用会话</button>':''}</div><p class="muted">在专用 Edge 窗口登录一次，返回 Velvet 即可刮削。窗口可最小化；会话过期时再登录。</p>`:'<p class="muted">可在 Windows 主机的本地页面登录 JavDB。</p>'):''}${s.id==='theporndb'?`<label>API Token <small>${s.token_configured?'已配置':'尚未配置'}</small><input id="nativeApiToken" type="password" autocomplete="off"></label><label><input id="nativeClearToken" type="checkbox"> 清除 API Token</label>`:''}${s.id==='r18dev'?'<p>从本地 PostgreSQL 镜像读取。连接由服务环境变量 VELVET_R18_DSN 提供。</p>':''}<label>自定义 HTTPS 地址（留空使用默认）<input id="siteBase" value="${esc(s.base_url)}" placeholder="https://来源站点"></label><div class="fields"><label>请求超时（秒）<input id="siteTimeout" type="number" min="5" max="60" value="${s.timeout}"></label><label>失败重试次数<input id="siteRetries" type="number" min="0" max="2" value="${s.retries}"></label></div><label>Cookie <small>${s.cookie_configured?'已配置 · 不显示原值':'尚未配置'}</small><textarea id="siteCookie" autocomplete="off" placeholder="留空保留已保存的 Cookie"></textarea></label><label style="flex-direction:row;align-items:center"><input type="checkbox" id="clearSiteCookie" style="width:auto"> 清除已保存 Cookie</label><p class="muted">自动刮削复用七天内的来源缓存；手动“重新刮削”会强制重新获取。修改站点配置后，该站旧缓存失效。</p>`}
async function saveSiteSettings(){const saveTicket=managerRouteEpoch;try{await api('/api/scrape-sites',{source:$('nativeSite').value,api_token:$('nativeApiToken')?.value||'',clear_api_token:!!$('nativeClearToken')?.checked,base_url:$('siteBase').value.trim(),timeout:Number($('siteTimeout').value),retries:Number($('siteRetries').value),cookie:$('siteCookie').value.trim(),clear_cookie:$('clearSiteCookie').checked});toast('站点设置已保存');if(saveTicket!==managerRouteEpoch)return;await showSiteSettings()}catch(e){if(e.name==='AbortError')return;toast(e.message)}}
async function showScrapeConnection(){
 const ticket=managerRouteEpoch;await refresh();if(ticket!==managerRouteEpoch)return;
 openManager('刮削网络',`<label>代理地址<input id="hubProxy" value="${esc(library.settings.scrape_proxy||'')}" placeholder="使用系统网络"></label>`,`<button onclick="saveHubConnection()">保存网络设置</button>`);
}
async function saveHubConnection(){
 const ticket=managerRouteEpoch;
 await api('/api/amane-settings',{engine:'builtin',proxy:$('hubProxy').value.trim()});
 if($('advancedOnline'))await api('/api/settings',{online:$('advancedOnline').checked,provider:$('advancedProvider').value.trim(),api_key:$('advancedKey').value});
 if(ticket===managerRouteEpoch)toast('网络设置已保存');
}
function closeManager(){return exitManager()}
function openManager(title,body,footer=''){renderManagerShell(title,body,footer)}
let sourceCatalog=null;
async function showScrapingOptions(force=false){managerSection="sources";
 try{
  const r=await managerFetch('/api/source-catalog'+(force?'?refresh=1':''));if(!r.ok)throw Error('来源目录需要新版后端，请重启服务');sourceCatalog=await r.json();
  const items=sourceCatalog.items;
  openManager('刮削来源',`<div class="row"><b>${items.filter(s=>s.native_enabled).length} / ${items.length} 个内置来源已启用</b><span class="muted">${sourceCatalog.strategy==='custom'?'按手动顺序查询':sourceCatalog.field_priority?'按字段优先级补全':'按近期命中与响应速度选源'}</span><button onclick="recommendedSources()">使用推荐来源</button><button onclick="showNativeOptions()">调整来源与优先级</button><button onclick="goManage('sites')">管理站点登录</button></div>
   <div class="taskTableWrap"><table class="sourceTable"><thead><tr><th>来源</th><th>状态</th><th>站点</th></tr></thead><tbody>${items.map(s=>`<tr><td>${esc(s.id)}</td><td>${s.native_enabled?'已启用':'未启用'}</td><td>${esc(s.url)}</td></tr>`).join('')}</tbody></table></div>`);
 }catch(e){if(e.name==='AbortError')return;toast(e.message)}
}
let managerTaskFilter='all',managerRetryFilter='',managerRetryBusy=false,managerTaskOffset=0,managerTaskRequest=0;
const managerTaskPageSize=30;
const managerRetrySelection=new Set();
const scrapeFailureNames={not_submitted:'未提交',identity_mismatch:'返回编号不符',rate_limited:'来源限流',retryable:'网络或来源暂时失败',not_found:'无匹配',needs_review:'需要人工核对',restricted:'来源验证或访问受限'};
function changeManagerTaskFilter(value){managerTaskFilter=value;managerRetryFilter='';managerRetrySelection.clear();showTaskCenter()}
function changeManagerRetryFilter(value){
 managerRetrySelection.clear();
 return goManage('tasks',{status:'failed',reason:value});
}
function goManagerTaskPage(page){
 const number=Number(page);
 if(!Number.isInteger(number)||number<1)return;
 return goManage('tasks',{status:managerTaskFilter,reason:managerRetryFilter,offset:(number-1)*managerTaskPageSize});
}
function updateManagerRetryButton(){
 const all=$('managerRetryFiltered');if(all)all.disabled=managerRetryBusy;
 const button=$('managerRetrySelected');
 if(button){button.disabled=managerRetryBusy||!managerRetrySelection.size;button.textContent='重试已选 ('+managerRetrySelection.size+')'}
}
function selectManagerRetry(input){
 const id=Number(input.value);
 if(input.checked){
  if(managerRetrySelection.size>=50){input.checked=false;toast('每批最多选择 50 条任务');return}
  managerRetrySelection.add(id);
 }else managerRetrySelection.delete(id);
 updateManagerRetryButton();
}
function selectEligibleRetriesOnPage(){
 if(managerRetryBusy||managerTaskFilter!=='failed')return;
 let remaining=0;
 for(const input of $('managerTasks').querySelectorAll('input[data-retry-job]')){
  const id=Number(input.value);
  if(managerRetrySelection.has(id))continue;
  if(managerRetrySelection.size>=50){remaining++;continue}
  managerRetrySelection.add(id);input.checked=true;
 }
 updateManagerRetryButton();
 if(remaining)toast('已选满 50 条，本页其余可重试任务可在下一批选择');
}
async function submitManagerRetry(ids){
 if(managerRetryBusy||!ids.length)return;
 return confirmScrapeRetry(ids,async result=>{
  for(const id of result.ids)managerRetrySelection.delete(id);
  await renderManagerTasks();
 });
}
async function confirmScrapeRetry(ids,completed,manual=0){
 return showRetryScope('/api/amane-retry-preview',{job_ids:ids},completed,manual);
}
async function previewFilteredScrapeRetry(){
 return showRetryScope('/api/amane-retry-filter-preview',{reason:managerRetryFilter},renderManagerTasks);
}
async function showRetryScope(url,body,completed,extra=0,range='已手动选择的任务（可跨页）'){
 if(managerRetryBusy)return;
 const ticket=managerRouteEpoch;
 managerRetryBusy=true;updateManagerRetryButton();
 try{
  const scope=await api(url,{...body,explain:true});
  if(ticket!==managerRouteEpoch)return;
  const reasons=Object.entries(scope.reasons||{}).map(([label,ids])=>`<details><summary>${esc(label)} · ${ids.length}</summary>${ids.map(id=>'#'+id).join('、')}</details>`).join('');
  openTool('核对本次重试范围',`<p>范围 · ${url.endsWith('filter-preview')?(body.reason?'当前原因筛选的所有页':'所有页中的可重试任务'):esc(range)} · ${esc(scrapeFailureNames[body.reason??managerRetryFilter]||'所有失败原因')}</p><p>可重试 ${scope.ready.length} 项 · 已排队或执行中 ${scope.active} 项 · 需人工处理 ${scope.manual+extra} 项</p>${reasons}<p>首批最多 ${Math.min(50,scope.ready.length)} 项 · 剩余 ${Math.max(0,scope.ready.length-50)} 项。每批最多 50 条，可在任务历史查看进度。</p><p id="retryScopeStatus" role="status"></p>`,
   '<button type="button" onclick="toolDialog.close()">取消</button>'+(scope.ready.length?'<button class="accent" id="submitRetryScope">确认重试</button>':''));
  const submit=$('submitRetryScope');if(!submit)return;
  submit.onclick=async()=>{
   if(submit.disabled)return;
   submit.disabled=true;
   try{
    await api('/api/scrape-retry-batch',{confirmed:true,job_ids:scope.ready});
    for(const id of scope.ready)managerRetrySelection.delete(id);
    if(ticket!==managerRouteEpoch)return;
    if(submit.isConnected)toolDialog.close();
    toast('已建立重试批次，可在任务历史查看');
    await completed({ids:scope.ready});
   }catch(error){if(submit.isConnected){$('retryScopeStatus').textContent=error.message;submit.disabled=false}}
  };
 }catch(error){if(ticket===managerRouteEpoch)toast(error.message)}
 finally{managerRetryBusy=false;updateManagerRetryButton()}
}
function retryHistory(batches){
 if(!batches?.length)return '';
 const states={queued:'排队中',sending:'提交中',review:'待对账',done:'已结束',stopped:'已停止'};
 return '<section aria-label="重试历史"><h3>最近重试批次</h3>'+batches.map(b=>`<p>${new Date(b.created*1000).toLocaleString()} · ${states[b.state]} · 已提交 ${b.submitted} / ${b.total} · 待对账 ${b.uncertain} · 跳过 ${b.skipped} · 正在提交 ${b.inflight} · 未发送 ${b.total-b.cursor-b.inflight} ${!b.stop&&['queued','sending','review'].includes(b.state)&&b.total>b.cursor+b.inflight?`<button onclick="stopRetryBatch('${esc(b.id)}')">停止未发送</button>`:''}</p>`).join('')+'</section>';
}
async function stopRetryBatch(id){try{await api('/api/scrape-retry-stop',{id});await renderManagerTasks()}catch(e){toast(e.message)}}
async function reconcileJob(id){try{await api('/api/scrape-reconcile',{id});await renderManagerTasks()}catch(e){toast(e.message)}}
function failureActions(j){
 const f=j.failure?.kind,actions=[];
 if(['retryable','not_submitted','rate_limited'].includes(f))actions.push('<button onclick="goManage(\'network\')">检测来源网络</button>');
 if(!j.remote_id&&f!=='not_submitted')actions.push(`<button onclick="reconcileJob(${j.id})">核对引擎收单</button>`);
 if(f==='restricted')for(const site of j.failure.sites||[])actions.push(`<button data-site="${esc(site)}" onclick="goManage('sites',{site:this.dataset.site})">${esc(site)} · 站点凭据</button>`);
 if(['identity_mismatch','not_found'].includes(f))actions.push(`<button data-code="${esc(j.code)}" onclick="openManagerScrapeFile(this.dataset.code,true)">对比作品来源字段</button>`);
 return actions.join('');
}
function updateTaskRows(markup){
 const root=$('managerTasks'),focused=document.activeElement||document.body,hadFocus=root.contains(focused);
 const row=focused.closest('tr[data-job]'),key=focused.getAttribute('onclick'),name=focused.getAttribute('name'),input=focused.getAttribute('data-retry-job')!==null;
 const draft=name?focused.value:null,wrap=root.querySelector('.taskTableScroll'),left=wrap?.scrollLeft||0;
 const template=document.createElement('template');template.innerHTML=markup;
 const incoming=template.content,table=incoming.querySelector('.taskTableScroll'),body=wrap?.querySelector('tbody');
 if(!wrap||!table)root.replaceChildren(incoming);
 else{
  // Rows keep their identity while pagination, toolbars and batch receipts change independently.
  const oldRows=new Map([...body.rows].map(tr=>[tr.dataset.job,tr]));
  let before=body.firstElementChild;
  for(const fresh of [...table.querySelector('tbody').rows]){
   const old=oldRows.get(fresh.dataset.job);
   if(old?.querySelector('details[open]'))fresh.querySelector('details')?.setAttribute('open','');
   const live=old||fresh;
   if(old){
    oldRows.delete(old.dataset.job);
    if(!old.isEqualNode(fresh))old.replaceChildren(...fresh.childNodes);
   }
   if(live!==before)body.insertBefore(live,before);
   before=live.nextElementSibling;
  }
  for(const stale of oldRows.values())stale.remove();
  // The wrapper and focused row stay connected throughout polling.
  const pager=wrap.nextElementSibling,newPager=table.nextElementSibling;
  if(pager&&newPager&&!pager.isEqualNode(newPager))pager.replaceWith(newPager.cloneNode(true));
  const prefix=[...incoming.children].slice(0,[...incoming.children].indexOf(table));
  const previous=[...root.children].slice(0,[...root.children].indexOf(wrap));
  while(previous.length>prefix.length)previous.shift().remove();
  while(prefix.length>previous.length)wrap.parentNode.insertBefore(prefix.shift().cloneNode(true),previous[0]||wrap);
  previous.forEach((node,i)=>{if(!node.isEqualNode(prefix[i]))node.replaceWith(prefix[i].cloneNode(true))});
 }
 root.querySelector('.taskTableScroll').scrollLeft=left;
 if(hadFocus){
  const area=row?root.querySelector('tr[data-job="'+row.dataset.job+'"]'):root;
  let next=area&&[...area.querySelectorAll('button,input,summary')].find(el=>key?el.getAttribute('onclick')===key:name?el.name===name:input?el.hasAttribute('data-retry-job'):el.tagName===focused.tagName);
  if(name&&next)next.value=draft;
  if(!next&&row)$('managerTaskStatus').textContent='原任务已离开当前列表，焦点已返回任务状态。';
  (next||$('managerTaskStatus')).focus({preventScroll:true});
 }
}
async function showTaskCenter(){managerSection="tasks";
 openManager('任务',`<div class="row taskMaintenance"><button class="accent" onclick="startRefill(this)">一键补全</button><label style="margin:0;flex-direction:row;align-items:center"><input id="managerAuto" type="checkbox" style="width:auto" onchange="setManagerAuto(this.checked)"> 自动刮削</label><button onclick="syncManagerMetadata()">同步资料与图片</button><button onclick="browseUnidentified()">核对未识别编号</button><button onclick="goManage('ledger')">查看全部后台任务</button><span id="managerTaskStatus" tabindex="-1" class="muted"></span></div><div class="taskFilters">${[['all','全部'],['queued','排队中'],['running','运行中'],['done','已完成'],['failed','失败'],['images','图片失败']].map(([value,label])=>`<button class="${value===managerTaskFilter?'active':''}" onclick="changeManagerTaskFilter('${value}')">${label}</button>`).join('')}</div>${managerTaskFilter==='failed'?`<div class="row"><label>失败原因<select aria-label="失败原因" onchange="changeManagerRetryFilter(this.value)"><option value="">所有原因</option>${Object.entries(scrapeFailureNames).map(([value,label])=>`<option value="${value}" ${value===managerRetryFilter?'selected':''}>${label}</option>`).join('')}</select></label><button id="managerRetrySelected" type="button" onclick="submitManagerRetry([...managerRetrySelection])" disabled>重试已选 (0)</button><button id="managerRetryPage" type="button" onclick="showRetryScope('/api/amane-retry-preview',{job_ids:[...$('managerTasks').querySelectorAll('input[data-retry-job]')].map(i=>Number(i.value))},renderManagerTasks,0,'当前筛选的本页')" disabled>重试本页</button><button class="accent" id="managerRetryFiltered" type="button" onclick="previewFilteredScrapeRetry()">重试全部可重试项</button></div>`:''}<div id="managerTasks"></div>`);
 if(managerTaskFilter==='failed'){
  const panel=document.createElement('details');panel.className='taskOtherActions';
  const summary=document.createElement('summary');summary.textContent='其他刮削操作';panel.append(summary,$('managerTasks').parentElement.querySelector('.taskMaintenance'));$('managerTasks').after(panel);
 }

 await renderManagerTasks();
}
async function renderManagerTasks(){clearTimeout(managerTaskTimer);
 if($('managerView').hidden||!$('managerTasks'))return;
 const ticket=managerRouteEpoch,request=++managerTaskRequest;
 try{
  const parameters=new URLSearchParams({status:managerTaskFilter,reason:managerRetryFilter,offset:managerTaskOffset,limit:managerTaskPageSize});
  const d=await managerGet('/api/amane-jobs?'+parameters);
  if(ticket!==managerRouteEpoch||request!==managerTaskRequest||$('managerView').hidden||!$('managerTasks'))return;
  const pages=Math.max(1,Math.ceil(d.total/d.limit)),page=Math.floor(d.offset/d.limit)+1;
  if(page>pages)return goManage('tasks',{status:managerTaskFilter,reason:managerRetryFilter,offset:(pages-1)*d.limit},{replace:true});
  $('managerAuto').checked=d.auto.enabled;$('managerTaskStatus').textContent=d.auto.message;
  const jobs=d.jobs;
  if($('managerRetryPage')){
   const n=jobs.filter(job=>job.can_retry).length;
   $('managerRetryPage').disabled=n===0;$('managerRetryPage').textContent='重试本页（'+n+'）';
  }
  for(const job of jobs)if(!job.can_retry)managerRetrySelection.delete(job.id);
  updateManagerRetryButton();
  updateTaskRows(`${retryHistory(d.batches)}<p class="muted">共 ${d.total} 条 · 当前 ${jobs.length} 条 · ${esc(d.status.message||'')}</p>${managerTaskFilter==='failed'?'<div class="row"><button type="button" onclick="selectEligibleRetriesOnPage()" '+(jobs.some(job=>job.can_retry)?'':'disabled')+'>选择本页可重试</button><small class="muted">只选择当前筛选下本页的可重试任务，每批最多 50 条；选择不会提交。</small></div>':''}<div class="taskTableScroll" style="overflow:auto"><table class="sourceTable"><thead><tr><th>任务 / 编号</th><th>状态</th><th>更新时间</th><th>操作</th></tr></thead><tbody>${jobs.map(j=>`<tr data-job="${j.id}"><td>${managerTaskFilter==='failed'&&j.can_retry?`<input type="checkbox" data-retry-job aria-label="选择任务 ${j.id}" value="${j.id}" ${managerRetrySelection.has(j.id)?'checked':''} onchange="selectManagerRetry(this)"> `:''}<strong>${esc(j.code)}</strong><small>#${j.id} · 引擎任务 ${j.remote_id??'待确认'}</small>${j.error?'<small>'+esc(j.error)+'</small>':''}${j.status==='failed'?`<button data-code="${esc(j.code)}" onclick="openManagerScrapeFile(this.dataset.code)">核对编号</button>`:''}${j.failure?failureActions(j):''}${j.failure?.action?'<small>'+esc(j.failure.action)+'</small>':''}${j.details?'<details><summary>来源结果</summary><small>'+esc(readableReasons(j.details))+'</small></details>':''}</td><td><span class="taskPill ${esc(j.status)}">${statusNames[j.status]||esc(j.status)}</span>${j.status==='failed'?'<small>'+esc(scrapeFailureNames[j.failure?.kind]||scrapeFailureNames[j.retry_kind||'needs_review'])+'</small>':''}${j.status==='done'?'<small>'+({awaiting_sync:'已处理，等待同步文字资料',partial:'文字资料部分匹配'}[j.completeness]||(j.text_synced?'文字已匹配':'引擎已结束'))+'</small><small>'+esc(j.artwork_status||'')+'</small>':''}${j.image_failures?`<small>${j.image_failures} 张图片下载失败</small>${j.artwork_failures.map(item=>`<button onclick="retryManagerArtwork(${item.id},this)">仅重试图片 · #${item.id} (${item.count})</button>`).join('')}`:''}</td><td>${j.updated?new Date(j.updated*1000).toLocaleString():'—'}</td><td>${['queued','running'].includes(j.status)?`<button onclick="cancelManagerTask(${j.id})">取消</button>`:['submitting','cancelling'].includes(j.status)?'<small>等待当前操作</small>' :j.status==='failed'?(j.can_retry?`<button onclick="submitManagerRetry([${j.id}])">重试</button>`:'<small>请核对任务状态或来源</small>'):`<button data-code="${esc(j.code)}" onclick="retryManagerTask(this.dataset.code)">重新刮削</button>`}</td></tr>`).join('')}</tbody></table></div><div class="row pager"><button ${page<=1?'disabled':''} onclick="goManagerTaskPage(${page-1})">上一页</button><span>第 ${page} / ${pages} 页</span><button ${page>=pages?'disabled':''} onclick="goManagerTaskPage(${page+1})">下一页</button><form onsubmit="event.preventDefault();goManagerTaskPage(this.elements.destination.value)"><label>跳至 <input name="destination" type="number" min="1" max="${pages}" value="${page}" aria-label="跳转任务页码"></label><button>跳转</button></form></div>`);
  managerTaskTimer=setTimeout(renderManagerTasks,3000);
 }catch(e){if(e.name==='AbortError'||ticket!==managerRouteEpoch||request!==managerTaskRequest)return;if($('managerTasks'))$('managerTasks').textContent=e.message;}
}
async function setManagerAuto(enabled){try{await api('/api/auto-scrape',{enabled});toast(enabled?'自动刮削已开启':'自动刮削已暂停')}catch(e){if(e.name==='AbortError')return;toast(e.message)}}
async function cancelManagerTask(id){try{await api('/api/task-cancel',{kind:'scrape',id});await renderManagerTasks()}catch(e){if(e.name==='AbortError')return;toast(e.message)}}
async function retryManagerArtwork(id,button){
 if(button.disabled)return;
 button.disabled=true;
 const ticket=managerRouteEpoch;
 try{
  await api('/api/artwork-retry',{id,failed_only:true});
  if(ticket===managerRouteEpoch){toast('已重新排队下载图片');await renderManagerTasks()}
 }catch(error){if(ticket===managerRouteEpoch&&error.name!=='AbortError')toast(error.message)}
 finally{button.disabled=false}
}
async function openManagerScrapeFile(code,compare=false){
 const ticket=managerRouteEpoch;
 try{
  const video=await managerGet('/api/library/lookup?code='+encodeURIComponent(code));
  if(ticket===managerRouteEpoch&&await openVideo(video.id,true)){
   $('filmEditor').open=true;if(compare)await showFieldDiff();
  }
 }catch(error){if(ticket===managerRouteEpoch&&error.name!=='AbortError')toast(error.message)}
}
async function retryManagerTask(code){try{const video=await managerGet('/api/library/lookup?code='+encodeURIComponent(code));await api('/api/amane-submit',{ids:[video.id]});await renderManagerTasks()}catch(e){if(e.name==='AbortError')return;toast(e.message)}}
async function syncManagerMetadata(){try{toast('正在同步资料与图片');await api('/api/amane-sync',{});await refresh();if($('managerTasks'))await renderManagerTasks()}catch(e){if(e.name==='AbortError')return;toast(e.message)}}
const networkReason={proxy_unreachable:'本机刮削代理拒绝连接，请检查客户端和端口',network:'连接失败，请检查代理和网络',timeout:'请求超时',dns:'域名解析失败',tls:'TLS 证书或握手失败',not_found:'检测入口不存在',rate_limited:'来源限流',http_error:'来源拒绝请求',server_error:'来源服务异常',cloudflare_challenge:'需要访问验证',cloudflare_blocked:'访问被拦截',ip_banned:'IP 被限制',geo_restricted:'地区限制',age_verification:'年龄确认页面',empty_response:'空响应',unexpected_response:'响应格式异常',unexpected:'检测异常',unknown_source:'未知来源',disabled:'来源已禁用',login_required:'请检查站点登录或 API Token',depends_on_studio:'根据编号选择片商官网',local_mirror:'使用本地镜像，请检查数据库连接',api_error:'API 未返回有效数据'};
async function showNetwork(){managerSection="network";
 openManager('网络检测',`<p class="muted">使用已保存的引擎、来源与代理配置。检测不会提交刮削任务；连通不代表每个编号都能匹配。</p><div class="row"><button class="accent" id="networkRun" onclick="runNetwork()">检测当前来源</button><button onclick="showScrapingOptions()">来源与字段优先级</button></div><div id="networkResults" aria-live="polite"></div>`);
 await renderNetwork();
}
async function renderNetwork(){clearTimeout(managerNetworkTimer);
 if(!$('networkResults')||$('managerView').hidden)return;
 try{
  const r=await managerFetch('/api/network');if(!r.ok)throw Error('服务未更新或无法访问');const d=await r.json();
  if(!$('networkResults')||$('managerView').hidden)return;
  $('networkRun').disabled=d.running;
  $('networkResults').innerHTML=`<p class="muted">${d.engine?`检测模式：内置引擎 · ${d.proxy_enabled?'已使用代理':'直连'}`:'尚未检测'}${d.checked_at?' · '+new Date(d.checked_at*1000).toLocaleString():''}</p>`+d.items.map(item=>`<div class="folder"><div><strong>${esc(item.source_id)}</strong><p>${({ok:'可访问',failed:'不可用于当前访问',skipped:'未检测',pending:'检测中…'})[item.status]||esc(item.status)}${item.elapsed_ms!=null?' · '+item.elapsed_ms+' ms':''}${item.http_status?' · HTTP '+item.http_status:''}</p><small>${esc(networkReason[item.reason]||item.reason||'')} ${esc(item.url||'')}</small></div><button data-source="${esc(item.source_id)}" onclick="runNetwork([this.dataset.source])" ${d.running?'disabled':''}>重新检测</button></div>`).join('');
  if(d.running)managerNetworkTimer=setTimeout(renderNetwork,1000);
 }catch(e){if(e.name==='AbortError')return;if($('networkResults'))$('networkResults').textContent=e.message;}
}
async function runNetwork(source_ids){try{await api('/api/network/check',source_ids?{source_ids}:{});await renderNetwork()}catch(e){if(e.name==='AbortError')return;toast(e.message)}}
let nativeSourceOrder=[],nativeSourceEnabled=new Set(),nativeFieldPriority={};
const nativeFields={title:'标题',actors:'演员',tags:'分类标签',studio:'厂商',release:'发行日期',plot:'简介',poster_urls:'海报',thumb_urls:'封面',runtime:'片长',series:'系列',directors:'导演',publisher:'发行商'};
async function showNativeOptions(){
 const renderTicket=managerRouteEpoch;managerSection='sources';await refresh();if(renderTicket!==managerRouteEpoch)return;const c=library.settings;
 const available=(await managerGet('/api/source-catalog')).items.map(s=>s.id);
 nativeSourceOrder=[...new Set([...(c.scrape_sources||[]),...available])].filter(s=>available.includes(s));nativeSourceEnabled=new Set(c.scrape_sources||[]);nativeFieldPriority=c.scrape_field_priority||{};
 openManager('内置来源配置',`<h3>来源与默认顺序</h3><p class="muted">启用需要的来源，使用上下按钮调整默认优先级。按编号类型选择适用来源；关闭的来源不会被字段择优重新启用。</p><div id="nativeSources"></div><h3 style="margin-top:32px">字段择优</h3><p class="muted">指定某个字段的首选来源；没有值时沿默认顺序继续补全。</p><div class="fields">${Object.entries(nativeFields).map(([key,label])=>`<label>${label}<select data-field-source="${key}" aria-label="${label}首选来源"></select></label>`).join('')}</div>`,`<button class="accent" onclick="saveScrapingOptions()">保存配置</button>`);
 renderNativeSources();refreshNativeFieldChoices(true);
}
function renderNativeSources(){
 $('nativeSources').innerHTML=nativeSourceOrder.map((source,index)=>`<div class="nativeSourceRow"><label><input type="checkbox" ${nativeSourceEnabled.has(source)?'checked':''} data-source="${esc(source)}" onchange="toggleNativeSource(this.dataset.source,this.checked)"><strong>${esc(source)}</strong></label><div class="row"><span class="muted">${index+1}</span><button onclick="moveNativeSource(${index},-1)" aria-label="上移 ${esc(source)}" ${index===0?'disabled':''}>↑</button><button onclick="moveNativeSource(${index},1)" aria-label="下移 ${esc(source)}" ${index===nativeSourceOrder.length-1?'disabled':''}>↓</button></div></div>`).join('');
}
function toggleNativeSource(source,enabled){if(enabled)nativeSourceEnabled.add(source);else nativeSourceEnabled.delete(source);refreshNativeFieldChoices(false)}
function moveNativeSource(index,delta){const next=index+delta;[nativeSourceOrder[index],nativeSourceOrder[next]]=[nativeSourceOrder[next],nativeSourceOrder[index]];renderNativeSources();refreshNativeFieldChoices(false)}
function refreshNativeFieldChoices(initial){for(const select of document.querySelectorAll('[data-field-source]')){const current=initial?(nativeFieldPriority[select.dataset.fieldSource]||[])[0]||'':select.value;select.innerHTML='<option value="">跟随默认顺序</option>'+nativeSourceOrder.filter(s=>nativeSourceEnabled.has(s)).map(s=>`<option value="${esc(s)}">${esc(s)}</option>`).join('');select.value=nativeSourceEnabled.has(current)?current:''}}
async function saveScrapingOptions(){const saveTicket=managerRouteEpoch;try{
 const sources=nativeSourceOrder.filter(s=>nativeSourceEnabled.has(s)),field_priority={};
 for(const select of document.querySelectorAll('[data-field-source]')){if(select.value)field_priority[select.dataset.fieldSource]=[...new Set([select.value,...(nativeFieldPriority[select.dataset.fieldSource]||[]).filter(s=>sources.includes(s))])];}
 await api('/api/scraping-options',{sources,field_priority});toast('刮削配置已保存');if(saveTicket!==managerRouteEpoch)return;await showNativeOptions();
}catch(e){if(e.name==='AbortError')return;toast(e.message)}}
async function showMediaLibraries(){managerSection="libraries";
 try{
  const r=await managerFetch('/api/libraries');if(!r.ok)throw Error('媒体库接口不可用，请确认已重启新版服务');managedLibraries=(await r.json()).items;
  openManager('媒体库',`<p class="muted">每个媒体库对应服务端的一个目录。关闭自动化仍可手动扫描；移除媒体库后，其目录下的作品会从片库隐藏，索引与原文件会保留。</p><button class="accent" onclick="editMediaLibrary(-1)">添加媒体库</button><div style="margin-top:20px">`+managedLibraries.map((item,i)=>`<div class="folder"><div><strong>${esc(item.name)}</strong> <small>${item.online?'在线':'离线 · 保留记录'}</small><p class="path">${esc(item.path)}</p><p>${item.file_count} 个文件 · 已匹配 ${item.matched_count} · 缺失 ${item.missing_count} · ${({off:'自动化关闭',monitor:'仅扫描',scrape:'扫描并自动刮削'})[item.automation]}</p><small>${item.last_scan?'上次扫描 '+new Date(item.last_scan*1000).toLocaleString():'尚未扫描'} ${esc(item.last_error||'')}</small></div><div class="row"><button onclick="showLibraryFiles(${i})">查看文件</button><button onclick="scanMediaLibrary(${i})" ${!item.online?'disabled':''}>扫描本库</button><button onclick="editMediaLibrary(${i})">配置</button><button onclick="removeMediaLibrary(${i})">移除媒体库</button></div></div>`).join('')+'</div>');
 }catch(e){if(e.name==='AbortError')return;toast(e.message)}
}
function editMediaLibrary(index){
 const item=index<0?{name:'',path:'',automation:'scrape',exclude_patterns:[],min_size:0,settle_seconds:30}:managedLibraries[index];
 openManager(index<0?'添加媒体库':'配置媒体库',`<label>名称<input id="mlName" value="${esc(item.name)}"></label><label>${index>=0?'已登记目录（只读）':'服务端目录'}<input id="mlPath" value="${esc(item.path)}" ${index>=0?'readonly':''}></label>${index<0?'<button onclick="pickMediaLibrary()">选择目录</button>':''}<label>自动化<select id="mlAutomation">${[['off','关闭'],['monitor','仅扫描'],['scrape','扫描并刮削']].map(([value,label])=>`<option value="${value}" ${item.automation===value?'selected':''}>${label}</option>`).join('')}</select></label><p class="muted">扫描与刮削只更新片库资料，原文件保持原位。</p><details class="mediaLibraryOptions"><summary>高级扫描选项</summary><label>排除规则（每行一条相对路径通配符）<textarea id="mlExclude">${esc(item.exclude_patterns.join('\n'))}</textarea></label><p class="muted">例如 sample*、*/sample/*；规则只影响扫描和自动刮削，不删除已存在的索引。</p><div class="fields"><label>最小视频大小（MiB）<input id="mlMinSize" type="number" min="0" step="any" value="${item.min_size/1048576}"></label><label>距最后修改的等待时间（秒）<input id="mlSettle" type="number" min="0" max="86400" value="${item.settle_seconds}"></label></div><p class="muted">等待时间降低正在拷贝的文件被提前处理的概率。自动化关闭不影响手动扫描和刮削。</p></details>`,`<button onclick="showMediaLibraries()">返回</button><button class="accent" onclick="saveMediaLibrary()">保存</button>`);
}
function pickMediaLibrary(){
 const epoch=managerRouteEpoch;
 DirectoryPicker.open({title:'选择媒体库目录',select:path=>{
  if(epoch!==managerRouteEpoch||!$('mlPath'))return;
  $('mlPath').value=path;managerDirty=true;
 }});
}
async function saveMediaLibrary(){const saveTicket=managerRouteEpoch;try{await api('/api/libraries',{name:$('mlName').value,path:$('mlPath').value,automation:$('mlAutomation').value,exclude_patterns:$('mlExclude').value.split('\n').map(s=>s.trim()).filter(Boolean),min_size:Math.round(Number($('mlMinSize').value)*1048576),settle_seconds:Number($('mlSettle').value)});toast('媒体库配置已保存');if(saveTicket!==managerRouteEpoch)return;await showMediaLibraries()}catch(e){if(e.name==='AbortError')return;toast(e.message)}}
async function scanMediaLibrary(index){try{const r=await api('/api/library-scan',{path:managedLibraries[index].path});toast(r.busy?'已有扫描进行中':'已开始扫描此媒体库')}catch(e){if(e.name==='AbortError')return;toast(e.message)}}
async function removeMediaLibrary(index){try{await api('/api/remove-folder',{path:managedLibraries[index].path});toast('已移除媒体库，原文件保留');await refresh(true);await showMediaLibraries()}catch(e){if(e.name==='AbortError')return;toast(e.message)}}
let libraryFileView={index:0,offset:0};
async function showLibraryFiles(index){
 libraryFileView={index,offset:0};
 openManager(managedLibraries[index].name,`<div class="row"><select id="mlFileStatus" onchange="loadLibraryFiles(0)"><option value="all">全部文件</option><option value="matched">已匹配资料</option><option value="pending">待匹配资料</option><option value="missing">文件缺失</option><option value="error">处理提示</option></select><input id="mlFileSearch" placeholder="搜索标题或编号" onkeydown="if(event.key==='Enter')loadLibraryFiles(0)"><button onclick="loadLibraryFiles(0)">搜索</button></div><div id="mlFiles" aria-live="polite"></div>`);
 await loadLibraryFiles(0);
}
async function loadLibraryFiles(offset){
 try{
  const index=libraryFileView.index;
  const params=new URLSearchParams({path:managedLibraries[index].path,status:$('mlFileStatus').value,search:$('mlFileSearch').value,offset,limit:30});
  const r=await managerFetch('/api/library-files?'+params);if(!r.ok)throw Error('读取媒体库文件失败');const d=await r.json();
  if(!$('mlFiles')||libraryFileView.index!==index)return;
  libraryFileView.offset=offset;
  $('mlFiles').innerHTML=`<p class="muted">${d.total} 个文件 · 当前 ${d.items.length} 个</p><p class="muted">${d.library?.online?'媒体库目录在线':'媒体库目录离线或不可访问'} · ${d.library?.last_scan?'上次扫描 '+new Date(d.library.last_scan*1000).toLocaleString():'尚无扫描记录'}${d.library?.last_error?' · '+esc(d.library.last_error):''}</p><p class="muted">缺失状态来自片库索引。恢复目录后可重新扫描，更新文件状态。</p><button onclick="scanMediaLibrary(${index})" ${d.library?.online?'':'disabled'}>重新扫描本库</button>`+d.items.map(item=>`<div class="folder"><div><strong>${esc(item.title)}</strong><p>${esc(item.code||'编号待确认')} · ${item.availability==='library_offline'?'目录离线，保留索引':item.missing?'索引标记缺失':item.amane_id?'已匹配资料':'待匹配资料'} · ${item.height?item.height+'p':'分辨率待提取'}</p><small>${esc(item.path)}</small>${item.error?'<p class="notice">'+esc(item.error)+'</p>':''}</div><button onclick="openVideo(${item.id},true)">详情</button></div>`).join('')+`<div class="row"><button onclick="loadLibraryFiles(${Math.max(0,offset-30)})" ${offset===0?'disabled':''}>上一页</button><button onclick="loadLibraryFiles(${offset+30})" ${offset+30>=d.total?'disabled':''}>下一页</button></div>`;
 }catch(e){if(e.name==='AbortError')return;toast(e.message)}
}

async function renderTaskLedger(){const data=await managerGet('/api/tasks');const labels={scan:'扫描',scrape:'刮削',sync:'资料同步',images:'图片',review:'文件检查',duplicates:'重复检查',inventory:'硬盘盘点',plan:'整理计划',organize:'文件整理'};const states={queued:'排队',waiting:'等待',running:'运行中',done:'完成',partial:'部分失败',failed:'失败',cancelled:'已取消',interrupted:'中断待对账'};openManager('全部后台任务',`<p class="muted">统一摘要保留原执行器任务标识与状态。中断不代表失败，可到对应任务入口核对重试；未知总量不显示百分比。</p><p>${esc(taskResourceText(data.resources))}</p><button onclick="goManage('ledger',{}, {replace:true})">刷新</button><button onclick="exportDiagnostics()">导出脱敏诊断</button><div class="taskTableWrap"><table><thead><tr><th>类型 / 标识</th><th>状态</th><th>摘要</th><th>更新</th></tr></thead><tbody>${data.tasks.map(task=>`<tr><td>${labels[task.kind]||esc(task.kind)}<small style="display:block">${esc(task.id)}</small><small>${esc(task.object_ref||'')}</small>${task.kind==='organize'?`<button data-id="${esc((task.object_ref||'').split(':')[1])}" onclick="diskGo('organization-task',this.dataset.id)">打开整理任务</button>`:''}</td><td>${states[task.state]||esc(task.state)}</td><td>${esc(taskSummaryText(task.summary))}</td><td>${new Date(task.updated*1000).toLocaleString()}</td></tr>`).join('')||'<tr><td colspan="4">暂无任务</td></tr>'}</tbody></table></div>`)}

async function renderStorageManager(){const data=await managerGet('/api/storage');openManager('硬盘盘点与整理预览',`<p class="muted">只读盘点，不移动/改名/删除文件。离线设备保留快照；整理方案仅供审阅，不能执行复制。</p><label>扫描根目录<input id="storageRoot"></label><label>设备或目录别名<input id="storageAlias" maxlength="100"></label><button onclick="registerStorage()">登记盘点位置</button>${data.devices.map(device=>`<section class="settingsSection"><h3>${esc(device.alias)}</h3><p class="path">${esc(device.root)}</p><p>${device.online?'在线':'离线 · 仅查看历史'} · ${device.files} 个历史条目 · ${esc(device.volume.filesystem)} · ${esc(device.volume.label||'未命名卷')} · ${device.capacity?(device.capacity.free/1073741824).toFixed(1)+' GB 可用':'容量未知'} · ${esc(device.identity_note)}</p><p>${device.latest_snapshot?esc(device.latest_snapshot.state)+' · '+device.latest_snapshot.processed+' 已盘点 · '+device.latest_snapshot.failed+' 错误':'尚未盘点'}</p><div class="row"><button ${device.online?'':'disabled'} onclick="scanStorage('${device.id}',false)">增量盘点</button><button ${device.online?'':'disabled'} onclick="scanStorage('${device.id}',true)">盘点并完整哈希</button><button onclick="showStorageFiles('${device.id}',0)">查看快照</button><button onclick="showStoragePlan('${device.id}')">整理方案</button><button onclick="showStorageErrors('${device.id}')">扫描错误</button><button data-id="${device.id}" data-identity="${esc(device.identity)}" onclick="remapStorage(this)">重连 / 更新挂载位置</button></div></section>`).join('')||'<p>暂无盘点位置</p>'}<button onclick="showStorageComparisons()">跨盘重复与版本候选</button><button onclick="goManage('ledger')">查看统一任务</button><button onclick="cancelWork('scan')">取消当前盘点/扫描</button>`)}
async function registerStorage(){try{await api('/api/storage/register',{path:$('storageRoot').value,alias:$('storageAlias').value});goManage('storage',{}, {replace:true})}catch(error){toast(error.message)}}
async function scanStorage(id,hashing){try{await api('/api/storage/scan',{id,hashing});toast('盘点任务已提交，完整哈希可能较慢');goManage('ledger')}catch(error){toast(error.message)}}
async function showStorageFiles(id,offset,status='all'){try{const response=await fetch('/api/storage/files?id='+encodeURIComponent(id)+'&offset='+offset+'&status='+encodeURIComponent(status));if(!response.ok)throw Error('读取快照失败');const data=await response.json();openTool('盘点快照',`<p class="muted">历史快照不证明当前文件仍存在或未变化；未计算哈希的文件不能确认完全重复。</p><label>筛选<select id="inventoryFileFilter" onchange="showStorageFiles('${id}',0,this.value)"><option value="all">全部</option><option value="unknown" ${status==='unknown'?'selected':''}>未知作品 / 待确认</option><option value="issue" ${status==='issue'?'selected':''}>有质量问题</option></select></label>${data.files.map(file=>`<div class="folder inventoryRow" data-unknown="${!file.metadata.code}" data-issue="${!!file.metadata.issues?.length}"><div><strong>${esc(file.metadata.title||file.relative_path)}</strong><small class="path">${esc(file.relative_path)}</small><p>${(file.size/1048576).toFixed(1)} MB · ${file.digest?'有完整SHA-256':'未计算哈希'} · ${file.companions.length} 个伴随资源 · ${esc(file.metadata.confidence||'待确认')} · ${esc(file.metadata.height||'?')}p / ${esc(file.metadata.codec||'未知编码')} · ${(file.metadata.duration||0).toFixed(0)} 秒 · ${(file.metadata.issues||[]).map(x=>esc(x.label||x.code)).join(' / ')}</p><details><summary>识别依据与伴随资源</summary><p>${esc(JSON.stringify(file.metadata.candidates||{}))}</p><p>来源 ${esc(file.metadata.source||'unknown')} · 关系建议 ${esc(JSON.stringify(file.metadata.relationship||{}))}</p>${file.companions.map(resource=>`<p>${esc(resource.name)} · ${resource.shared?'共享，需确认':'同名关联'}</p>`).join('')}</details><button data-id="${id}" data-relative="${esc(file.relative_path)}" onclick="annotateStorageFile(this)">修正整理建议</button></div></div>`).join('')}<div class="row"><button ${offset?'':'disabled'} onclick="showStorageFiles('${id}',${Math.max(0,offset-50)},'${status}')">上一页</button><button ${data.files.length<50?'disabled':''} onclick="showStorageFiles('${id}',${offset+50},'${status}')">下一页</button></div>`)}catch(error){toast(error.message)}}
async function showStoragePlan(id){openTool('只读整理方案',`<p class="muted">目标必须与源目录独立。生成方案不会创建目标目录，也不能执行搬迁；目标冲突逐项列出。</p><label>目标目录<input id="storageTarget"></label><select id="storageLayout" onchange="updateStorageExample(this.value)"><option value="title">作品目录 / 原文件名</option><option value="preserve">保留相对目录</option><option value="version">作品 / 画质编码版本 / 原名</option><option value="episode">目录合集 / 分集候选 / 原名</option></select><p id="storageTemplateExample" class="muted">Media / Example Title / 原文件名.mp4</p><button onclick="createStoragePlan('${id}')">生成并预览</button>`)}
async function createStoragePlan(id){try{const result=await api('/api/storage/plan',{id,target:$('storageTarget').value,layout:$('storageLayout').value});renderStoragePlan(result.plan)}catch(error){toast(error.message)}}

async function showStorageComparisons(offset=0){try{const r=await managerFetch('/api/storage/comparisons?offset='+offset);if(!r.ok)throw Error('无法读取比较结果');const data=await r.json();openTool('跨盘比较 · 不删除文件',`<p class="muted">完全重复指历史SHA-256一致，当前文件需重新验证；同编号仅为版本候选。偏好不执行清理。</p>${data.groups.map(group=>`<section class="settingsSection"><h3>${group.kind==='exact'?'历史内容哈希相同':'同编号版本候选'}</h3>${group.files.map(file=>`<div class="folder"><div><strong>${esc(file.metadata.title||file.relative_path)}</strong><small class="path">${esc(file.alias)} · ${esc(file.path)}</small><p>${file.subtitles.length?'外挂 '+esc(file.subtitles.join(' / ')):'未记录独占外挂字幕'} · ${esc((file.metadata.issues||[]).map(i=>i.label||i.code||i).join('、')||'无已记录质量问题')}</p><p>${(file.size/1048576).toFixed(1)} MB · ${esc(file.metadata.height||'未知')}p · ${file.preference.preferred?'优先保留':''} · ${esc(file.metadata.codec||'未知编码')} · ${Number(file.metadata.duration||0).toFixed(0)} 秒 · 哈希时间 ${file.metadata.hash_verified_at?new Date(file.metadata.hash_verified_at*1000).toLocaleString():'未知'}</p></div><button data-device="${file.device_id}" data-relative="${esc(file.relative_path)}" data-offset="${offset}" data-preferred="${file.preference.preferred?'false':'true'}" onclick="preferStorageFile(this)">${file.preference.preferred?'取消偏好':'优先保留'}</button><button data-device="${esc(file.device_id)}" data-relative="${esc(file.relative_path)}" onclick="BacklogView.locate(this)">在硬盘文件中定位</button>${file.video_id?`<button onclick="toolDialog.close();DiskFileView.fromVideo(${Number(file.video_id)})">核验副本与播放位置</button><button onclick="toolDialog.close();openVideo(${Number(file.video_id)},true)">打开片库版本</button>`:''}</div>`).join('')}</section>`).join('')||'<p>暂无重复/版本候选；可先运行完整哈希盘点。</p>'}<p>共 ${data.total} 组</p><div class="row"><button ${offset?'':'disabled'} onclick="showStorageComparisons(${Math.max(0,offset-100)})">上一页</button><button ${offset+100<data.total?'':'disabled'} onclick="showStorageComparisons(${offset+100})">下一页</button></div>`)}catch(error){toast(error.message)}}
async function preferStorageFile(button){try{await api('/api/storage/prefer',{id:button.dataset.device,relative:button.dataset.relative,preferred:button.dataset.preferred==='true'});await showStorageComparisons(Number(button.dataset.offset)||0)}catch(error){toast(error.message)}}

let activeStoragePlan=null;
function renderStoragePlan(plan){activeStoragePlan=plan;const normalized=plan.target.replaceAll('\\','/').replace(/\/$/,'');openTool('整理预览 · 不可执行',`<p>${plan.entries.length} 个文件 · ${(plan.bytes/1073741824).toFixed(2)} GB · 原文件不变</p><p class="muted">只展示前100项。保存勾选及修改会生成新方案，不覆盖历史；其余条目不自动选入新方案。目标空间：${plan.space?.sufficient?'预估足够':'不足或未确认，需复核'}。共享字幕/图片不自动移动。</p><button onclick="exportStoragePlan()">导出完整本地计划</button><button onclick="reviseStoragePlan()">保存勾选及修改为新方案</button><label>预览筛选<select onchange="filterPlanEntries(this.value)"><option value="all">全部</option><option value="conflict">仅冲突</option><option value="review">需人工确认</option></select></label>${plan.entries.slice(0,100).map((entry,i)=>`<section class="settingsSection storagePlanEntry" data-conflict="${!!entry.conflicts.length}" data-review="${entry.needs_review}"><label><input type="checkbox" class="storagePlanPick" value="${i}" checked> ${esc(entry.relative)}</label><label>目标相对路径<input class="storagePlanTarget" data-index="${i}" value="${esc(entry.destination.replaceAll('\\','/').slice(normalized.length+1))}"></label><small>${esc(entry.metadata_source||'unknown')} · ${esc(entry.reason)} · ${entry.conflicts.length?'冲突：'+esc(entry.conflicts.join(', ')):'无已知目标冲突'} · 伴随资源 ${entry.companions.length}</small></section>`).join('')}<p class="muted">计划 ${esc(plan.id)}。没有写入执行入口；本地导出包含私人路径，请勿公开上传。</p>`)}
async function reviseStoragePlan(){try{const selected=[...toolDialog.querySelectorAll('.storagePlanPick:checked')].map(input=>Number(input.value));if(!selected.length)return toast('请选择至少一个条目');const edits=Object.fromEntries([...toolDialog.querySelectorAll('.storagePlanTarget')].map(input=>[input.dataset.index,input.value]));const result=await api('/api/storage/revise',{id:activeStoragePlan.id,digest:activeStoragePlan.digest,selected,edits});renderStoragePlan(result.plan)}catch(error){toast(error.message)}}
function exportStoragePlan(){if(!activeStoragePlan)return;const url=URL.createObjectURL(new Blob([JSON.stringify(activeStoragePlan,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='velvet-plan-'+activeStoragePlan.id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
async function showStorageErrors(id){try{const r=await fetch('/api/storage/errors?id='+encodeURIComponent(id));if(!r.ok)throw Error('无法读取错误');const data=await r.json();openTool('最近盘点错误',data.errors.map(error=>`<div class="folder"><span class="path">${esc(error.relative_path)}</span><span>${esc(error.kind)}</span></div>`).join('')||'<p>最近一次盘点没有记录错误。</p>')}catch(error){toast(error.message)}}

function filterInventoryRows(value){toolDialog.querySelectorAll('.inventoryRow').forEach(row=>row.hidden=value==='issue'?row.dataset.issue!=='true':value==='unknown'?row.dataset.unknown!=='true':false)}
async function remapStorage(button){return goManage('storage-reconnect',{source:button.dataset.id})}
async function annotateStorageFile(button){const id=button.dataset.id,relative=button.dataset.relative;openTool('修正只读整理建议',`<p>只作用于整理预览，保留片库字段锁和影片关系。</p><p class="path">${esc(relative)}</p><label>方案作品名称<input id="inventoryTitle"></label><label>归属类型<select id="inventoryKind"><option value="unconfirmed">待确认</option><option value="movie">影片</option><option value="version">版本</option><option value="part">分段</option><option value="episode">分集</option><option value="collection">合集</option></select></label><label>合集名称<input id="inventoryCollection"></label><label>分段/分集序号<input id="inventoryNumber" type="number" min="1" max="999"></label><button id="saveInventoryAnnotation">保存建议</button>`);const annotation=JSON.parse(button.dataset.annotation||'{}');for(const [field,key] of [['inventoryTitle','title'],['inventoryKind','kind'],['inventoryCollection','collection'],['inventoryNumber','number']])$(field).value=annotation[key]??'';$('saveInventoryAnnotation').onclick=async()=>{try{await api('/api/storage/annotate',{id,relative,annotation:{title:$('inventoryTitle').value,kind:$('inventoryKind').value,collection:$('inventoryCollection').value,number:$('inventoryNumber').value?Number($('inventoryNumber').value):null}});if(managerNavigationState.route==='storage-files'){toolDialog.close();goManage('storage-files',{...managerNavigationState.params,snapshot:'',offset:0},{replace:true})}else await showStorageFiles(id,0)}catch(error){toast(error.message)}}}

function taskResourceText(resources={}){const reasons={library_offline:'部分媒体库离线，保留上次索引',service_draining:'服务正在安全停止',media_resource_busy:'文件整理占用资源，媒体任务等待',scan_resource_busy:'扫描资源占用，自动检查等待',automatic_scrape_paused:'自动刮削已暂停',ffprobe_missing:'缺少ffprobe',ocr_dependency_missing:'本地OCR依赖不可用'};return [...(resources.reasons||[]).map(reason=>reasons[reason]||reason),`图片排队 ${resources.images_queued||0} · 文件检查排队 ${resources.reviews_queued||0}`,...(resources.engines||[]).flatMap(engine=>[`内置刮削排队 ${engine.queued}`,...engine.cooldowns.map(site=>`${site.source} 触发限流，冷却 ${site.retry_after} 秒`)])].join('；')}
function taskSummaryText(summary){const fields={bytes_processed:'已处理字节',bytes_total:'计划字节',bytes_verified:'已校验字节',bytes_committed:'已提交字节',processed:'已完成',total:'总量',failed:'失败',skipped:'跳过',phase:'阶段',reason:'原因'};const reasons={copying:'复制文件',verified:'完整校验通过',committing:'提交目标',committed:'目标已提交',binding:'绑定片库',needs_binding:'等待绑定重试',executor_checkpoint:'保存执行进度',media_resource_busy:'等待媒体资源',user_paused:'用户已暂停，可继续或取消',preview_only:'只读方案',remote_state_unconfirmed:'等待核对远程状态',manual_reconciliation_required:'提交结果需人工核对',executor_state:'执行器对账',restart_reconciliation_required:'重启后需核对',hashing:'完整哈希',metadata:'读取本地资料'};return Object.entries(fields).filter(([key])=>summary[key]!==undefined).map(([key,label])=>label+'：'+(reasons[summary[key]]||summary[key])).join(' · ')||'总量尚未确定'}
async function exportDiagnostics(){try{const data=await managerGet('/api/diagnostics');const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='velvet-diagnostics.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}catch(error){toast(error.message)}}

function filterPlanEntries(value){toolDialog.querySelectorAll(".storagePlanEntry").forEach(row=>row.hidden=value==='conflict'?row.dataset.conflict!=='true':value==='review'?row.dataset.review!=='true':false)}

function updateStorageExample(layout){$("storageTemplateExample").textContent={title:"Media / Example Title / 原文件名.mp4",preserve:"Media / 保留原目录 / 原文件名.mp4",version:"Media / Example Title / 1080p-h264 / 原文件名.mp4",episode:"Media / Example Collection / Episode 01 / 原文件名.mp4"}[layout]}
