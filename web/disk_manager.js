/* Physical files have their own workspace, selection scope and approval pages. */
let diskSelection={plan:'',mode:'selected',rows:new Map(),excluded:new Map()},diskEdits=new Map(),diskPlan=null,diskDraft=null,diskJob=null,diskCleanup=null,diskSkipPlan=null,diskTaskTimer,diskInventoryTimer;
const diskHomeScope=new Set();
let diskHomeBatch=null;
const diskBytes=value=>Number(value)>=1073741824?(Number(value)/1073741824).toFixed(2)+' GB':Number(value)>=1048576?(Number(value)/1048576).toFixed(1)+' MB':Number(value||0).toLocaleString()+' B';
const diskStates={paused:'已暂停',queued:'排队中',running:'执行中',waiting:'等待 / 已暂停',partial:'部分完成 · 待处理',interrupted:'重启后待核对',failed:'执行失败',cancelled:'已取消',done:'已完成',pending:'待执行',copying:'正在复制',verified:'校验通过',staging:'正在暂存',staged:'已暂存',committing:'正在提交',committed:'已提交',binding:'正在绑定',needs_binding:'等待绑定重试'};
const diskState=value=>diskStates[value]||value;
function diskGo(route,id='',offset=0,status=''){return goManage(route,{source:id,offset,status})}
function diskPagination(route,id,data,status=''){
 const offset=Number(data.offset)||0,limit=Number(data.limit)||50,total=Number(data.total)||0;
 return `<div class="diskPager"><span>${total?offset+1:0}–${Math.min(offset+limit,total)} / ${total.toLocaleString()}</span><button data-id="${esc(id)}" ${offset?'':'disabled'} onclick="diskGo('${route}',this.dataset.id,${Math.max(0,offset-limit)},'${status}')">上一页</button><button data-id="${esc(id)}" ${offset+limit<total?'':'disabled'} onclick="diskGo('${route}',this.dataset.id,${offset+limit},'${status}')">下一页</button></div>`;
}
function diskIntro(step,title,text){return `<div class="diskIntro"><span class="diskEyebrow">${esc(step)}</span><h3>${esc(title)}</h3><p>${esc(text)}</p></div>`}
function diskSpaceNotice(space,title='全部预览条目的空间估算'){if(!space||space.files_unchanged||space.required===undefined)return '';return `<section class="diskScope"><strong>${space.operation==='move'?'同盘移动空间预检':esc(title)}</strong><p>新增空间 ${diskBytes(space.required)} · 伴随资源 ${diskBytes(space.companions_bytes)} · 另留 ${diskBytes(space.reserve)} · 当前可用 ${space.free===null?'未知':diskBytes(space.free)}</p>${space.sufficient?'':'<p class="diskWarning">当前范围的空间不足或不可读；可缩小选择或更换目标，最终按所选视频与资源重新预检。</p>'}<small>共享资源不计入复制量；设备、权限和可用空间在批准与执行前会再次核对。</small></section>`}
function diskPreflightNotice(preflight){if(!preflight)return '';if(preflight.files_unchanged)return '<p class="muted">原位保留仅核验读取与关联，不需要文件写入空间。</p>';return `<section class="diskScope"><strong>执行预检通过</strong>${preflight.targets.map(target=>`<p>${esc(target.filesystem)} · 新增空间 ${diskBytes(target.required)} · 预留 ${diskBytes(target.reserve)}</p>`).join('')}<small>已按本次全部视频和资源核对名称、路径、权限及空间。环境变化时会停止并提示，不覆盖外部文件。</small></section>`}
function diskResourceLabel(entry){return entry.role==='companion'?'伴随资源':'视频'}
function diskPaths(entry){if(entry.operation==='archive')return `<div class="diskPaths"><span class="path">${esc(entry.source)}</span><span class="diskArrow" aria-label="归档到">→</span><span class="path">${esc(entry.destination)}</span></div><p class="muted">保留的已验证副本</p><p class="path">${esc(entry.archive_guard.path)}</p>`;if(entry.operation==='keep')return `<p class="muted">保留当前位置，仅校验和关联资料</p><p class="path">${esc(entry.source)}</p>`;if(entry.operation==='unbind_copy')return `<p class="muted">解除绑定，文件保留</p><p class="path">${esc(entry.source)}</p>${entry.role==='companion'?'<p class="muted">解除此资源与作品的关联，作品资料保留。</p>':`<p class="muted">${entry.replacement?'撤销后的默认播放位置':'默认播放位置保持'}</p><p class="path">${esc(entry.destination)}</p>`}`;return `<div class="diskPaths"><span class="path">${esc(entry.source)}</span><span class="diskArrow" aria-label="整理到">→</span><span class="path">${esc(entry.destination)}</span></div>`}
async function renderDiskWorkspace(route,params){
 if(route==='auto-archive'){
  const epoch=managerRouteEpoch;
  await import('/auto_archive.js');
  if(epoch===managerRouteEpoch)return window.AutoArchiveView.render();
  return;
 }
 if(route==='storage')return diskDevices();
 if(route==='storage-reconnect')return diskReconnect(params);
 if(route==='storage-files')return diskFiles(params);
 if(route==='storage-file')return DiskFileView.file(params);
 if(route==='storage-video')return DiskFileView.locations(params);
 if(route==='organization-plan')return diskPlanForm(params);
 if(route==='organization-review')return diskReview(params);
 if(route==='organization-draft')return diskApproval(params);
 if(route==='organization-tasks')return diskTasks(params);
 if(route==='organization-task')return diskTask(params);
 if(route==='organization-cleanup')return diskCleanupPage(params);
 if(route==='organization-skip')return diskSkipPage(params);
}
async function diskDevices(){
 const [data,queue,scan]=await Promise.all([managerGet('/api/storage'),managerGet('/api/organization/jobs?scope=recovery&limit=3'),managerGet('/api/storage/scan-batch')]);
 diskHomeBatch=scan.batch;
 const registered=new Set(data.devices.map(device=>device.id));
 for(const id of diskHomeScope)if(!registered.has(id))diskHomeScope.delete(id);
 const pending=queue.items;
 const recover=pending.length?`<section class="diskScope"><h3>待恢复的整理任务</h3>
  ${pending.slice(0,3).map(job=>`<p><button id="disk-recover-${esc(job.id)}" data-id="${esc(job.id)}" onclick="diskGo('organization-task',this.dataset.id)">查看${esc(diskState(job.state))}任务</button> ${job.processed} / ${job.total} 项已完成</p>`).join('')}
  <button onclick="diskGo('organization-tasks','',0,'recovery')">查看待恢复任务 (${queue.total})</button></section>`:'';
 const devices=data.devices.map(device=>`<article class="diskDevice" id="disk-device-${device.id}">
  <div class="diskDeviceHead"><h3>${esc(device.alias)}</h3><span class="diskPill">${esc(diskDeviceStatus(device))}</span></div>
  <label class="diskCheck"><input type="checkbox" data-device="${esc(device.id)}" ${diskHomeScope.has(device.id)?'checked':''}
   onchange="diskSetHomeScope(this)"><span>选中 ${esc(device.alias)}</span></label><p class="path">${esc(device.root)}</p>
  <div class="diskMetrics"><strong><span data-inventory-count>${Number(device.files).toLocaleString()}</span> <small>个文件</small></strong><span>${esc(device.volume.filesystem)}${device.capacity?' · '+diskBytes(device.capacity.free)+' 可用':''}</span></div>
  <p class="muted" data-inventory-progress role="status">${esc(diskInventoryProgress(device.latest_snapshot))}</p>
  <p class="muted">${esc(device.identity_note)}</p>
  <div class="row"><button data-id="${device.id}" onclick="goManage('auto-archive',{source:this.dataset.id})">整理此盘</button><button id="disk-open-${device.id}" data-id="${device.id}" onclick="diskGo('storage-files',this.dataset.id)">查看本盘文件</button>
   ${device.online?`<button data-id="${device.id}" onclick="diskScan(this)" ${device.latest_snapshot?.state==='running'?'disabled':''}>盘点</button>`:`<button id="disk-reconnect-${device.id}" class="accent" data-id="${device.id}" onclick="diskGo('storage-reconnect',this.dataset.id)">重连位置</button>`}
   <button id="disk-plan-${device.id}" data-id="${device.id}" ${device.online?'':'disabled'} onclick="diskGo('organization-plan',this.dataset.id)">高级整理计划</button></div></article>`).join('');
 renderManagerShell('硬盘管理',`<div class="row diskHomeActions"><button class="accent" onclick="goManage('auto-archive')">整理文件</button><button onclick="DirectoryPicker.open({register:true})">添加盘点目录</button><button onclick="showStorageComparisons()">跨盘重复与版本比较</button>
  ${data.archive_review?`<button onclick="goManage('auto-archive')">归档待确认（${Number(data.archive_review)}）</button>`: ''}
  <button id="disk-open-scope" onclick="diskBrowseHomeScope()">查看选中位置</button>
  <button id="disk-scan-scope" onclick="diskScanHomeScope()">盘点选中位置</button></div><div id="diskBatchProgress" role="status"></div>`+recover+
  `<div class="diskDeviceGrid">${devices||'<p class="muted">添加一个目录，开始盘点硬盘中的视频。</p>'}</div>`);
 diskHomeScopeActions();diskRenderBatchProgress(data.devices);
 const selectedDevice=$('disk-device-'+managerNavigationState.params.source);
 if(selectedDevice){selectedDevice.setAttribute('tabindex','-1');selectedDevice.scrollIntoView({block:'nearest'})}
 const running=data.devices.find(device=>device.latest_snapshot?.state==='running');
 if(diskHomeBatch?.state==='running')diskWatchBatch();
 else if(running)diskWatchInventory(running.id);
}
function diskSetHomeScope(box){
 if(box.checked&&diskHomeScope.size>=32){box.checked=false;toast('最多选择 32 个盘点位置');return}
 if(box.checked)diskHomeScope.add(box.dataset.device);
 else diskHomeScope.delete(box.dataset.device);
 diskHomeScopeActions();
}
function diskHomeScopeActions(){
 $('disk-open-scope').textContent='查看选中位置 ('+diskHomeScope.size+')';
 $('disk-open-scope').disabled=!diskHomeScope.size;
 $('disk-scan-scope').disabled=!diskHomeScope.size||diskHomeBatch?.state==='running';
}
function diskBrowseHomeScope(){
 if(diskHomeScope.size)diskGo('storage-files',[...diskHomeScope].sort().join(','));
}
function diskRenderBatchProgress(devices=[]){
 const batch=diskHomeBatch,host=$('diskBatchProgress');
 if(!batch||!host)return;
 const done=batch.items.filter(item=>item.state==='done').length;
 const labels={offline:'设备离线或位置尚待核对',failed:'盘点失败，可检查设备后重试',running:'盘点中'};
 const names=new Map(devices.map(device=>[device.id,device.alias]));
 host.innerHTML=`<section class="diskScope"><strong>批量盘点 · ${esc(diskState(batch.state))} · ${done}/${batch.items.length} 个位置完成</strong>
  <button type="button" onclick="diskBrowseBatchScope()">查看本批位置</button>
  <ul>${batch.items.map(item=>`<li>${esc(names.get(item.device)||$('disk-device-'+item.device)?.querySelector('h3')?.textContent||'盘点位置')}
   · ${esc(labels[item.state]||diskState(item.state))} · ${item.processed} 个已处理${item.failed?' · '+item.failed+' 个异常':''}</li>`).join('')}</ul></section>`;
}
function diskBrowseBatchScope(){
 const ids=diskHomeBatch.items.map(item=>item.device).filter(id=>$('disk-device-'+id)).sort();
 if(ids.length)diskGo('storage-files',ids.join(','));
}
function diskWatchBatch(){
 clearTimeout(diskInventoryTimer);
 const epoch=managerRouteEpoch,id=diskHomeBatch.id;
 diskInventoryTimer=setTimeout(async()=>{
  try{
   const {batch}=await managerGet('/api/storage/scan-batch?id='+encodeURIComponent(id));
   if(epoch!==managerRouteEpoch||!batch)return;
   diskHomeBatch=batch;diskHomeScopeActions();diskRenderBatchProgress();
   if(batch.state==='running')diskWatchBatch();
   else{
    const {devices}=await managerGet('/api/storage');
    for(const device of devices)diskRefreshInventoryCard(device);
   }
  }catch(error){if(error.name!=='AbortError'&&epoch===managerRouteEpoch)toast(error.message)}
 },1400);
}
async function diskScanHomeScope(){
 const epoch=managerRouteEpoch,button=$('disk-scan-scope');
 if(button.disabled)return;
 button.disabled=true;
 try{
  const {id}=await api('/api/storage/scan-batch',{ids:[...diskHomeScope]});
  if(epoch!==managerRouteEpoch)return;
  const {batch}=await managerGet('/api/storage/scan-batch?id='+encodeURIComponent(id));
  diskHomeBatch=batch;diskRenderBatchProgress();diskWatchBatch();
 }catch(error){if(error.name!=='AbortError'&&epoch===managerRouteEpoch){diskHomeScopeActions();toast(error.message)}}
}
function diskInventoryProgress(snapshot){
 if(!snapshot)return '尚未盘点';
 const counts=`${Number(snapshot.processed).toLocaleString()} 个已处理${snapshot.failed?' · '+snapshot.failed+' 个异常':''}`;
 if(snapshot.state==='running')return '盘点中 · '+counts;
 return `上次盘点 ${new Date(snapshot.created*1000).toLocaleString()} · ${diskState(snapshot.state)} · ${counts}`;
}
function diskWatchInventory(id,remaining=2){
 clearTimeout(diskInventoryTimer);
 const epoch=managerRouteEpoch;
 diskInventoryTimer=setTimeout(async()=>{
  try{
   const {device}=await managerGet('/api/storage/device?id='+encodeURIComponent(id));
   if(epoch!==managerRouteEpoch)return;
   const active=device.latest_snapshot?.state==='running';
   diskRefreshInventoryCard(device);
   if(active||remaining>0)diskWatchInventory(id,active?0:remaining-1);
  }catch(error){if(epoch===managerRouteEpoch&&error.name!=='AbortError'){const button=$('disk-device-'+id)?.querySelector('button[onclick="diskScan(this)"]');if(button)button.disabled=false}}
 },1400);
}
function diskRefreshInventoryCard(device){
 const card=$('disk-device-'+device.id);
 if(!card)return;
 const label=card.querySelector('[data-inventory-progress]');
 const message=diskInventoryProgress(device.latest_snapshot);
 if(label.textContent!==message)label.textContent=message;
 card.querySelector('[data-inventory-count]').textContent=Number(device.files).toLocaleString();
 const scan=card.querySelector('button[onclick="diskScan(this)"]');
 if(scan)scan.disabled=device.latest_snapshot?.state==='running';
}
function diskPickRoot(id='diskTarget'){
 const epoch=managerRouteEpoch;
 DirectoryPicker.open({title:id==='diskReconnectRoot'?'选择重连目录':'选择整理目标',select:path=>{
  const input=$(id);
  if(epoch!==managerRouteEpoch||!input||input.disabled)return;
  input.value=path;managerDirty=true;
  if(id==='diskReconnectRoot')diskInvalidateReconnect();
  if(id.startsWith('diskTaskRecoveryPath'))diskInvalidateTaskRecovery();
 }});
}
async function diskScan(button){
 const epoch=managerRouteEpoch,id=button.dataset.id;
 button.disabled=true;
 try{
  await api('/api/storage/scan',{id,hashing:true});
  if(epoch!==managerRouteEpoch)return;
  button.closest('.diskDevice').querySelector('[data-inventory-progress]').textContent='盘点任务已提交…';
  diskWatchInventory(id);
 }catch(error){button.disabled=false;toast(error.message)}
}
let diskFileSnapshot='';
function diskFilePage(button){goManage('storage-files',{...managerNavigationState.params,offset:Number(button.dataset.offset),snapshot:diskFileSnapshot})}
function diskFilePager(data){return `<div class="diskPager"><span>${data.total?data.offset+1:0}–${Math.min(data.offset+data.limit,data.total)} / ${data.total.toLocaleString()}</span><button data-offset="${Math.max(0,data.offset-data.limit)}" ${data.offset?'':'disabled'} onclick="diskFilePage(this)">上一页</button><button data-offset="${data.offset+data.limit}" ${data.offset+data.limit<data.total?'':'disabled'} onclick="diskFilePage(this)">下一页</button></div>`}
function diskApplyFiles(){goManage('storage-files',{source:$('diskDevice').value,search:$('diskSearch').value,directory:$('diskDirectory').value,status:$('diskIdentification').value,online:$('diskOnline').value,quality:$('diskQuality').value,duplicate:$('diskDuplicate').value,sort:$('diskFileSort').value,offset:0})}
function diskRestartFiles(){goManage('storage-files',{...managerNavigationState.params,snapshot:'',offset:0},{replace:true})}
async function diskFiles(params){
 const query=new URLSearchParams({device:params.source||'all',offset:Math.max(0,Number(params.offset)||0),search:params.search||'',directory:params.directory||'',status:params.status||'all',online:params.online||'all',quality:params.quality||'all',duplicate:params.duplicate||'all',sort:params.sort||'path',snapshot:params.snapshot||''});
 const response=await managerFetch('/api/storage/query?'+query),data=await response.json();
 if(!response.ok){DiskFileSelection.clear();return renderManagerShell('文件查询需要刷新',`<p role="status">${esc(data.error||'查询暂不可用')}</p><button onclick="diskRestartFiles()">按原筛选重新查询</button>`);}
 diskFileSnapshot=data.snapshot;DiskFileSelection.load(data,params);managerNavigationState.params={...params,source:data.criteria.device,snapshot:data.snapshot};writeManagementLocation('storage-files',managerNavigationState.params,true);
 const options=(values,current)=>values.map(([value,label])=>`<option value="${value}" ${value===current?'selected':''}>${label}</option>`).join('');
 renderManagerShell('硬盘文件',diskIntro('跨盘查找','所有位置，一处查找','离线快照仍可搜索。同盘重叠盘点位置会去重；历史同哈希是待复核候选，执行前会重新核对设备和完整内容。')+`<form class="diskFilters" onsubmit="event.preventDefault();diskApplyFiles()"><div class="advancedGrid"><label>盘点位置<select id="diskDevice" aria-label="盘点位置"><option value="all">全部位置</option>${data.criteria.device.includes(',')?`<option value="${esc(data.criteria.device)}" selected>已选 ${data.criteria.device.split(',').length} 个位置</option>`: ''}${data.devices.map(item=>`<option value="${item.id}" ${item.id===data.criteria.device?'selected':''}>${esc(item.alias)}${item.online?'':' · 离线'}</option>`).join('')}</select></label><label>在线状态<select id="diskOnline" aria-label="在线状态">${options([['all','全部状态'],['online','设备在线'],['offline','离线快照']],data.criteria.online)}</select></label><label>识别状态<select id="diskIdentification" aria-label="识别状态">${options([['all','全部'],['identified','已有编号、资料或人工建议'],['unknown','待识别']],data.criteria.status)}</select></label><label>文件质量<select id="diskQuality" aria-label="文件质量">${options([['all','全部'],['issue','有已记录问题'],['no_known_issue','无已记录问题']],data.criteria.quality)}</select></label><label>重复候选<select id="diskDuplicate" aria-label="重复候选">${options([['all','全部文件'],['historical','历史同哈希候选']],data.criteria.duplicate)}</select></label><label>排序<select id="diskFileSort" aria-label="文件排序">${options([['path','路径'],['title','名称'],['size','文件大小'],['mtime','修改时间']],data.criteria.sort)}</select></label></div><div class="diskForm"><label>搜索名称、路径、编号或演员<input id="diskSearch" value="${esc(data.criteria.search)}"></label><label>相对目录<input id="diskDirectory" placeholder="例如 Series/Season 1" value="${esc(data.criteria.directory)}"></label><button class="accent" type="submit">应用筛选</button></div></form><div class="row"><p class="muted">${data.total.toLocaleString()} 个文件 · ${diskBytes(data.bytes)} · 查询快照 ${new Date(data.snapshot_created*1000).toLocaleTimeString()}</p><button onclick="diskRestartFiles()">刷新快照</button><button data-id="${data.criteria.device==='all'?'':data.criteria.device}" onclick="diskGo('organization-plan',this.dataset.id)">按位置制定计划</button></div>`+DiskFileSelection.toolbar()+diskFilePager(data)+`<div class="diskFileList">${data.items.map(file=>`<article class="diskFile">${DiskFileSelection.checkbox(file)}<div><strong>${esc(file.display_title)}</strong><p class="path">${esc(file.alias)} · ${esc(file.relative_path)}</p><small>${file.online?'设备在线':'离线快照'} · ${diskBytes(file.size)} · ${file.companion_count} 个关联资源${file.historical_copies>1?' · 历史同哈希 '+file.historical_copies+' 个位置':''}</small></div><button id="disk-file-open-${file.query_ordinal}" data-ordinal="${file.query_ordinal}" onclick="DiskFileView.open(this)">文件详情</button><button data-id="${file.device_id}" data-relative="${esc(file.relative_path)}" data-annotation="${esc(JSON.stringify(file.metadata.organization_annotation||{}))}" onclick="annotateStorageFile(this)">修正建议</button></article>`).join('')||'<p class="muted">没有符合条件的文件。可以调整筛选或重新盘点。</p>'}</div>`+diskFilePager(data));DiskFileSelection.sync();
}
async function diskPlanForm(params){
 const queryScope=params.source==='query';let selectedScope=null;
 if(queryScope){try{selectedScope=await api('/api/storage/selection',DiskFileSelection.payload(params.snapshot))}catch(error){return renderManagerShell('重新选择文件',`<p role="status">${esc(error.message)}</p><button onclick="DiskFileSelection.back(managerNavigationState.params)">返回原文件筛选</button>`)}}
 const devices=(await managerGet('/api/storage')).devices,id=queryScope?'query':params.source||devices[0]?.id;
 if(!id)return diskDevices();
 renderManagerShell('制定整理计划',diskIntro('01 · 选择规则','先看清改动，再执行','目录模板只生成预览。完整校验后还会有一次独立的执行确认。')+`<div class="diskPlanForm">${queryScope?`<section class="diskScope"><strong>${selectedScope.total} 个文件 · ${diskBytes(selectedScope.bytes)}</strong><p>${selectedScope.devices.map(device=>esc(device.alias)+' · '+device.files+' 个 · '+diskBytes(device.bytes)+(device.online?'':' · 离线')).join('；')}</p><details><summary>按目录估算 · 共 ${selectedScope.directory_total} 个目录</summary>${selectedScope.directories.map(d=>`<p class="path">${esc(d.alias)} / ${esc(d.path)} · ${d.files} 个文件 · ${diskBytes(d.bytes)}</p>`).join('')}${selectedScope.directory_total>20?'<p>列出占用最大的 20 个目录</p>':''}</details><p class="muted">以上为源视频大小。生成预览后可核对目标剩余空间和伴随文件开销。</p><button onclick="DiskFileSelection.back(managerNavigationState.params)">返回文件筛选与选择</button></section>`:`<label>源位置<select id="diskPlanDevice" aria-label="源位置">${devices.map(item=>`<option value="${item.id}" ${item.id===id?'selected':''}>${esc(item.alias)}${item.online?'':' · 离线'}</option>`).join('')}</select></label>`}<label>本次操作<select id="diskPlanOperation" aria-label="本次操作" onchange="diskPlanOperation()"><option value="copy">复制到统一目录，保留源</option><option value="move">同盘改名 / 移动</option><option value="keep">原位保留，仅校验和关联资料</option></select></label><div class="diskForm" id="diskTargetField"><label>目标目录<input id="diskTarget" placeholder="选择或粘贴本次目标目录"></label><button type="button" onclick="diskPickRoot('diskTarget')">选择目标目录</button></div><label>目录结构<select id="diskLayout" aria-label="目录结构"><option value="title">按作品名称</option><option value="preserve">保留原相对目录</option><option value="version">作品 / 画质与编码</option><option value="episode">合集 / 分集</option></select></label><p class="muted">原位保留不会改名或复制；移动可在同盘原目录内改名或整理，复制目标须独立。共享字幕、目录海报等不会被自动搬走。</p><button class="accent" onclick="diskCreatePlan(this)">生成只读预览</button></div>`);
}
function diskPlanOperation(){
 const keep=$('diskPlanOperation').value==='keep';
 $('diskTarget').disabled=keep;
 $('diskTargetField').hidden=keep;
 $('diskLayout').disabled=keep;
 $('diskLayout').closest('label').hidden=keep;
}
async function diskCreatePlan(button){
 const epoch=managerRouteEpoch,queryScope=managerNavigationState.params.source==='query';button.disabled=true;
 try{
  const scope=queryScope?DiskFileSelection.payload(managerNavigationState.params.snapshot):{id:$('diskPlanDevice').value};
  const result=await api(queryScope?'/api/storage/query-plan':'/api/storage/plan',{...scope,target:$('diskTarget').value,layout:$('diskLayout').value,operation:$('diskPlanOperation').value});
  if(epoch!==managerRouteEpoch)return;
  if(queryScope)DiskFileSelection.rememberPlan(result.plan.id);
  managerDirty=false;diskGo('organization-review',result.plan.id);
 }catch(error){if(epoch===managerRouteEpoch)toast(error.message);button.disabled=false}
}
function diskSelected(index){
 return diskSelection.mode==='all'?!diskSelection.excluded.has(index):diskSelection.rows.has(index);
}
function diskReviewScope(){
 if(diskSelection.mode!=='all')return [...diskSelection.rows.keys()];
 return diskSelection.excluded.size?{exclude:[...diskSelection.excluded.keys()]}:'all';
}
function diskSelect(checkbox){
 const index=Number(checkbox.dataset.index),bytes=Number(checkbox.dataset.bytes);
 const all=diskSelection.mode==='all';
 const change=all?diskSelection.excluded:diskSelection.rows;
 if(checkbox.checked!==all)change.set(index,bytes);else change.delete(index);
 diskSelectionText();
}
function diskSelectionText(){
 const all=diskSelection.mode==='all',rows=all?diskSelection.excluded:diskSelection.rows;
 const total=all?diskPlan.total-rows.size:rows.size;
 const bytes=[...rows.values()].reduce((sum,value)=>sum+value,0);
 if($('diskScope'))$('diskScope').textContent=`${all?(rows.size?'全部预览，排除 '+rows.size+' 项':'全部预览'):'跨页已选'} · ${total.toLocaleString()} 个视频 · ${diskBytes(all?diskPlan.bytes-bytes:bytes)}`;
 if($('diskReviewSelection'))$('diskReviewSelection').disabled=!total;
 if($('diskPrepareBatch'))$('diskPrepareBatch').disabled=!total;
 if($('diskSelectionReview'))$('diskSelectionReview').replaceChildren();
}
function diskSelectPage(){
 const all=diskSelection.mode==='all';
 for(const box of document.querySelectorAll('.diskSelect')){
  box.checked=true;
  const index=Number(box.dataset.index);
  if(all)diskSelection.excluded.delete(index);
  else diskSelection.rows.set(index,Number(box.dataset.bytes));
 }
 diskSelectionText();
}
function diskSelectAll(){
 diskSelection.mode='all';diskSelection.excluded.clear();
 document.querySelectorAll('.diskSelect').forEach(box=>box.checked=true);diskSelectionText();
}
function diskExcludePageConflicts(){
 for(const box of document.querySelectorAll('.diskSelect[data-conflict]:checked')){
  box.checked=false;diskSelect(box);
 }
}
function diskClearSelection(){
 diskSelection.mode='selected';diskSelection.rows.clear();diskSelection.excluded.clear();
 document.querySelectorAll('.diskSelect').forEach(box=>box.checked=false);diskSelectionText();
}
function diskEdit(input){
 diskEdits.set(Number(input.dataset.index),input.value);managerDirty=true;
 diskSelectionText();
}
async function diskReviewSelection(button){
 const epoch=managerRouteEpoch,scope=diskReviewScope(),id=diskPlan.id;
 const selection=JSON.stringify(scope),edits=JSON.stringify([...diskEdits]);
 button.disabled=true;
 try{
  const review=await api('/api/organization/selection-review',{id,digest:diskPlan.digest,selected:scope});
  if(epoch!==managerRouteEpoch||diskPlan.id!==id||JSON.stringify(diskReviewScope())!==selection||JSON.stringify([...diskEdits])!==edits)return;
  const sources=review.sources.map(device=>`<li>${esc(device.alias||device.root)} · ${esc(diskDeviceStatus(device))} · ${device.files} 个 · ${diskBytes(device.bytes)}</li>`).join('');
  const advice={source_unavailable:'重连原盘后更新快照',source_changed:'重新盘点变化的文件',
   device_mismatch:'在盘点位置核对设备归属',companion_unavailable:'核对资源后重新盘点',
   target_exists:'修改目标相对路径或取消选择',cross_device_move:'返回修改整理方式',
   copy_target_overlaps_source:'返回更换独立目标'};
  if($('diskPrepareBatch'))$('diskPrepareBatch').disabled=(!diskEdits.size&&review.blocked>0)||review.space?.sufficient===false;
  const conflicts=review.conflicts.map(item=>`<li>${esc(item.message)}（${item.files} 个）${advice[item.code]?' · '+esc(advice[item.code]):''}</li>`).join('');
  $('diskSelectionReview').innerHTML=`<h4>当前选择 · ${review.total} 个视频</h4><ul>${sources}</ul>${diskSpaceNotice(review.space,'所选范围的空间估算')}${conflicts?`<p class="diskWarning">固定预览中有 ${review.blocked} 个所选文件待处理</p><ul>${conflicts}</ul>`:''}${diskEdits.size?'<p class="muted">空间按当前选择估算，修改后的目标路径会在完整校验时检查。</p>':''}`;
 }catch(error){if(epoch===managerRouteEpoch&&error.name!=='AbortError')toast(error.message)}
 finally{if(epoch===managerRouteEpoch&&button.isConnected)button.disabled=diskSelection.mode==='all'?diskSelection.excluded.size===diskPlan.total:!diskSelection.rows.size}
}
async function diskReview(params){
 const status=params.status==='conflicts'?'conflicts':'';
 const data=await managerGet('/api/organization/preview?id='+encodeURIComponent(params.source)+'&offset='+(Number(params.offset)||0)+'&status='+status);diskPlan=data;
 const pager=diskPagination('organization-review',data.id,{...data,total:data.matched},status);
 if(diskSelection.plan!==data.id){diskSelection={plan:data.id,mode:'selected',rows:new Map(),excluded:new Map()};diskEdits.clear()}
 renderManagerShell('审阅整理预览',diskIntro('02 · 选择范围','每一项改动，都可以检查',data.operation==='keep'?'选择本页、跨页已选或全部视频。原位保留不修改路径；生成计划时会重新核对设备和完整哈希。':'选择本页、跨页已选或全部视频。目标路径可修改；生成执行计划时会重新核对源文件与完整哈希。')+DiskFileSelection.originPanel(data.id)+diskSpaceNotice(data.space)+`<div class="diskScope"><p>全预览 · ${data.total} 个视频 · ${diskBytes(data.bytes)}</p><strong id="diskScope"></strong><p><button aria-pressed="${!!status}" onclick="diskGo('organization-review',diskPlan.id,0,'${status?'':'conflicts'}')">${status?'显示所有条目':'仅看冲突'}</button></p><div class="row"><button onclick="diskSelectPage()">选择本页</button>${data.items.some(entry=>entry.conflicts?.length)?'<button onclick="diskExcludePageConflicts()">取消选择本页冲突项</button>':''}<button onclick="diskSelectAll()">选择全部视频</button><button onclick="diskClearSelection()">清空选择</button><button id="diskReviewSelection" onclick="diskReviewSelection(this)">检查所选范围</button></div><div id="diskSelectionReview" aria-live="polite"></div></div>${pager}<div class="diskFileList">${data.items.map(entry=>`<article class="diskPlanRow"><label class="diskCheck"><input type="checkbox" class="diskSelect" data-index="${entry.index}" data-bytes="${entry.size}" ${entry.conflicts?.length?'data-conflict':''} ${diskSelected(entry.index)?'checked':''} onchange="diskSelect(this)"><span><strong>${esc(entry.source_metadata.title||entry.relative)}</strong><small>${diskBytes(entry.size)} · ${entry.companions.length} 个关联资源</small></span></label><p class="path">${entry.device_alias?esc(entry.device_alias)+' · ':''}${esc(entry.source)}</p>${data.operation==='keep'?'<p class="muted">原位保留，不修改文件路径。</p>':`<label>目标相对路径<input data-index="${entry.index}" value="${esc(diskEdits.get(entry.index)??entry.destination.slice(data.target.length+1))}" oninput="diskEdit(this)"></label>`}${entry.conflicts.length?`<p class="diskWarning">待解决：${esc((entry.conflict_messages||entry.conflicts).join('、'))}</p>`:''}</article>`).join('')}</div>`+pager+`<section class="diskScope"><p><strong>本次操作 · ${({keep:'原位保留',copy:'安全复制',move:'同盘改名或移动'})[data.operation]}</strong></p><button type="button" onclick="history.back()">返回上一页</button><p class="muted">${data.operation==='keep'?'原文件及伴随资源保持原位，仅校验和关联资料。共享资源单独列明，不自动认领。':'跨盘请使用复制。相同目标不会覆盖；共享资源将单独列明并保留原位。'}</p><button id="diskPrepareBatch" class="accent" onclick="diskPrepare(this)">完整校验并生成执行计划</button><p id="diskPreparing" class="muted" role="status"></p></section>`);diskSelectionText();if(diskEdits.size)managerDirty=true;
}
async function diskPrepare(button){
 if(button.disabled)return;
 const epoch=managerRouteEpoch,operation=diskPlan.operation;let id=diskPlan.id,digest=diskPlan.digest,selected=diskReviewScope();
 if((Array.isArray(selected)&&!selected.length)||(selected.exclude?.length===diskPlan.total))return toast('请先选择本次整理的视频');
 const controls=[...button.closest('.managerBody').querySelectorAll('button:not(:disabled),input:not(:disabled)')];
 controls.forEach(control=>control.disabled=true);
 $('diskPreparing').textContent='正在完整校验。大文件可能需要较长时间，此时尚未移动或复制。';
 try{
  if(diskEdits.size){
   const revised=await api('/api/storage/revise',{id,digest,selected,edits:Object.fromEntries(diskEdits),summary:true});
   if(epoch!==managerRouteEpoch)return;
   DiskFileSelection.linkPlan(id,revised.plan.id);id=revised.plan.id;digest=revised.plan.digest;selected='all';
  }
  const result=await api('/api/organization/prepare',{id,digest,selected,operation});
  if(epoch===managerRouteEpoch){managerDirty=false;await diskGo('organization-draft',result.id)}
 }catch(error){
  if(epoch===managerRouteEpoch){toast(error.message);$('diskPreparing').textContent=error.message}
 }finally{
  if(epoch===managerRouteEpoch)controls.forEach(control=>control.disabled=false);
 }
}
async function diskApproval(params){
 const offset=Number(params.offset)||0,resources=params.status==='resources',data=await managerGet('/api/organization/draft?id='+encodeURIComponent(params.source)+'&offset='+(resources?0:offset)+'&retained_offset='+(resources?offset:0));diskDraft=data;
 const retained=data.retained_total?`<section class="diskRetained"><h3>保留原位的共享资源 · ${data.retained_total}</h3><p>以下资源不会移动或复制，请确认这符合本次整理意图。</p>${data.retained.map(item=>`<p class="path">${esc(item.source)}</p>`).join('')}${diskPagination('organization-draft',data.id,{offset:data.retained_offset,limit:data.limit,total:data.retained_total},'resources')}</section>`:'';
 renderManagerShell(data.approved_job?'已批准清单':data.archive_of?'确认源文件归档':data.inverse_of?'确认撤销计划':'确认执行计划',diskIntro(data.approved_job?'历史记录':'03 · 最终确认',data.inverse_of?(data.operation==='unbind_copy'?'撤销复制绑定 · 保留全部文件':'按反向计划恢复位置'):data.operation==='archive'?'源文件归档 · 目标副本保留':data.operation==='keep'?'原位保留 · 文件不改动':data.operation==='move'?'同盘移动 · 不覆盖已有文件':'安全复制 · 保留源文件',`本次共 ${data.media_count} 个视频、${data.resource_count} 个伴随资源，合计 ${diskBytes(data.bytes)}。批准仅适用于这一份固定计划。`)+(!data.approved_job?DiskFileSelection.originPanel(data.preview_id):'')+diskPreflightNotice(data.preflight)+`<div class="diskFileList">${data.items.map(entry=>`<article class="diskPlanRow"><span class="diskPill">${diskResourceLabel(entry)}</span>${diskPaths(entry)}</article>`).join('')}</div>`+diskPagination('organization-draft',data.id,data)+retained+`<div class="diskApproval">${data.approved_job?`<p>此清单已批准。</p><button data-id="${esc(data.approved_job)}" onclick="diskGo('organization-task',this.dataset.id)">返回执行任务</button>`:`<label class="diskCheck"><input id="diskConfirm" type="checkbox" onchange="$('diskApprove').disabled=!this.checked"><span>我已核对操作、路径及保留范围，允许执行本次固定计划。</span></label><p class="muted">${data.operation==='archive'?'源文件将移入同盘可恢复归档目录，保留已验证的目标副本。归档目录不参与默认扫描；需要恢复时，从此归档任务预览撤销。此操作不永久删除任何文件。':data.operation==='keep'?'本计划仅校验文件并在片库关联原位置，不创建目标、不改名或移动文件。已有人工资料和默认播放位置保留。':data.operation==='unbind_copy'?'仅解除清单中的目标绑定，全部物理文件保持原状。默认播放将切换到所列有效位置；评分、收藏和人工资料保留。再次扫描目标目录可能重新导入这些文件。':'暂停或中断后请从任务页继续 / 撤销。移动暂存不是垃圾文件，请勿手动删除。'}</p>${data.archive_of?`<button data-id="${esc(data.archive_of)}" onclick="diskGo('organization-task',this.dataset.id)">返回复制任务</button>`:''}${data.inverse_of?`<button data-id="${esc(data.inverse_of)}" onclick="diskGo('organization-task',this.dataset.id)">返回原任务</button>`:''}${data.preview_id?`<button data-id="${data.preview_id}" onclick="diskGo('organization-review',this.dataset.id)">返回调整计划</button>`:''}<button id="diskApprove" class="accent" disabled onclick="diskApprove(this)">${data.archive_of?'确认归档源文件':data.inverse_of?'确认撤销并执行':'确认并开始执行'}</button>`}</div>`);
}
async function diskApprove(button){
 const epoch=managerRouteEpoch;button.disabled=true;
 const endpoint=diskDraft.archive_of?'/api/organization/archive-approve':diskDraft.inverse_of?'/api/organization/undo-approve':'/api/organization/approve';
 try{const result=await api(endpoint,{id:diskDraft.archive_of||diskDraft.inverse_of||diskDraft.id,draft:diskDraft.id,digest:diskDraft.digest,confirmed:$('diskConfirm').checked});if(epoch===managerRouteEpoch){diskSelection={plan:'',mode:'selected',rows:new Map(),excluded:new Map()};diskEdits.clear();diskGo('organization-task',result.id)}}catch(error){toast(error.message);button.disabled=false}
}
async function diskTasks(params){
 const scopes={all:'全部',active:'执行中',recovery:'待恢复',history:'已结束'};
 const scope=Object.hasOwn(scopes,params.status)?params.status:'all';
 const query=new URLSearchParams({offset:Number(params.offset)||0,scope});
 const data=await managerGet('/api/organization/jobs?'+query);
 const tabs=Object.entries(scopes).map(([value,label])=>
  `<button type="button" aria-pressed="${value===scope}" class="${value===scope?'active':''}" onclick="diskGo('organization-tasks','',0,'${value}')">${label}</button>`).join('');
 const items=data.items.map(job=>`<article class="diskFile">
  <div><strong>${esc(job.skipped&&job.processed+job.skipped===job.total?'已结束 · 含跳过':diskState(job.state))}</strong>
  <p>已完成 ${job.processed} / ${job.total} 项${job.skipped?' · 已跳过 '+job.skipped+' 项':''}</p>
  <p class="muted">${new Date(job.created*1000).toLocaleString()}</p></div>
  <button id="disk-job-${esc(job.id)}" data-id="${esc(job.id)}" onclick="diskGo('organization-task',this.dataset.id)">查看任务</button></article>`).join('');
 renderManagerShell('整理任务',`<div class="taskFilters" aria-label="任务范围">${tabs}</div>
  <div class="diskFileList">${items||'<p class="muted">此范围暂无整理任务。</p>'}</div>`+diskPagination('organization-tasks','',data,scope));
}
function diskSourceOutcomes(data){
 return data.source_outcomes.map(source=>`<div><p class="path">${esc(source.root)}</p><p>${source.videos} 个视频 · ${source.companions} 个附件 · ${diskBytes(source.bytes)} · 完成 ${source.done} 项 · 跳过 ${source.skipped} 项 · 剩余 ${source.remaining} 项</p></div>`).join('');
}
function diskTaskRows(data){return data.items.map(entry=>`<article class="diskPlanRow"><div class="row"><span class="diskPill">${diskResourceLabel(entry)}</span><strong>${esc(entry.step.details.skip?'已跳过':diskState(entry.step.state))}</strong><span>${diskBytes(entry.fingerprint.size)}</span></div>${diskPaths(entry)}${entry.bound_video_id?`<button type="button" onclick="DiskFileView.fromVideo(${Number(entry.bound_video_id)})">查看入库位置</button>`:''}${entry.step.details.temporary&&['staging','staged','copying','interrupted'].includes(entry.step.state)?`<p class="muted">任务暂存：<span class="path">${esc(entry.step.details.temporary)}</span></p>`:''}${entry.step.details.error&&!entry.step.details.skip?`<p class="diskWarning">本项待处理：${esc(entry.step.details.preflight_messages?.length?entry.step.details.preflight_messages.join('、'):entry.step.details.error)}</p>`:''}${entry.step.details.skip?'<p class="muted">本项已明确跳过，再次整理请制定新计划。</p>':diskCanSkip(data,entry)?`<button data-ordinal="${entry.step.ordinal}" onclick="diskOpenSkip(this)">审阅跳过此文件组</button>`:''}</article>`).join('')}
function diskArchiveActions(data){
 if(data.operation!=='copy'||data.state!=='done')return '';
 const latest=(data.source_archives||[])[0],unavailable=data.archive_capability?.supported===false;
 const preview=!latest||latest.reverse_state==='done'?(unavailable?`<button disabled title="${esc(data.archive_capability.reason)}">归档暂不可用</button><p class="muted">${esc(data.archive_capability.reason)}</p>`:'<button onclick="diskArchive(this)">预览源归档</button>'):'';
 return preview+(latest?`<button data-id="${esc(latest.id)}" onclick="diskGo('organization-task',this.dataset.id)">查看源归档</button>`:'');
}
function diskTaskControls(data){if(data.superseded)return `<p class="muted">此撤销计划已重新审阅并作废，请返回原任务使用新计划。</p><button data-id="${esc(data.superseded.original_job)}" onclick="diskGo('organization-task',this.dataset.id)">返回原任务</button>`;const migration=data.archive_migration;
 const recoveryNote=migration?(migration.operation==='move'?'<p>同盘迁移可预览反向移动。请连接原盘并确保原路径未被占用。</p>':'<p>本批按清单校验副本并清理源文件。已移除的原件需从保留的副本另建整理计划。</p><button onclick="goManage(\'auto-archive\')">从归档副本新建计划</button>'):'';
 const archiveActions=recoveryNote+diskArchiveActions(data);const retryUndo=data.operation==='copy'&&(['failed','cancelled','interrupted'].includes(data.inverse?.state)||data.inverse?.state==='waiting'&&data.inverse?.paused);const active=['queued','running','waiting'].includes(data.state)&&!data.paused,stopped=!['queued','running'].includes(data.state),reversed=data.inverse?.state==='done';return `${archiveActions}${data.archive_of?`<button data-id="${esc(data.archive_of)}" onclick="diskGo('organization-task',this.dataset.id)">返回复制任务</button>`:''}${data.inverse_of?`<button data-id="${data.inverse_of}" onclick="diskGo('organization-task',this.dataset.id)">返回原任务</button>`:''}${active?'<button data-action="pause" onclick="diskControl(this)">暂停</button>':''}${stopped&&!['done','cancelled'].includes(data.state)&&(data.state!=='waiting'||data.paused)&&!data.inverse?.inverse_job_id?`<button class="accent" data-action="resume" onclick="diskControl(this)">${data.state==='failed'||data.state==='partial'?'重试失败项':'继续执行'}</button>`:''}${!['done','cancelled'].includes(data.state)?'<button data-action="cancel" onclick="diskControl(this)">取消任务</button>':''}${data.state==='cancelled'&&!diskTaskSettled(data)&&!data.inverse?.inverse_job_id?'<button data-action="resume" onclick="diskControl(this)">继续已取消任务</button>':''}${stopped&&!(data.progress?.skipped&&data.progress.skipped===data.progress.total)&&(data.state!=='waiting'||data.paused)&&['move','copy','archive'].includes(data.operation)&&!data.inverse_of&&migration?.operation!=='copy'&&(!data.inverse?.inverse_job_id||retryUndo)?'<button onclick="diskUndo(this)">预览撤销</button>':''}${stopped&&data.operation==='copy'?`<button data-id="${data.id}" onclick="diskGo('organization-cleanup',this.dataset.id)">检查复制残片</button>`:''}${reversed?'<span class="diskPill">撤销已完成</span>':''}${data.inverse?.inverse_job_id?`<button data-id="${data.inverse.inverse_job_id}" onclick="diskGo('organization-task',this.dataset.id)">查看撤销任务</button>`:''}`}
