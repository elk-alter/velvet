/* Registered disk rules always start with a read-only preview. */
window.AutoArchiveView = (() => {
 const endpoint='/api/organization/auto-archive';
 let preview=null, requestId='', serial=0;
 const layouts={ 'jp-actor-film':'日本电影 · 演员 / 番号','jp-film':'日本电影 · 番号与片名',code:'仅番号', 'actor-code':'演员 / 番号','film-version':'电影 · 片名与版本', 'series-episode':'剧集 · 季与集','series-number':'剧集 · 仅集号', original:'保留来源目录与原名',custom:'自定义命名'};
 const post=(action,payload)=>api(endpoint+'/'+action,payload);
 function fields(){
  const layout=$('archiveLayout').value;
  const options={directory:$('archiveDirectory').value.trim(),reserve:Math.round(Number($('archiveReserve').value)*1024**3),padding:Number($('archivePadding').value)};
  if(layout==='custom')Object.assign(options,{folder:$('archiveFolder').value,filename:$('archiveFilename').value});
  return {device:$('archiveSource').value,target:$('archiveTarget').value,layout,options};
 }
 function cancel(){serial++;if(requestId){post('cancel',{id:requestId}).catch(()=>{});requestId=''}}
 function format(bytes){return bytes==null?'未知':(bytes<0?'−':'')+diskBytes(Math.abs(bytes))}
 function space(s){
  if(!s)return '';
  return `<section class="diskScope"><h3>目标盘空间试算</h3><dl class="diskFileFacts">${[['本批预计新增',s.required],['当前可用',s.free],['其他任务待写',s.pending],['归档后预计可用',s.remaining]].map(([k,v])=>`<dt>${k}</dt><dd>${format(v)}</dd>`).join('')}</dl><p role="status">${s.sufficient?'空间充足':s.shortfall==null?'空间未知，请重连目标盘':'还差 '+format(s.shortfall)+'，可缩小范围或更换目标'} · 安全余量 ${format(s.reserve)}</p>
  <details><summary>查看估算明细</summary><p>视频 ${format(s.video_bytes)} · 专属附件 ${format(s.companions_bytes)} · NFO ${format(s.metadata_bytes)} · 缓存图片 ${format(s.image_bytes)}</p><small>测量于 ${esc(new Date(s.measured*1000).toLocaleTimeString())}，后续补图在写入时再次核对。</small></details></section>`;
 }
 function clear(){cancel();preview=null;$('archivePreview').replaceChildren();managerDirty=true}
 function correction(device,item){
  return `<form class="diskForm" data-device="${esc(device)}" data-relative="${esc(item.relative)}">
    <strong>${esc(item.relative)}</strong><p>${esc(item.reason)}</p>
    <label>作品番号（如有）<input name="code" maxlength="80"></label><label>分段序号（可选）<input name="part" type="number" min="1" max="999"></label>
    <label>归档演员（可选）<input name="actor" maxlength="200"></label><label>日文原题<input name="title" maxlength="200"></label><label>上映年份<input name="year" inputmode="numeric" pattern="[1-9][0-9]{3}" maxlength="4"></label><label>版本（可选）<input name="edition" maxlength="200" placeholder="劇場版、修復版…"></label><button type="submit">保存归档建议</button></form>`;
 }
 function rows(items,device){
  return items.map(item=>`<article class="diskFile"><div><strong>${esc(item.relative)}</strong><p class="path">${esc(item.destination)}</p>${item.reason?`<details><summary>${esc(item.reason)}</summary>${correction(device,item)}</details>`:''}${item.retained?.length?`<small>保留原位（共享附件或原 NFO）：${item.retained.map(esc).join("、")}</small>`:""}${item.photos?.length?`<details><summary>配套写真 · ${item.photos.length} 张</summary>${item.photos.map(p=>`<p class="path">${esc(p.name)} → ${esc(p.destination)}</p>`).join('')}</details>`:''}${item.attachments?.length?`<small>附件：${item.attachments.map(esc).join('、')}</small>`:''}</div></article>`).join('');
 }
 async function render(){
  const [storage,status]=await Promise.all([managerGet('/api/storage'),managerGet(endpoint)]);
  if(!status.available)return renderManagerShell('自动归档','<p>请从 Windows 本机实例配置归档规则。此服务器以只读方式挂载媒体。</p>');
  const labels=new Map(storage.devices.map(d=>[d.id,d.alias]));
  const rules=status.rules.map(rule=>`<article class="diskScope"><h3>${esc(labels.get(rule.device)||rule.device)} · ${rule.enabled?'已启用':'已暂停'}</h3>
   <p class="path">${esc(rule.target)}</p>${rule.space?space(rule.space):''}<p>${Number(rule.eligible)} 个可归档 · ${Number(rule.review)} 个待确认</p>
   ${rule.message?`<p role="status">${esc(rule.message)}</p>`:''}
   ${rule.enabled?`<button data-device="${esc(rule.device)}" onclick="AutoArchiveView.pause(this)">暂停新增任务</button>`:''}
   ${rule.items.length?`<details><summary>处理待确认文件</summary>${rule.items.map(item=>correction(rule.device,item)).join('')}</details>`:''}</article>`).join('');
  const jobs=status.jobs.map(j=>`<article class="diskFile"><div><strong>${esc(j.relative)}</strong><p>${esc(j.state==='done'&&!j.exported?'视频完成，待导出资料':diskState(j.state||'queued'))}</p></div>${j.job?`<button data-id="${esc(j.job)}" onclick="diskGo('organization-task',this.dataset.id)">任务详情</button>`:''}</article>`).join('');
  cancel();preview=null;
  renderManagerShell('自动归档',`<p>选择已经盘点的来源和独立目标目录。预览后可启用自动复制，或为本批文件单独确认迁移。</p>
   <section class="diskScope"><div id="archiveFields" class="advancedGrid">
   <label>来源目录<select id="archiveSource">${storage.devices.map(d=>`<option value="${esc(d.id)}">${esc(d.alias)} · ${esc(d.root)}</option>`).join('')}</select></label>
   <label>目标目录<input id="archiveTarget" placeholder="选择现有目录"></label><button id="archivePick">选择目标目录</button>
   <label>命名方式<select id="archiveLayout">${Object.entries(layouts).map(([id,label])=>`<option value="${id}">${label}</option>`).join('')}</select></label>
   <p id="archiveFilmHint">一部作品一个目录，例如 花野凪 / DEMO-123 / DEMO-123 - CD02.mkv。按演员归档时使用首位署名，可在待确认项修正。写真集保留相册目录，字幕与视频同名。</p><div id="archiveTemplate"><label>相对目录模板<input id="archiveFolder" value="{code}"></label><label>文件名模板<input id="archiveFilename" value="{code}[ - {title}][ - {part}]"></label><label>插入文件名字段<select id="archiveToken"><option value="">选择字段</option>${['code','title','year','actor','studio','original','part','edition','resolution','codec','series','season','episode'].map(v=>`<option>{${v}}</option>`).join('')}</select></label></div>
   <label>限定来源子目录<input id="archiveDirectory" placeholder="留空表示整个盘点位置"></label><label>最低保留空间（GiB）<input id="archiveReserve" type="number" value="0" min="0" step="0.1"></label>
   <label>序号位数<select id="archivePadding"><option value="2">02</option><option value="1">2</option><option value="3">002</option></select></label></div>
   <button id="archiveInspect" class="accent" ${storage.devices.length?'':'disabled'}>预览自动归档</button>
   <div id="archivePreview" aria-live="polite"></div></section>${rules}${jobs?`<h3>最近归档任务</h3>${jobs}`:''}
   ${(status.migrations||[]).map(m=>`<article class="diskFile"><div><strong>${m.operation==='copy'?'跨盘迁移':'同盘迁移'}</strong><p>${esc(({approved:'已批准',processing:'处理中',review:'需复核',restored:'恢复后需重新预览',done:'已完成'})[m.state]||m.state)} ${esc(m.message)}</p>${m.free_after!=null?`<p>源卷可用空间变化 ${format(m.free_after-m.free_before)}</p>`:''}</div>${m.state==='review'?`<button data-migration-retry="${esc(m.draft)}">重新校验本批</button>`:''}${m.job?`<button onclick="diskGo('organization-task','${esc(m.job)}')">任务详情</button>`:''}</article>`).join('')}
   <button id="archiveRefresh">刷新状态</button>`);
  function loadRule(){
   const rule=status.rules.find(r=>r.device===$('archiveSource').value);
   let draft={};try{draft=JSON.parse(sessionStorage.getItem('archive-draft-'+$('archiveSource').value)||'{}')}catch{}
   const active=draft.layout?draft:(rule||{}),options=active.options||{};
   $('archiveTarget').value=active.target||'';$('archiveLayout').value=active.layout||'jp-actor-film';
   $('archiveFolder').value=options.folder||'{code}';$('archiveFilename').value=options.filename||'{code}[ - {title}][ - {part}]';
   $('archiveReserve').value=(options.reserve||0)/1024**3;$('archivePadding').value=options.padding||2;$('archiveDirectory').value=options.directory||'';
   $('archiveFilmHint').hidden=!['jp-film','jp-actor-film'].includes($('archiveLayout').value);
   $('archiveTemplate').hidden=$('archiveLayout').value!=='custom';
  }
  loadRule();$('archiveSource').addEventListener('change',loadRule);
  $('archiveFields').addEventListener('input',event=>{
   clear();if(event.target.id==='archiveSource')return;
   $('archiveFilmHint').hidden=!['jp-film','jp-actor-film'].includes($('archiveLayout').value);
   $('archiveTemplate').hidden=$('archiveLayout').value!=='custom';
   if(event.target.id==='archiveToken'&&event.target.value){$('archiveFilename').value+=event.target.value;event.target.value=''}
   sessionStorage.setItem('archive-draft-'+$('archiveSource').value,JSON.stringify(fields()));
  });
  $('archivePick').onclick=()=>{const epoch=managerRouteEpoch;DirectoryPicker.open({title:'选择归档目标',select:path=>{
   if(epoch===managerRouteEpoch){$('archiveTarget').value=path;$('archiveTarget').dispatchEvent(new Event('input',{bubbles:true}))}
  }})};
  $('archiveInspect').onclick=inspect;
  $('archiveRefresh').onclick=()=>goManage('auto-archive',{});
  document.querySelectorAll('[data-migration-retry]').forEach(button=>button.onclick=async()=>{
   try{await post('migration-retry',{id:button.dataset.migrationRetry,confirmed:true});await render()}catch(error){toast(error.message)}
  });
  bindCorrections(document);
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
 async function inspect(){
  clear();const run=serial,epoch=managerRouteEpoch,params=fields(),out=$('archivePreview');
  const current=()=>run===serial&&epoch===managerRouteEpoch&&out.isConnected;
  try{
   out.innerHTML='<p role="status">正在读取盘点…</p><button id="archiveCancel">取消试算</button>';
   $('archiveCancel').onclick=clear;
   const {id}=await post('inspect',params);
   if(!current()){await post('cancel',{id});return}
   requestId=id;
   let pageRequest=0;
   async function page(state='all',offset=0){
    const sequence=++pageRequest;
    const data=await post('page',{id,state,offset});if(!current()||sequence!==pageRequest)return;
    if(data.state==='error')throw Error(data.message);
    if(data.state==='running'){
     out.querySelector('[role=status]').textContent=data.phase+' · '+data.processed+' 项';
     await new Promise(resolve=>setTimeout(resolve,250));if(current())return page(state,offset);return;
    }
    preview={...params,digest:data.digest};
    out.innerHTML=space(data.space)+`<p>${data.eligible} 个可自动归档 · ${data.review} 个待确认</p>
     <label>查看文件<select id="archiveFilter">${Object.entries({all:'全部',ready:'将处理',archived:'已归档',working:'已有任务',review:'待确认'}).map(([key,name])=>`<option value="${key}" ${state===key?'selected':''}>${name}</option>`).join('')}</select></label>
     ${rows(data.items,params.device)}<div class="row"><button id="archivePrev" ${offset?'':'disabled'}>上一页</button><span>${data.matched?offset+1:0}–${offset+data.items.length} / ${data.matched}</span><button id="archiveNext" ${offset+50<data.matched?'':'disabled'}>下一页</button></div>
     <p>自动复制适用于本次及以后符合规则的新文件。迁移只处理本次确认的清单。</p>
     <button id="archiveEnable" class="accent" ${data.space.sufficient?'':'disabled'}>启用规则并自动复制到片库</button>
     <button id="archiveMigration" ${data.eligible?'':'disabled'}>预览本批迁移</button><div id="archiveMigrationDetails"></div>`;
    bindCorrections(out,inspect);
    $('archivePrev').onclick=()=>page(state,offset-50).catch(e=>toast(e.message));
    $('archiveNext').onclick=()=>page(state,offset+50).catch(e=>toast(e.message));
    $('archiveFilter').onchange=e=>page(e.target.value,0).catch(e=>toast(e.message));
    $('archiveEnable').onclick=async event=>{
     const b=event.currentTarget;b.disabled=true;
     try{await post('enable',{...preview,confirmed:true});sessionStorage.removeItem('archive-draft-'+params.device);if(current()){managerDirty=false;await render()}}
     catch(error){toast(error.message);b.disabled=false}
    };
    $('archiveMigration').onclick=async event=>{
     const b=event.currentTarget;b.disabled=true;
     try{
      const plan=await post('migration-preview',preview);if(!current())return;
      const panel=$('archiveMigrationDetails');
      async function list(data,start){
       if(!current()||!panel.isConnected)return;
       panel.innerHTML=`<h3>${plan.operation==='copy'?'跨盘复制并核验后永久移除清单原件':'同盘移动，保留一份文件'}</h3><p>本批 ${plan.total} 项 · 源卷预计释放 ${format(plan.source_bytes)}</p>
        ${data.items.map(i=>`<p class="path">${esc(i.source)} → ${esc(i.destination)}</p>`).join('')}
        <div class="row"><button id="migrationPrev" ${start?'':'disabled'}>上一页</button><button id="migrationNext" ${start+50<plan.total?'':'disabled'}>下一页</button></div>
        ${plan.retained?.length?`<details><summary>保留原位的 ${plan.retained.length} 项</summary>${plan.retained.map(r=>`<p class="path">${esc(r.source)}</p>`).join('')}</details>`:''}
        <p>共享附件保留原位。原 NFO 保留原位，目标另导出 NFO。</p><button id="migrationConfirm">确认迁移这批文件</button>`;
       const turn=async n=>list(await post('migration-page',{id:plan.id,offset:n}),n);
       $('migrationNext').onclick=()=>turn(start+50).catch(e=>toast(e.message));$('migrationPrev').onclick=()=>turn(start-50).catch(e=>toast(e.message));
       $('migrationConfirm').onclick=async e=>{
        const confirm=e.currentTarget;confirm.disabled=true;
        try{await post('migration-approve',{id:plan.id,digest:plan.digest,confirmed:true});if(current()){managerDirty=false;await render()}}
        catch(error){toast(error.message);confirm.disabled=false}
       };
      }
      await list(plan,0);
     }catch(error){toast(error.message)}finally{b.disabled=false}
    };
   }
   await page();
  }catch(error){if(current())out.textContent=error.message}
 }
 async function pause(button){
  const epoch=managerRouteEpoch;button.disabled=true;
  try{await post('pause',{device:button.dataset.device});if(epoch===managerRouteEpoch)await render()}
  catch(error){button.disabled=false;toast(error.message)}
 }
 return {render,pause};
})();
