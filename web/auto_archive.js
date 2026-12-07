/* Registered disk rules always start with a read-only preview. */
window.AutoArchiveView = (() => {
 const endpoint='/api/organization/auto-archive';
 let preview=null;
 const post=(action,payload)=>api(endpoint+'/'+action,payload);
 const fields=()=>({device:$('archiveSource').value,target:$('archiveTarget').value,layout:$('archiveLayout').value});
 function clear(){preview=null;$('archivePreview').replaceChildren();managerDirty=true}
 function rows(items){
  return items.map(item=>`<article class="diskFile"><div><strong>${esc(item.relative)}</strong><p class="path">${esc(item.reason||item.destination)}</p></div></article>`).join('');
 }
 async function render(){
  const [storage,status]=await Promise.all([managerGet('/api/storage'),managerGet(endpoint)]);
  if(!status.available)return renderManagerShell('自动归档','<p>请从 Windows 本机实例配置归档规则。此服务器以只读方式挂载媒体。</p>');
  const labels=new Map(storage.devices.map(d=>[d.id,d.alias]));
  const rules=status.rules.map(rule=>`<article class="diskScope"><h3>${esc(labels.get(rule.device)||rule.device)} · ${rule.enabled?'已启用':'已暂停'}</h3>
   <p class="path">${esc(rule.target)}</p><p>${Number(rule.eligible)} 个可归档 · ${Number(rule.review)} 个待确认</p>
   ${rule.message?`<p role="status">${esc(rule.message)}</p>`:''}
   ${rule.enabled?`<button data-device="${esc(rule.device)}" onclick="AutoArchiveView.pause(this)">暂停新增任务</button>`:''}
   ${rule.items.length?`<details><summary>处理待确认文件</summary>${rule.items.map(item=>`<form class="diskForm" data-device="${esc(rule.device)}" data-relative="${esc(item.relative)}">
    <strong>${esc(item.relative)}</strong><p>${esc(item.reason)}</p>
    <label>作品编号<input name="code" required maxlength="80"></label><label>分段序号（可选）<input name="part" type="number" min="1" max="999"></label>
    <button type="submit">保存归档建议</button></form>`).join('')}</details>`:''}</article>`).join('');
  const jobs=status.jobs.map(j=>`<article class="diskFile"><div><strong>${esc(j.relative)}</strong><p>${esc(j.state==='done'&&!j.exported?'视频完成，待导出资料':diskState(j.state||'queued'))}</p></div>${j.job?`<button data-id="${esc(j.job)}" onclick="diskGo('organization-task',this.dataset.id)">任务详情</button>`:''}</article>`).join('');
  preview=null;
  renderManagerShell('自动归档',`<p>选择已经盘点的来源和独立目标目录。启用后，Velvet 会定期检查新文件，校验副本并加入片库。原文件留在原处。</p>
   <section class="diskScope"><div id="archiveFields" class="advancedGrid">
   <label>来源目录<select id="archiveSource">${storage.devices.map(d=>`<option value="${esc(d.id)}">${esc(d.alias)} · ${esc(d.root)}</option>`).join('')}</select></label>
   <label>目标目录<input id="archiveTarget" placeholder="选择现有目录"></label><button id="archivePick">选择目标目录</button>
   <label>命名方式<select id="archiveLayout"><option value="code">作品编号 / 作品编号</option><option value="actor-code">演员 / 作品编号 / 作品编号</option></select></label></div>
   <button id="archiveInspect" class="accent" ${storage.devices.length?'':'disabled'}>预览自动归档</button>
   <div id="archivePreview" aria-live="polite"></div></section>${rules}${jobs?`<h3>最近归档任务</h3>${jobs}`:''}
   <button id="archiveRefresh">刷新状态</button>`);
  function loadRule(){
   const rule=status.rules.find(r=>r.device===$('archiveSource').value);
   $('archiveTarget').value=rule?.target||'';$('archiveLayout').value=rule?.layout||'code';
  }
  loadRule();$('archiveSource').addEventListener('change',loadRule);
  $('archiveFields').addEventListener('input',clear);
  $('archivePick').onclick=()=>{const epoch=managerRouteEpoch;DirectoryPicker.open({title:'选择归档目标',select:path=>{
   if(epoch===managerRouteEpoch){$('archiveTarget').value=path;clear()}
  }})};
  $('archiveInspect').onclick=inspect;
  $('archiveRefresh').onclick=()=>goManage('auto-archive',{});
  for(const form of document.querySelectorAll('form[data-relative][data-device]')){
   form.onsubmit=async event=>{event.preventDefault();try{
    const part=form.elements.part.value;
    await post('correct',{...form.dataset,code:form.elements.code.value.trim(),part:part?Number(part):null});
    toast('已保存，下一轮检查将使用新建议');form.querySelector('button').disabled=true
   }catch(error){toast(error.message)}};
  }
 }
 async function inspect(){
  const epoch=managerRouteEpoch,params=fields(),button=$('archiveInspect');button.disabled=true;
  try{
   const data=await post('preview',params);
   if(epoch!==managerRouteEpoch||JSON.stringify(params)!==JSON.stringify(fields()))return;
   preview={...params,digest:data.digest};
   $('archivePreview').innerHTML=`<p>${data.eligible} 个可自动归档 · ${diskBytes(data.bytes)} · ${data.review} 个待确认</p>
    ${rows(data.items.slice(0,20))}${data.items.length>20?'<p>显示前 20 项</p>':''}
    <button id="archiveEnable" class="accent">启用规则并自动复制到片库</button>`;
   $('archiveEnable').onclick=async event=>{
    if(!preview)return;event.target.disabled=true;
    try{await post('enable',{...preview,confirmed:true});if(epoch===managerRouteEpoch){managerDirty=false;await render()}}
    catch(error){if(epoch===managerRouteEpoch){clear();toast(error.message)}}
   }
  }catch(error){if(epoch===managerRouteEpoch){clear();$('archivePreview').textContent=error.message}}
  finally{if(epoch===managerRouteEpoch)button.disabled=false}
 }
 async function pause(button){
  const epoch=managerRouteEpoch;button.disabled=true;
  try{await post('pause',{device:button.dataset.device});if(epoch===managerRouteEpoch)await render()}
  catch(error){button.disabled=false;toast(error.message)}
 }
 return {render,pause};
})();