function diskJobState(data){if(data.progress?.skipped&&diskTaskSettled(data))return '已结束 · 含跳过';return data.state==='waiting'?(data.paused?'已暂停':'等待其它任务释放资源'):diskState(data.state)}
function diskProgressText(data){const p=data.progress;if(p.skipped)return `已完成 ${p.processed} / ${p.total} 项 · 已跳过 ${p.skipped} 项 · 复制 ${diskBytes(p.bytes_processed)} · 校验 ${diskBytes(p.bytes_verified)} · 提交 ${diskBytes(p.bytes_committed)}`;if(data.operation==='archive')return `已归档 ${p.processed} / ${p.total} 项 · 目标副本保留 · 可按日志恢复`;if(data.operation==='keep')return `完成 ${p.processed} / ${p.total} 项校验与关联 · 文件保持原位`;if(data.operation==='unbind_copy')return `已解除 ${p.processed} / ${p.total} 项绑定 · 全部物理文件保留`;return `完成 ${p.processed} / ${p.total} 个文件 · 复制 ${diskBytes(p.bytes_processed)} · 校验 ${diskBytes(p.bytes_verified)} · 提交 ${diskBytes(p.bytes_committed)}`}
let diskTaskRecoveryPreview=null;
function diskTaskRecoveryForm(data){
 const completed=data.state==='done';
 const stopped=completed||['failed','interrupted','partial','cancelled'].includes(data.state)||data.state==='waiting'&&data.paused;
 const recovery=data.recovery,existing=Object.entries(recovery?.mapping||{});
 const saved=existing.length?`<p>${recovery.activated?'当前执行位置':'已保存的重连授权'}</p><ul>${existing.map(([old,path])=>`<li class="path">${esc(old)} → ${esc(path)}</li>`).join('')}</ul>`:'';
 if(!stopped||(!completed&&diskTaskSettled(data))||data.superseded||data.inverse?.inverse_job_id||!['copy','move'].includes(data.operation))return saved;
 if(!recovery?.roots.length)return '<p class="muted">此计划缺少可验证的整理根目录证明。</p>';
 return `<details id="diskTaskRecovery"><summary>重连整理目录</summary>
 <p class="muted">${completed?'填写目标目录的新绝对路径。确认后更新片库位置和撤销路径。':'填写原目录的新绝对路径。未变化的目录可留空。确认只保存授权，之后可在本任务点击继续。'}</p>
 ${saved}
 <button type="button" onclick="diskFindRecoveryRoots(this)">查找已登记位置</button><div id="diskRootHints" aria-live="polite"></div>
 <div class="diskForm">${recovery.roots.map((root,index)=>`<div><label>原目录 <span class="path">${esc(root)}</span><input id="diskTaskRecoveryPath${index}" data-root="${esc(root)}" value="${esc(recovery.mapping[root]||'')}" placeholder="输入新目录" oninput="diskInvalidateTaskRecovery()"></label><button type="button" onclick="diskPickRoot('diskTaskRecoveryPath${index}')">选择新目录</button></div>`).join('')}</div>
 <button type="button" onclick="diskPreviewTaskRecovery(this)">核对重连范围</button><div id="diskTaskRecoveryResult" aria-live="polite"></div></details>`;
}
async function diskFindRecoveryRoots(button){
 const job=diskJob,epoch=managerRouteEpoch,out=$('diskRootHints');
 button.disabled=true;
 out.textContent='正在核对卷和目录身份…';
 try{
  const result=await managerGet('/api/organization/recovery-options?id='+encodeURIComponent(job.id));
  if(epoch!==managerRouteEpoch)return;
  out.replaceChildren();
  let count=0;
  job.recovery.roots.forEach((root,i)=>{
   for(const item of result.roots[root]||[]){
    const choice=document.createElement('button');
    choice.type='button';
    choice.textContent=root+' → '+item.alias+' · '+item.path;
    choice.onclick=()=>{$('diskTaskRecoveryPath'+i).value=item.path;diskInvalidateTaskRecovery()};
    out.append(choice);
    count++;
   }
  });
  if(!count)out.textContent='未发现需要替换且身份一致的已登记目录。可在硬盘管理重连原盘，或手动选择新目录。';
 }catch(error){if(epoch===managerRouteEpoch)out.textContent=error.message}
 finally{button.disabled=false}
}
function diskInvalidateTaskRecovery(){
 diskTaskRecoveryPreview=null;
 $('diskTaskRecoveryResult').textContent='';
 managerDirty=true;
}
function diskLockTaskRecovery(locked){
 document.querySelectorAll('#diskTaskRecovery input,#diskTaskRecovery button').forEach(input=>input.disabled=locked);
 const confirm=$('diskTaskRecoveryConfirm');
 if(confirm)confirm.disabled=locked||!$('diskTaskRecoveryChecked').checked;
}
async function diskPreviewTaskRecovery(button){
 if(button.disabled)return;
 const epoch=managerRouteEpoch,job=diskJob,result=$('diskTaskRecoveryResult');
 const replacements=Object.fromEntries([...document.querySelectorAll('#diskTaskRecovery [data-root]')]
  .map(input=>[input.dataset.root,input.value.trim()]).filter(([,path])=>path));
 diskTaskRecoveryPreview=null;
 if(!Object.keys(replacements).length){result.textContent='请至少填写一个新目录。';return}
 result.textContent='正在核对卷与目录身份…';
 diskLockTaskRecovery(true);
 try{
  const preview=await api('/api/organization/recovery-map-preview',{id:job.id,replacements});
  if(epoch!==managerRouteEpoch)return;
  diskTaskRecoveryPreview=preview;
  result.innerHTML=`<section class="diskScope"><h3>卷与目录身份匹配</h3><ul>${Object.entries(preview.roots).map(([old,path])=>`<li class="path">${esc(old)} → ${esc(path)}</li>`).join('')}</ul>
  ${preview.binding_count?`<p>确认后将更新 ${preview.binding_count} 个文件的片库位置。</p>`:''}
  <label class="diskCheck"><input id="diskTaskRecoveryChecked" type="checkbox" onchange="$('diskTaskRecoveryConfirm').disabled=!this.checked"><span>确认以上是原整理目录的新位置。</span></label>
  <button id="diskTaskRecoveryConfirm" type="button" disabled onclick="diskConfirmTaskRecovery(this)">保存重连授权</button></section>`;
 }catch(error){if(epoch===managerRouteEpoch)result.textContent=error.message}
 finally{if(epoch===managerRouteEpoch)diskLockTaskRecovery(false)}
}
async function diskConfirmTaskRecovery(button){
 if(button.disabled||!diskTaskRecoveryPreview)return;
 const epoch=managerRouteEpoch,preview=diskTaskRecoveryPreview;
 diskLockTaskRecovery(true);
 try{
  await api('/api/organization/recovery-map',{id:preview.id,replacements:preview.roots,digest:preview.digest,confirmed:$('diskTaskRecoveryChecked').checked});
  if(epoch!==managerRouteEpoch)return;
  managerDirty=false;
  toast(preview.state==='done'?'目标位置已更新':preview.binding_count?'已更新绑定，可继续未完成步骤':'重连授权已保存，可点击继续 / 重试');
  diskGo('organization-task',preview.id,diskJob.offset);
 }catch(error){
  if(epoch!==managerRouteEpoch)return;
  diskTaskRecoveryPreview=null;
  $('diskTaskRecoveryResult').textContent=error.message;
 }finally{if(epoch===managerRouteEpoch)diskLockTaskRecovery(false)}
}
async function diskTask(params){const data=await managerGet('/api/organization/job?id='+encodeURIComponent(params.source)+'&offset='+(Number(params.offset)||0));diskJob=data;diskTaskRecoveryPreview=null;renderManagerShell('整理任务',`<div class="diskIntro"><span class="diskEyebrow">执行与恢复</span><h3 id="diskJobState">${esc(diskJobState(data))}</h3><p id="diskJobProgress">${esc(diskProgressText(data))}</p></div><p class="path">任务编号 · ${esc(data.id)}</p><p class="muted">${data.archive_migration?.operation==='copy'?'本批先校验目标副本，再按批准清单移出原件。每项处理结果以任务记录为准。':data.operation==='archive'?'源文件移入同盘可恢复归档，不参与默认扫描，目标副本保持。需要恢复原路径时选择预览撤销；遇到路径占用不会覆盖外部文件。':data.operation==='keep'?'原文件保持当前位置。暂停或取消不清除已完成的资料关联；重试从已记录步骤继续。':data.operation==='unbind_copy'?'本任务仅解除已确认绑定，全部物理文件保留。失败或暂停后可以从原任务重新审阅计划。':data.operation==='copy'?'复制会保留原文件。已提交目标与未完成绑定分别记录；跳过的文件不算成功，复制残片可另行审阅清理。':data.state==='done'?'同盘整理已完成，可以另行审阅并确认撤销。':'未完成移动可能保留任务暂存。扫描会等待对账完成；可继续本任务或先预览撤销。取消不会自动回退已提交文件。'}</p>${data.approval?`<p><button data-id="${esc(data.approval.draft_id)}" onclick="diskGo('organization-draft',this.dataset.id)">查看已批准清单</button></p>`:''}<details><summary>本批结果 · 按来源目录</summary><div id="diskJobOutcomes">${diskSourceOutcomes(data)}</div></details><div id="diskJobControls" class="row">${diskTaskControls(data)}</div><div id="diskJobRecovery">${diskTaskRecoveryForm(data)}</div><div id="diskJobRows" class="diskFileList">${diskTaskRows(data)}</div>`+diskPagination('organization-task',data.id,data));diskScheduleTask(data.id,data.offset,managerRouteEpoch)}
function diskScheduleTask(id,offset,epoch){clearTimeout(diskTaskTimer);if(diskJob.paused||['done','cancelled','failed','partial','interrupted'].includes(diskJob.state))return;diskTaskTimer=setTimeout(async()=>{try{const data=await managerGet('/api/organization/job?id='+encodeURIComponent(id)+'&offset='+offset);if(epoch!==managerRouteEpoch)return;const previous=diskJob.state,wasPaused=diskJob.paused,wasActivated=diskJob.recovery?.activated;diskJob=data;$('diskJobState').textContent=diskJobState(data);$('diskJobProgress').textContent=diskProgressText(data);$('diskJobRows').innerHTML=diskTaskRows(data);$('diskJobOutcomes').innerHTML=diskSourceOutcomes(data);if(previous!==data.state||wasPaused!==data.paused||wasActivated!==data.recovery?.activated){$('diskJobControls').innerHTML=diskTaskControls(data);$('diskJobRecovery').innerHTML=diskTaskRecoveryForm(data)}diskScheduleTask(id,offset,epoch)}catch(error){if(error.name!=='AbortError')toast(error.message)}},2000)}
async function diskControl(button){const epoch=managerRouteEpoch;button.disabled=true;try{await api('/api/organization/control',{id:diskJob.id,action:button.dataset.action});if(epoch===managerRouteEpoch)diskGo('organization-task',diskJob.id,diskJob.offset)}catch(error){toast(error.message);button.disabled=false}}
async function diskUndo(button){const epoch=managerRouteEpoch;button.disabled=true;try{const result=await api('/api/organization/undo-preview',{id:diskJob.id});if(epoch===managerRouteEpoch)diskGo('organization-draft',result.id)}catch(error){toast(error.message);button.disabled=false}}
async function diskArchive(button){const epoch=managerRouteEpoch;button.disabled=true;try{const result=await api('/api/organization/archive-preview',{id:diskJob.id});if(epoch===managerRouteEpoch)diskGo('organization-draft',result.id)}catch(error){toast(error.message);button.disabled=false}}
async function diskCleanupPage(params){const epoch=managerRouteEpoch;const data=await api('/api/organization/cleanup-preview',{id:params.source});if(epoch!==managerRouteEpoch)return;diskCleanup=data;renderManagerShell('复制暂存清理',diskIntro('任务维护','只清理可证明归属的复制残片','已提交目标和原视频均保留。移动暂存不在这里清理；归属不明或被修改的残片会保留现场。')+`<div class="diskFileList">${data.entries.map(item=>`<article class="diskFile"><span class="path">${esc(item.record.path)}<small>任务 ${esc(params.source)} · ${item.record.bytes==null?'大小未知':diskBytes(item.record.bytes)}</small></span><span class="diskPill">${item.status==='ready'?'可安全清理':item.status==='absent'?'已不存在':'保留 · 需核对'}</span></article>`).join('')||'<p>没有复制残片需要清理。</p>'}</div>${data.entries.some(item=>item.status==='ready')?`<label class="diskCheck"><input id="diskCleanupConfirm" type="checkbox" onchange="$('diskCleanupRun').disabled=!this.checked"><span>确认清理本页清单中可证明归属的复制残片，合计 ${diskBytes(data.bytes)}。</span></label><button id="diskCleanupRun" disabled onclick="diskClean(this)">清理已确认残片</button>`:''}<button data-id="${esc(params.source)}" onclick="diskGo('organization-task',this.dataset.id)">返回任务</button>`)}
async function diskClean(button){button.disabled=true;try{const result=await api('/api/organization/cleanup',{id:diskCleanup.job_id,digest:diskCleanup.digest,confirmed:$('diskCleanupConfirm').checked});toast(`已清理 ${result.removed} 个残片，${result.review} 个保留待核对`);diskGo('organization-task',diskCleanup.job_id)}catch(error){toast(error.message);button.disabled=false}}


