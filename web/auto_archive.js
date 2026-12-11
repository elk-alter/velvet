/* Registered disk rules always start with a read-only preview. */
window.AutoArchiveView = (() => {
 const endpoint='/api/organization/auto-archive';
 let preview=null, requestId='', serial=0, deferred=[], chosen=null;
 const layouts={ 'jp-flex':'日本电影 · 资料不全时保留原名','jp-actor-film':'日本电影 · 演员 / 番号','jp-film':'日本电影 · 番号与片名',code:'仅番号', 'actor-code':'演员 / 番号','film-version':'电影 · 片名与版本', 'series-episode':'剧集 · 季与集','series-number':'剧集 · 仅集号', original:'保留来源目录与原名',custom:'自定义命名'};
 const post=(action,payload)=>api(endpoint+'/'+action,payload);
 function fields(){
  const layout=$('archiveLayout').value;
  const options={fit:$('archiveFit').checked,directory:$('archiveDirectory').value.trim(),reserve:Math.round(Number($('archiveReserve').value)*1024**3),padding:Number($('archivePadding').value)};
  if(chosen!==null&&$('archiveMode').value==='move')options.only=[...chosen];
  if(deferred.length&&$('archiveMode').value==='move')options.deferred=deferred;
  if(layout==='custom')Object.assign(options,{folder:$('archiveFolder').value,filename:$('archiveFilename').value});
  return {device:$('archiveSource').value,target:$('archiveTarget').value,layout,options};
 }
 function saveMoveDraft(){const root=$('archiveSource').selectedOptions[0].dataset.root;sessionStorage.setItem('archive-draft-'+root,JSON.stringify({...fields(),mode:'move'}))}
 function cancel(){serial++;if(requestId){post('cancel',{id:requestId}).catch(()=>{});requestId=''}}
 function format(bytes){return bytes==null?'未知':(bytes<0?'−':'')+diskBytes(Math.abs(bytes))}
 function space(s){
  if(!s)return '';
  return `<section class="diskScope"><h3>目标盘空间试算</h3><dl class="diskFileFacts">${[['本批预计新增',s.required],['当前可用',s.free],['其他任务待写',s.pending],['归档后预计可用',s.remaining]].map(([k,v])=>`<dt>${k}</dt><dd>${format(v)}</dd>`).join('')}</dl><p role="status">${s.sufficient?'空间充足':s.shortfall==null?'空间未知，请重连目标盘':'还差 '+format(s.shortfall)+'，可缩小范围或更换目标'} · 安全余量 ${format(s.reserve)}</p>
  <details><summary>查看估算明细</summary><p>视频 ${format(s.video_bytes)} · 专属附件 ${format(s.companions_bytes)} · NFO ${format(s.metadata_bytes)} · 缓存图片 ${format(s.image_bytes)}</p><small>测量于 ${esc(new Date(s.measured*1000).toLocaleTimeString())}，后续补图在写入时再次核对。</small></details></section>`;
 }
 function batchSummary(plan,key,confirming=false,copying=!confirming&&$('archiveMode').value==='copy'){
  const mode=copying?'复制并保留源文件':plan.operation==='move'?'同盘移动 · 移出原目录':(plan.same_volume?'同盘校验复制':'跨盘校验复制')+'后移出原目录';
  const leaf=path=>String(path||'').replace(/[\\/]+$/,'').split(/[\\/]/).pop()||path;
  const count=plan.videos??plan.count;
  const impact=copying?'原视频及附件全部留在来源目录':plan.retained?`${count} 个视频、${plan.attachments} 个专属附件移出 · ${plan.retained.length} 个原 NFO 或共享资源留原位`:`${count} 个视频将移出 · 原 NFO 和共享资源留原位，数量在核对清单中显示`;
  return `<section class="archiveBatch"><strong>${mode}</strong><p>${esc(impact)}</p><p class="archiveRoute">来源 ${esc(leaf(plan.source_root))} → 目标 ${esc(leaf(plan.target_root))}</p><details><summary>完整目录与卷标识</summary><dl><dt>来源</dt><dd class="path">${esc(plan.source_root)}<small>卷标识 · ${esc(plan.source_volume)}</small></dd><dt>目标</dt><dd class="path">${esc(plan.target_root)}<small>卷标识 · ${esc(plan.target_volume)}</small></dd></dl></details><small ${confirming?'':'id="archiveBatchKey"'} data-batch-key="${esc(key)}">核对编号 · ${esc(key.slice(0,12))}</small></section>`;
 }
 function clear(){cancel();preview=null;$('archivePreview').replaceChildren();managerDirty=false}
 function correction(device,item){
  return `<form class="diskForm" data-device="${esc(device)}" data-relative="${esc(item.relative)}">
    <strong>${esc(item.relative)}</strong><p>${esc(item.reason)}</p>
    <label>作品番号（如有）<input name="code" maxlength="80"></label><label>分段序号（可选）<input name="part" type="number" min="1" max="999"></label>
    <label>归档演员（可选）<input name="actor" maxlength="200"></label><label>日文原题<input name="title" maxlength="200"></label><label>上映年份<input name="year" inputmode="numeric" pattern="[1-9][0-9]{3}" maxlength="4"></label><label>版本（可选）<input name="edition" maxlength="200" placeholder="劇場版、修復版…"></label><button type="submit">保存归档建议</button></form>`;
 }
 function rows(items,device){
  return items.map(item=>`<article class="diskFile"><div>${$('archiveMode').value==='move'&&item.state==='ready'?`<label><input type="checkbox" data-select-work="${esc(item.relative)}" ${chosen?.has(item.relative)?'checked':''}>加入本次选择</label><button data-defer-work="${esc(item.relative)}">本批排除</button>`:''}<strong>${esc(item.relative)}</strong><p class="path">目标 · ${esc(item.destination)}</p>${item.reason&&$('archiveMode').value==='move'?`<button data-compare="${esc(item.group)}">${item.group_count?item.group_count+' 个候选 · ':''}比较或暂缓</button><div></div>`:''}${item.reason?`<details><summary>${esc(item.reason)}</summary>${correction(device,item)}</details>`:''}${item.retained?.length?`<small>保留原位（共享附件或原 NFO）：${item.retained.map(esc).join("、")}</small>`:""}${item.photos?.length?`<details><summary>配套写真 · ${item.photos.length} 张</summary>${item.photos.map(p=>`<p class="path">${esc(p.name)} → ${esc(p.destination)}</p>`).join('')}</details>`:''}${item.attachments?.length?`<small>随此视频整理的专属附件：${item.attachments.map(esc).join('、')}</small>`:''}</div></article>`).join('');
 }
 async function render(){
  const [storage,status]=await Promise.all([managerGet('/api/storage'),managerGet(endpoint)]);
  if(!status.available)return renderManagerShell('自动归档','<p>请从 Windows 本机实例配置归档规则。此服务器以只读方式挂载媒体。</p>');
  const candidates=(status.sources||[]).filter(p=>!storage.devices.some(d=>d.root===p));
  const labels=new Map(storage.devices.map(d=>[d.id,d.alias]));
  const rules=status.rules.map(rule=>`<article class="diskScope"><h3>${esc(labels.get(rule.device)||rule.device)} · ${rule.enabled?'已启用':'已暂停'}</h3>
   <p class="path">${esc(rule.target)}</p>${rule.space?space(rule.space):''}<p>${Number(rule.eligible)} 个可归档 · ${Number(rule.review)} 个待确认</p>
   ${rule.message?`<p role="status">${esc(rule.message)}</p>`:''}
   ${rule.enabled?`<button data-device="${esc(rule.device)}" onclick="AutoArchiveView.pause(this)">暂停新增任务</button><small>在途任务可在下方任务详情中暂停。</small>`:''}
   ${rule.items.length?`<details><summary>处理待确认文件</summary>${rule.items.map(item=>correction(rule.device,item)).join('')}</details>`:''}</article>`).join('');
  const jobs=status.jobs.map(j=>`<article class="diskFile"><div><strong>${esc(j.relative)}</strong><p>${esc(j.state==='done'&&!j.exported?'视频完成，待导出资料':diskState(j.state||'queued'))}</p></div>${j.job?`<button data-id="${esc(j.job)}" onclick="diskGo('organization-task',this.dataset.id)">任务详情</button>`:''}</article>`).join('');
  cancel();preview=null;
  renderManagerShell('归档与整理',`<label class="archiveMode">文件操作<select id="archiveMode"><option value="copy">复制并保留源文件 · 自动复制规则</option><option value="move">移动本批 · 移出原目录</option></select></label>
   <section class="diskScope archiveSetup"><div id="archiveFields">
   <label>来源目录<select id="archiveSource">${storage.devices.map(d=>`<option value="${esc(d.id)}" data-root="${esc(d.root)}">${esc(d.alias)} · ${esc(d.root)}</option>`).join('')}${candidates.map(p=>`<option value="" data-root="${esc(p)}">${esc(p)} · 尚未盘点</option>`).join('')}</select></label><button id="archiveChooseSource">选择其他来源目录</button><div><p id="archiveInventoryState" role="status"></p><button id="archivePrepare" hidden>盘点此来源</button></div>
   <label>目标目录<input id="archiveTarget" placeholder="选择现有目录" list="archiveTargets"></label><datalist id="archiveTargets">${[...new Set([...status.rules.map(r=>r.target),...storage.devices.map(d=>d.root)])].map(p=>`<option value="${esc(p)}"></option>`).join('')}</datalist><button id="archivePick">选择目标目录</button>
   <p id="archiveRouteSummary" class="path"></p><div class="archiveActions"><button id="archiveInspect" class="accent">预览本批</button></div>
   <details id="archiveOptions"><summary>整理选项</summary><div class="advancedGrid"><label>命名方式<select id="archiveLayout">${Object.entries(layouts).map(([id,label])=>`<option value="${id}">${label}</option>`).join('')}</select></label>
   <p id="archiveFilmHint">一部作品一个目录，例如 花野凪 / DEMO-123 / DEMO-123 - CD02.mkv。按演员归档时使用首位署名，可在待确认项修正。写真集保留相册目录，字幕与视频同名。</p><div id="archiveTemplate"><label>相对目录模板<input id="archiveFolder" value="{code}"></label><label>文件名模板<input id="archiveFilename" value="{code}[ - {title}][ - {part}]"></label><label>插入文件名字段<select id="archiveToken"><option value="">选择字段</option>${['code','title','year','actor','studio','original','part','edition','resolution','codec','series','season','episode'].map(v=>`<option>{${v}}</option>`).join('')}</select></label></div>
   <label><input type="checkbox" id="archiveFit" checked> 按可用空间分批，每批最多 8 个视频及其附件</label><label>限定来源子目录<input id="archiveDirectory" placeholder="留空表示整个盘点位置"></label><label>最低保留空间（GiB）<input id="archiveReserve" type="number" value="0" min="0" step="0.1"></label>
   <label>序号位数<select id="archivePadding"><option value="2">02</option><option value="1">2</option><option value="3">002</option></select></label></div></details></div>
   <div id="archivePreview" aria-live="polite" tabindex="-1"></div></section>${rules}${jobs?`<h3>最近归档任务</h3>${jobs}`:''}
   ${(status.migrations||[]).map(m=>`<article class="diskFile"><div><strong>${m.operation==='copy'&&!m.same_volume?'跨盘迁移':'同盘迁移'}</strong><p>${esc(({prepared:'清单已重建，等待确认',approved:'已批准',processing:'处理中',review:'需复核',restored:'恢复后需重新预览',done:'已完成'})[m.state]||m.state)} ${esc(m.message)}</p>${m.free_after!=null?`<p>源卷可用空间变化 ${format(m.free_after-m.free_before)}</p>`:''}</div>${m.actions.includes('retry')?`<button data-migration-retry="${esc(m.draft)}">${m.phase==='result_review'?'核对已完成任务':'重新校验本批'}</button>`:''}${m.actions.includes('dismiss')?`<div data-recovery="${esc(m.draft)}"><p>${m.phase==='prepared'?'等待确认迁移范围':'审批受阻，尚未开始迁移。'}</p>${m.phase==='prepared'?`<button data-resume="${esc(m.digest)}">继续核对清单</button>`:'<button data-check>重新检查</button>'}<button data-dismiss>结束此清单</button><div role="status"></div></div>`:''}${m.job?`<button onclick="diskGo('organization-task','${esc(m.job)}')">查看本批进度与恢复选项</button>`:''}</article>`).join('')}
   <button id="archiveRefresh">刷新状态</button>`);
  const source=$('archiveSource');
  const selectedRoot=()=>source.selectedOptions[0]?.dataset.root||'';
  function selectPath(path){
   let opt=[...source.options].find(o=>o.dataset.root===path);
   if(!opt){opt=new Option(path+' · 尚未盘点','');opt.dataset.root=path;source.add(opt)}
   source.selectedIndex=opt.index;
  }
  const last=sessionStorage.getItem('archive-last-source');
  const preset=storage.devices.find(d=>d.id===managerNavigationState.params.source);
  if(preset)selectPath(preset.root);
  else if(last&&[...source.options].some(o=>o.dataset.root===last))selectPath(last);
  $('archiveChooseSource').onclick=()=>{const epoch=managerRouteEpoch;DirectoryPicker.open({title:'选择要整理的来源文件夹',select:path=>{
   if(epoch===managerRouteEpoch){selectPath(path);source.dispatchEvent(new Event('change'))}
  }})};
  const draftKey=()=> 'archive-draft-'+selectedRoot();
  function remember(){sessionStorage.setItem(draftKey(),JSON.stringify({...fields(),mode:$('archiveMode').value}))}
  function showRoute(){
   $('archiveRouteSummary').textContent='来源 · '+(selectedRoot()||'待选择')+'\n目标 · '+($('archiveTarget').value.trim()||'待选择');
  }
  function loadRule(){
   const device=storage.devices.find(d=>d.id===source.value);
   const snap=device?.latest_snapshot;
   const ready=device?.online&&snap?.state==='done';
   $('archiveInspect').disabled=!selectedRoot()||!!device&&!device.online||snap?.state==='running';
   $('archiveInspect').dataset.needsScan=ready?'no':'yes';
   $('archivePrepare').hidden=!selectedRoot();$('archivePrepare').textContent=ready?'重新盘点':'盘点此来源';
   $('archivePrepare').disabled=!!device&&!device.online||snap?.state==='running';
   $('archiveInventoryState').textContent=ready?`已盘点 ${device.files} 个文件 · 可用 ${format(device.capacity?.free)}`:device&&!device.online?'来源已离线':snap?.state==='running'?'正在盘点，完成后刷新状态':'首次使用请先盘点所选文件夹。盘点只读取文件。';
   const rule=status.rules.find(r=>r.device===source.value);
   let draft={};try{draft=JSON.parse(sessionStorage.getItem(draftKey())||sessionStorage.getItem('archive-draft-'+(source.value||selectedRoot()))||'{}')}catch{}
   const active=draft.layout?draft:{target:rule?.target},options=active.options||{};
   deferred=options.deferred||[];chosen=options.only?new Set(options.only):null;
   $('archiveMode').value=draft.mode==='move'?'move':'copy';
   $('archiveInspect').textContent=(ready?'':'盘点并')+($('archiveMode').value==='move'?'预览本批':'预览复制规则');
   $('archiveTarget').value=active.target||'';showRoute();$('archiveLayout').value=active.layout||'jp-flex';
   $('archiveFolder').value=options.folder||'{code}';$('archiveFilename').value=options.filename||'{code}[ - {title}][ - {part}]';
   $('archiveFit').checked=options.fit??true;
   $('archiveReserve').value=options.reserve!=null?options.reserve/1024**3:5;$('archivePadding').value=options.padding||2;$('archiveDirectory').value=options.directory||'';
   $('archiveFilmHint').hidden=!['jp-film','jp-actor-film','jp-flex'].includes($('archiveLayout').value);
   $('archiveTemplate').hidden=$('archiveLayout').value!=='custom';
  }
  loadRule();source.onchange=()=>{sessionStorage.setItem('archive-last-source',selectedRoot());
   managerNavigationState.params={...managerNavigationState.params,source:source.value};writeManagementLocation('auto-archive',managerNavigationState.params,true);
   clear();loadRule()};
  $('archiveMode').onchange=()=>{
   clear();
   const rule=status.rules.find(r=>r.device===source.value);
   if($('archiveMode').value==='copy'&&rule)sessionStorage.setItem(draftKey(),JSON.stringify({...rule,mode:'copy'}));
   else remember();
   loadRule();
  };
  async function prepare(button,previewAfter){
   const path=selectedRoot(),epoch=managerRouteEpoch;
   button.disabled=true;$('archivePrepare').disabled=true;$('archiveInspect').disabled=true;
   try{
    let id=source.value;
    if(!id){
     const item=await api('/api/storage/register-preview',{path});
     if(item.state==='changed')throw Error('此目录的设备身份已变化，请在硬盘管理核对挂载位置');
     id=item.state==='registered'?item.id:(await api('/api/storage/register',{path,alias:item.alias})).id;
    }
    const {id:batchId}=await api('/api/storage/scan-batch',{ids:[id],hashing:false});
    sessionStorage.setItem('archive-last-source',path);
    while(epoch===managerRouteEpoch&&button.isConnected&&path===selectedRoot()){
     const {batch}=await managerGet('/api/storage/scan-batch?id='+encodeURIComponent(batchId));
     if(batch.state!=='running'){await render();if(batch.state==='done'&&previewAfter&&epoch===managerRouteEpoch&&$('archiveSource').value===id)await inspect();if(batch.state!=='done')$('archiveInventoryState').textContent='盘点未完成 · '+(batch.items[0]?.reason||diskState(batch.state))+'，请核对后重新盘点';break}
     $('archiveInventoryState').textContent='正在盘点 · 已处理 '+Number(batch.items[0]?.processed||0)+' 个文件';
     await new Promise(resolve=>setTimeout(resolve,1200));
    }
   }catch(error){if(button.isConnected){loadRule();$('archiveInventoryState').textContent=error.message}}
  };
  $('archiveFields').addEventListener('input',event=>{
   clear();if(event.target.id==='archiveSource')return;showRoute();
   $('archiveFilmHint').hidden=!['jp-film','jp-actor-film','jp-flex'].includes($('archiveLayout').value);
   $('archiveTemplate').hidden=$('archiveLayout').value!=='custom';
   if(event.target.id==='archiveToken'&&event.target.value){$('archiveFilename').value+=event.target.value;event.target.value=''}
   remember();
  });
  $('archivePick').onclick=()=>{const epoch=managerRouteEpoch;DirectoryPicker.open({title:'选择归档目标',select:path=>{
   if(epoch===managerRouteEpoch){$('archiveTarget').value=path;$('archiveTarget').dispatchEvent(new Event('input',{bubbles:true}))}
  }})};
  $('archivePrepare').onclick=e=>prepare(e.currentTarget,false);
  $('archiveInspect').onclick=e=>{
   if(!$('archiveTarget').value.trim()){$('archiveInventoryState').textContent='请先选择目标目录';$('archiveTarget').focus();return}
   if(e.currentTarget.dataset.needsScan==='yes')return prepare(e.currentTarget,true);
   return inspect();
  };
  $('archiveRefresh').onclick=render;
  document.querySelectorAll('[data-migration-retry]').forEach(button=>button.onclick=async()=>{
   try{await post('migration-retry',{id:button.dataset.migrationRetry,confirmed:true});await render()}catch(error){toast(error.message)}
  });
  for(const box of document.querySelectorAll('[data-recovery]'))bindRecovery(box);
  bindCorrections(document);
 }
 function bindRecovery(box){
  const id=box.dataset.recovery,panel=box.querySelector('[role=status]');
  async function action(button,work){
   button.disabled=true;
   try{await work()}catch(e){panel.textContent=e.message}finally{button.disabled=false}
  }
  box.querySelector('[data-dismiss]').onclick=e=>action(e.currentTarget,async()=>{
   await post('migration-dismiss',{id,confirmed:true});await render()
  });
  const resume=box.querySelector('[data-resume]');
  if(resume){resume.onclick=e=>action(e.currentTarget,async()=>showRecovered(box,id,resume.dataset.resume));return}
  box.querySelector('[data-check]').onclick=e=>action(e.currentTarget,async()=>{
   panel.textContent='正在核对原清单…';
   const check=await post('migration-recheck',{id});
   panel.innerHTML=check.blocked.map(x=>`<p class="path">${esc(x.source)} · ${esc(x.reason)}</p>`).join('')+
    `<p>当前可处理 ${check.videos} 个视频、共 ${check.files} 项。</p><button ${check.files?'':'disabled'}>${check.blocked.length?'排除受阻文件组并重新预览':'重新预览原清单'}</button>`;
   panel.querySelector('button').onclick=e=>action(e.currentTarget,async()=>{
    const plan=await post('migration-revise',{id,digest:check.digest});
    await render();const next=document.querySelector('[data-recovery="'+CSS.escape(plan.id)+'"]');
    if(next)await showRecovered(next,plan.id,plan.digest);
   });
  });
 }
 async function showRecovered(box,id,digest){
  const plan=await post('migration-page',{id});
  if(plan.digest!==digest)throw Error('清单已变化，请刷新');
  await reviewMigration(plan);
 }
 async function reviewMigration(plan,batchKey=plan.id){
  const moving=plan.operation==='move',retained=plan.retained||[];
  const recovery=moving?'完成后可在本批任务预览反向移动。原盘须在线、身份一致，原路径须可用。':
   '核验归档副本后永久移除清单原件。恢复时须保有已验证副本，在可写目录另建整理计划。';
  openTool('审阅本批迁移',`<section id="migrationImpact" tabindex="-1">${batchSummary(plan,batchKey,true)}
   <p>源卷预计释放 ${format(plan.source_bytes)}</p><p>${recovery}</p></section>
   <details><summary>原位保留的附件及 NFO（${retained.length}）</summary>${retained.map(r=>`<p class="path">${esc(r.source)}</p>`).join('')}</details>
   <div id="migrationMembers"></div><p id="migrationStatus" role="status"></p>`,
   `<button id="migrationCancel">返回预览</button><label><input type="checkbox" id="migrationConsent"> 我已核对原件去向及恢复条件</label><button class="accent" id="migrationConfirm" disabled>${moving?'确认移动':'确认校验后移除原件'} ${plan.videos} 个视频</button>`);
  const panel=$('migrationMembers'),submit=$('migrationConfirm'),consent=$('migrationConsent');
  $('migrationImpact').focus({preventScroll:true});$('toolBody').scrollTop=0;toolDialog.scrollTop=0;$('migrationCancel').onclick=()=>toolDialog.close();
  consent.onchange=()=>submit.disabled=!consent.checked;
  function list(data,start){
   if(!panel.isConnected)return;
   panel.innerHTML=data.items.map(i=>`<p class="path">${esc(i.source)} → ${esc(i.destination)}</p>`).join('')+
    `<div class="row"><button ${start?'':'disabled'}>上一页</button><span>${start+1}–${start+data.items.length} / ${data.total}</span><button ${start+data.items.length<data.total?'':'disabled'}>下一页</button></div>`;
   panel.querySelectorAll('button').forEach((btn,i)=>btn.onclick=async()=>{btn.disabled=true;try{const offset=start+(i?50:-50);list(await post('migration-page',{id:plan.id,offset}),offset)}catch(e){if(panel.isConnected)$('migrationStatus').textContent=e.message;btn.disabled=false}});
  }
  list(plan,0);
  submit.onclick=async()=>{
   if(!consent.checked||submit.disabled)return;
   submit.disabled=true;consent.disabled=true;
   try{const receipt=await post('migration-approve',{id:plan.id,digest:plan.digest,confirmed:true});
    if(panel.isConnected){toolDialog.close();managerDirty=false;await diskGo('organization-task',receipt.job)}
   }
   catch(error){if(panel.isConnected){$('migrationStatus').textContent=error.message;consent.checked=false;consent.disabled=false}}
  };
 }
 function bindCorrections(scope,after){
  for(const form of scope.querySelectorAll('form[data-relative][data-device]')){
   form.onsubmit=async event=>{event.preventDefault();try{
    const part=form.elements.part.value;
    await post('correct',{...form.dataset,code:form.elements.code.value.trim(),part:part?Number(part):null,fields:Object.fromEntries(['actor','title','year','edition'].filter(k=>form.elements[k].value.trim()).map(k=>[k,form.elements[k].value.trim()]))});
    toast('已保存归档建议');form.querySelector('button').disabled=true;if(after)await after()
   }catch(error){toast(error.message)}};
  }
 }
 async function inspect(restore=false){
  const savedScroll=window.scrollY;
  clear();const run=serial,epoch=managerRouteEpoch,params=fields(),out=$('archivePreview');
  const current=()=>run===serial&&epoch===managerRouteEpoch&&out.isConnected;
  try{
   out.innerHTML='<p role="status">正在读取盘点…</p><button id="archiveCancel">取消试算</button>';
   $('archiveCancel').onclick=clear;
   const {id}=await post('inspect',params);
   if(!current()){await post('cancel',{id});return}
   requestId=id;
   let pageRequest=0;
   const viewKey='archive-page-'+params.device+'-'+params.target;
   const previous=JSON.parse(sessionStorage.getItem(viewKey)||'{}');
   async function page(state='all',offset=0,category=''){
    const sequence=++pageRequest;
    const data=await post('page',{id,state,offset,category});if(!current()||sequence!==pageRequest)return;
    if(data.state==='error')throw Error(data.message);
    if(data.state==='running'){
     out.querySelector('[role=status]').textContent=data.phase+' · '+data.processed+' 项';
     await new Promise(resolve=>setTimeout(resolve,250));if(current())return page(state,offset,category);return;
    }
    if(offset>=data.matched&&offset>0)return page(state,Math.max(0,Math.floor((data.matched-1)/50)*50),category);
    sessionStorage.setItem(viewKey,JSON.stringify({state,offset,category}));
    preview={...params,digest:data.digest};
    const copying=$('archiveMode').value==='copy';
    out.innerHTML=batchSummary({...data.migration,count:copying?(data.batch?.count??data.eligible):data.migration.count},data.digest)+`<p>本批 ${copying?(data.batch?.count??data.eligible):data.migration.count} 个视频${!copying&&deferred.length?' · 已排除 '+deferred.length+' 项':''}</p><p>可处理 ${data.totals.ready} · 待确认 ${data.totals.review} · 已归档 ${data.totals.archived} · 已有任务 ${data.totals.working}</p><p>${data.review?'先按下方原因核对异常，或仅选择已就绪作品。':copying?'启用后将持续复制此来源中的合格文件，原件留在原目录。':'核对本批清单后确认迁移。'}</p><div class="archiveActions"><button id="archiveMigration" class="accent" ${copying?'hidden':''} ${data.migration.count?'':'disabled'}>核对本批迁移清单</button>
      <button id="archiveEnable" class="accent" ${copying?'':'hidden'} ${(data.batch?(data.batch.count>0||!data.eligible)&&data.batch.space.sufficient:data.space.sufficient)?'':'disabled'}>启用自动复制（保留原件）</button></div><div id="archiveMigrationDetails"></div>`+(copying||data.migration.operation==='copy'?space(data.batch?.count?data.batch.space:data.space):`<p>同盘移动，本批 ${data.migration.count} 个视频，保留一份文件。目标盘可用 ${format(data.space.free)}。</p>`)+(data.batch&&(copying||data.migration.operation==='copy')?`<p>按当前空间，本批可复制 ${data.batch.count} 个视频及附件，预计写入 ${format(data.batch.space.required)}。全部可处理文件共 ${format(data.space.required)}。</p>`:'')+`<p>${data.eligible} 个可自动归档 · ${data.review} 个待确认</p>
     <div class="row">${Object.entries(data.reasons).filter(([key])=>key!=='复制空间不足'||copying||data.migration.operation==='copy').map(([reason,n])=>`<button data-archive-reason="${esc(reason)}">${esc(reason)} · ${n}</button>`).join('')}${category?'<button id="allArchiveReasons">全部原因</button>':''}</div><label>查看文件<select id="archiveFilter">${Object.entries({all:'全部',...(copying&&data.batch?{batch:'本批可复制'}:{'migration-batch':'本批迁移'}),ready:'可处理',archived:'已归档',working:'已有任务','review-groups':'待确认 · 按作品'}).map(([key,name])=>`<option value="${key}" ${state===key?'selected':''}>${name}</option>`).join('')}</select></label>
     ${rows(data.items,params.device)}<div class="row"><button id="archivePrev" ${offset?'':'disabled'}>上一页</button><span>${data.matched?offset+1:0}–${offset+data.items.length} / ${data.matched}</span><button id="archiveNext" ${offset+50<data.matched?'':'disabled'}>下一页</button></div>
     <p>${copying?'规则将持续复制匹配的新文件。':'迁移仅处理本次确认的清单。'}</p>`;
    for(const b of out.querySelectorAll('[data-archive-reason]'))b.onclick=()=>page(b.dataset.archiveReason==='复制空间不足'?'ready':'review-groups',0,b.dataset.archiveReason);
    if($('allArchiveReasons'))$('allArchiveReasons').onclick=()=>page('review-groups',0);
    if(!copying){
     const toolbar=out.querySelector('.archiveActions');
     const pick=document.createElement('button'),resetPick=document.createElement('button');toolbar.append(pick,resetPick);
     const updatePick=()=>{pick.hidden=resetPick.hidden=chosen===null;pick.textContent='仅预览已选 '+(chosen?.size||0)+' 部';resetPick.textContent='解除已选范围'};
     pick.onclick=()=>inspect(true);resetPick.onclick=()=>{chosen=null;saveMoveDraft();inspect(true)};updatePick();
     for(const box of out.querySelectorAll('[data-select-work]'))box.onchange=()=>{
      chosen??=new Set();if(box.checked)chosen.add(box.dataset.selectWork);else chosen.delete(box.dataset.selectWork);
      saveMoveDraft();updatePick();$('archiveMigration').disabled=true;
     };
     if(JSON.stringify([...(chosen||[])].sort())!==JSON.stringify([...(params.options.only||[])].sort())||((chosen===null)!==(!params.options.only)))$('archiveMigration').disabled=true;
     for(const b of out.querySelectorAll('[data-defer-work]'))b.onclick=()=>{deferred=[...new Set([...deferred,b.dataset.deferWork])];saveMoveDraft();inspect(true)};
     if(deferred.length){const reset=document.createElement('button');reset.textContent='恢复本批暂缓的 '+deferred.length+' 项';toolbar.append(reset);reset.onclick=()=>{deferred=[];saveMoveDraft();inspect(true)}}
     for(const button of out.querySelectorAll('[data-compare]'))button.onclick=async()=>{
      const group=button.dataset.compare,panel=button.nextElementSibling;
      try{
       let all=[],result;
       do{result=await post('page',{id,group,offset:all.length});if(!current())return;all=all.concat(result.items)}while(all.length<result.matched);
       panel.innerHTML=all.map((x,i)=>`<article><strong class="path">${esc(x.relative)}</strong><p>${format(x.size)} · ${x.height?Number(x.height)+'p':'分辨率未知'} · ${x.attachments.length} 项附件</p><details><summary>修正此文件</summary>${correction(params.device,x)}</details>${all.length>1?`<button data-keep="${i}">本批只整理此版本</button>`:''}</article>`).join('')+'<button data-later>本批暂缓整组</button>';
       bindCorrections(panel,()=>inspect(true));
       panel.onclick=e=>{const choice=e.target.closest('[data-keep],[data-later]');if(!choice)return;deferred=[...new Set([...deferred,...all.filter((_,i)=>i!==Number(choice.dataset.keep??-1)).map(x=>x.relative)])];saveMoveDraft();inspect(true)};
      }catch(error){panel.textContent=error.message}
     };
    }
    bindCorrections(out,()=>inspect(true));
    async function changePage(nextState,nextOffset,nextCategory=''){
     if(out.inert)return;
     out.inert=true;out.setAttribute('aria-busy','true');
     try{await page(nextState,nextOffset,nextCategory)}
     catch(error){if(current())toast(error.message)}
     finally{out.inert=false;out.removeAttribute('aria-busy')}
    }
    $('archivePrev').onclick=()=>changePage(state,offset-50,category);
    $('archiveNext').onclick=()=>changePage(state,offset+50,category);
    $('archiveFilter').onchange=e=>changePage(e.target.value,0);
    $('archiveEnable').onclick=async event=>{
     const frozen=preview;
     openTool('确认自动复制规则',batchSummary({...data.migration,count:data.batch?.count??data.eligible},data.digest,true,true)+
      '<p>本批和此后符合规则的新增文件将复制到目标目录，原视频与原附件继续保留。可回此页暂停新增任务。</p>',
      '<button onclick="toolDialog.close()">返回预览</button><label><input id="archiveCopyConsent" type="checkbox"> 已核对复制范围与原件去向</label><button id="archiveConfirmCopy" class="accent" disabled>确认启用自动复制</button>');
     $('toolBody').scrollTop=0;toolDialog.scrollTop=0;
     $('archiveCopyConsent').onchange=e=>$('archiveConfirmCopy').disabled=!e.target.checked;
     $('archiveConfirmCopy').onclick=async e=>{
      const submit=e.currentTarget;if(!current()||preview!==frozen||submit.disabled||!$('archiveCopyConsent').checked)return;submit.disabled=true;
      try{await post('enable',{...frozen,confirmed:true});if(current()){toolDialog.close();sessionStorage.removeItem('archive-draft-'+$('archiveSource').selectedOptions[0].dataset.root);managerDirty=false;await render()}}
      catch(error){if(submit.isConnected){toast(error.message);submit.disabled=false}}
     };
    };
    $('archiveMigration').onclick=async event=>{
     const b=event.currentTarget;b.disabled=true;
     try{
      $('archiveMigrationDetails').innerHTML='<p role="status">正在逐文件核验本批视频和附件，大文件可能需要几分钟。完成后可核对清单。</p>';
      const plan=await post('migration-preview',preview);if(!current())return;
      const panel=$('archiveMigrationDetails');
      if(plan.blocked){
       panel.innerHTML=plan.blocked.map(x=>`<p class="path">${esc(x.source)} · ${esc(x.reason)}</p>`).join('')+
        '<button>本批暂缓这些文件组并重新预览</button>';
       panel.querySelector('button').onclick=()=>{deferred=[...new Set([...deferred,...plan.blocked.map(x=>x.relative)])];saveMoveDraft();inspect(true)};return;
      }
      panel.replaceChildren();
      await reviewMigration(plan,data.digest);
     }catch(error){if(current())$('archiveMigrationDetails').textContent=error.message}finally{b.disabled=false}
    };
   }
   await page(previous.state||'all',previous.offset||0,previous.category||'');if(current()&&out.children.length){
    out.focus({preventScroll:true});
    if(restore===true)window.scrollTo(0,savedScroll);
    else{
     const header=out.closest('.managerView')?.querySelector('.managerHeader');
     if(header)out.style.setProperty('--archive-header-height',header.getBoundingClientRect().height+'px');
     out.scrollIntoView({block:'start'});
    }
   }
  }catch(error){if(current()){out.innerHTML=`<p role="status">${esc(error.message)}</p><button>重新预览</button>`;out.querySelector('button').onclick=inspect}}
 }
 async function pause(button){
  const epoch=managerRouteEpoch;button.disabled=true;
  try{await post('pause',{device:button.dataset.device});if(epoch===managerRouteEpoch)await render()}
  catch(error){button.disabled=false;toast(error.message)}
 }
 return {render,pause};
})();