function diskTaskSettled(data){return !!data.progress&&data.progress.processed+(data.progress.skipped||0)===data.progress.total}
function diskCanSkip(data,entry){return !['queued','running','done'].includes(data.state)&&(data.state!=='waiting'||data.paused)&&!data.inverse&&!data.inverse_of&&['copy','move','keep'].includes(data.operation)&&entry.role!=='companion'&&!entry.step.details.skip&&(data.operation==='copy'?['pending','copying','verified']:['pending']).includes(entry.step.state)}
function diskOpenSkip(button){return goManage('organization-skip',{source:diskJob.id,file:button.dataset.ordinal,offset:managerNavigationState.params.offset||0})}
async function diskSkipPage(params){
 const epoch=managerRouteEpoch,plan=await api('/api/organization/skip-preview',{id:params.source,ordinal:Number(params.file)});if(epoch!==managerRouteEpoch)return;diskSkipPlan=plan;
 renderManagerShell('确认跳过文件组',diskIntro('处理例外','跳过这些文件，保留原始内容','视频和明确归属的资源一起跳过。已有复制残片保留，可另行检查清理。已提交或暂存移动的文件不能从这里跳过。')+`<p>本次 ${plan.items.length} 项 · ${diskBytes(plan.bytes)}。其余文件须回任务点击继续；再次整理已跳过文件需要制定新计划。</p><div class="diskFileList">${plan.items.map(item=>`<article class="diskPlanRow"><strong>${diskResourceLabel(item)} · ${esc(diskState(item.state))}</strong><p class="path">${esc(item.source)}</p></article>`).join('')}</div><label class="diskCheck"><input type="checkbox" id="diskSkipConfirmed" onchange="$('diskSkipRun').disabled=!this.checked"><span>确认跳过以上视频及关联资源，不把它们计为整理成功。</span></label><div class="row"><button id="diskSkipRun" class="accent" disabled onclick="diskConfirmSkip(this)">确认跳过此文件组</button><button data-id="${esc(plan.id)}" onclick="diskGo('organization-task',this.dataset.id,${Number(params.offset)||0})">返回任务</button></div>`);
}
async function diskConfirmSkip(button){
 if(button.disabled)return;const epoch=managerRouteEpoch,plan=diskSkipPlan,confirmation=$('diskSkipConfirmed');button.disabled=true;confirmation.disabled=true;
 try{const result=await api('/api/organization/skip',{id:plan.id,ordinal:plan.ordinal,digest:plan.digest,confirmed:$('diskSkipConfirmed').checked});if(epoch===managerRouteEpoch){toast(`已明确跳过 ${result.skipped} 项，原文件保留`);diskGo('organization-task',plan.id,Number(managerNavigationState.params.offset)||0)}}catch(error){toast(error.message);if(epoch===managerRouteEpoch){button.disabled=false;confirmation.disabled=false}}
}


let diskReconnectState=null;
function diskDeviceStatus(device){return ({online:'在线',offline:'离线快照',directory_changed:'目录身份变化 · 旧快照',identity_changed:'设备身份变化 · 旧快照',permission_denied:'权限受限 · 旧快照',linked:'链接位置 · 待核对',not_directory:'目录不可用 · 旧快照',unavailable:'访问失败 · 旧快照'})[device.status]||(device.online?'在线':'离线快照')}
async function diskReconnect(params){
 const epoch=managerRouteEpoch,data=await managerGet('/api/storage/device?id='+encodeURIComponent(params.source));if(epoch!==managerRouteEpoch)return;
 diskReconnectState={device:data.device,preview:null};const device=data.device;
 renderManagerShell('重连盘点位置',diskIntro('设备与目录',device.alias,'重新选择原盘点目录，先核对卷与目录身份，再确认连接。旧快照与人工建议保留。')+`<p>${esc(diskDeviceStatus(device))} · ${esc(device.identity_note)}</p><p class="muted">原登记目录</p><p class="path">${esc(device.root)}</p><section id="diskReconnectForm"><div class="diskForm"><label>新的挂载目录<input id="diskReconnectRoot" value="${esc(device.root)}" oninput="diskInvalidateReconnect()"></label><button onclick="diskPickReconnectRoot()">选择新目录</button></div><button id="diskReconnectPreview" class="accent" onclick="diskPreviewReconnect(this)">核对新目录</button><div id="diskReconnectReview" aria-live="polite"></div></section><button onclick="diskGo('storage')">返回设备列表</button>`);
}
function diskInvalidateReconnect(){if(!diskReconnectState)return;diskReconnectState.preview=null;managerDirty=true;$('diskReconnectReview').innerHTML=''}
function diskLockReconnect(locked){document.querySelectorAll('#diskReconnectForm input,#diskReconnectForm button').forEach(input=>input.disabled=locked)}
function diskPickReconnectRoot(){return diskPickRoot('diskReconnectRoot')}
async function diskPreviewReconnect(button){
 if(button.disabled)return;const epoch=managerRouteEpoch,state=diskReconnectState,path=$('diskReconnectRoot').value;diskLockReconnect(true);
 try{const preview=await api('/api/storage/remap-preview',{id:state.device.id,path});if(epoch!==managerRouteEpoch||state!==diskReconnectState)return;state.preview=preview;
 $('diskReconnectReview').innerHTML=`<section class="diskScope"><h3>${preview.manual_required?'需要人工核对原目录':'卷与目录身份匹配'}</h3><dl class="archiveBatch"><dt>原盘 · 卷标识</dt><dd class="path">${esc(preview.previous_identity)}</dd><dt>候选目录</dt><dd class="path">${esc(preview.root)}</dd><dt>候选卷标识</dt><dd class="path">${esc(preview.identity)}</dd></dl><p>保留最近快照的 ${preview.snapshot_files} 个条目及人工建议。本操作只更新盘点位置，不移动文件。</p><p class="muted">已批准的整理计划不会被改写。挂载改变后的执行任务仍须单独核对。</p>${preview.manual_required?'<label class="diskCheck"><input id="diskReconnectManual" type="checkbox" onchange="diskReconnectCanConfirm()"><span>缺少可靠的卷或旧目录证明，我已人工核对这是原盘点目录。</span></label>':''}<label class="diskCheck"><input id="diskReconnectConfirmed" type="checkbox" onchange="diskReconnectCanConfirm()"><span>确认将此登记连接到上面的目录，保留旧快照。</span></label><button id="diskReconnectApply" disabled onclick="diskConfirmReconnect(this)">确认重连</button></section>`;
 }catch(error){if(epoch===managerRouteEpoch){state.preview=null;$('diskReconnectReview').innerHTML=`<p role="status" class="diskWarning">${esc(error.message)}</p>`}}finally{if(epoch===managerRouteEpoch){diskLockReconnect(false);diskReconnectCanConfirm()}}
}
function diskReconnectCanConfirm(){const button=$('diskReconnectApply');if(button)button.disabled=!diskReconnectState?.preview||!$('diskReconnectConfirmed').checked||!!$('diskReconnectManual')&&!$('diskReconnectManual').checked}
async function diskConfirmReconnect(button){
 if(button.disabled)return;const epoch=managerRouteEpoch,state=diskReconnectState,preview=state.preview,body={id:state.device.id,path:preview.root,identity:preview.previous_identity,digest:preview.digest,confirmed:$('diskReconnectConfirmed').checked,manual_confirmed:!!$('diskReconnectManual')?.checked};diskLockReconnect(true);
 try{await api('/api/storage/remap',body);if(epoch===managerRouteEpoch&&state===diskReconnectState){managerDirty=false;toast('位置已重连，旧快照已保留');diskGo('storage')}}catch(error){if(epoch===managerRouteEpoch){toast(error.message);state.preview=null;$('diskReconnectReview').innerHTML=`<p role="status" class="diskWarning">${esc(error.message)}，请重新核对目录。</p>`}}finally{if(epoch===managerRouteEpoch){diskLockReconnect(false);diskReconnectCanConfirm()}}
}
