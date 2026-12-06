/* Physical-file reading and navigation stay separate from movie identity/editing. */
window.DiskFileView=(()=>{
 const states={identity_unverified:['当前属性一致，设备身份尚未记录','这里只读取已有索引与当前属性；登记盘点位置后可核对稳定卷身份。'],current:['文件属性与快照一致','尚未重新校验完整内容。整理执行前仍会核对完整哈希。'],changed:['文件已变化','大小或修改时间与盘点不同，请重新盘点后制定计划。'],missing:['文件不在原位置','设备在线，但原路径已找不到文件。请重新盘点核对。'],offline:['离线快照','连接原设备后重新打开；不会将离线视为删除。'],directory_changed:['目录身份不一致','当前目录不是登记时的目录，请重连原目录或独立登记新位置，旧快照保留。'],device_changed:['设备身份不一致','当前挂载卷与登记卷不同，请连接原设备或使用重新映射流程。'],permission_denied:['没有读取权限','检查此目录和文件的系统权限后重试。'],linked_or_unsafe:['路径需要人工核对','发现链接或不安全路径；不会从这里执行文件操作。'],unavailable:['暂时无法读取文件属性','保留原快照，请检查设备与系统错误后重试。']};
 const date=seconds=>seconds?new Date(seconds*1000).toLocaleString():'未记录';
 const facts=items=>`<dl class="diskFileFacts">${items.map(([key,value])=>`<dt>${esc(key)}</dt><dd>${value}</dd>`).join('')}</dl>`;
 const text=value=>esc(value??'未记录');
 function remember(){managerNavigationState.diskFileReturn={params:{...managerNavigationState.params},scroll:window.scrollY||0,focus:document.activeElement?.id||''}}
 function open(button){remember();return goManage('storage-file',{...managerNavigationState.params,file:button.dataset.ordinal})}
 async function fromVideo(id){if(detail.open&&detailHasChanges()&&!await allowManagementLeave(true))return false;managerNavigationState.diskFileReturn=null;if(detail.open){saveProgress(false);$('player').pause();detail.close()}return goManage('storage-video',{source:id})}
 function back(){const saved=managerNavigationState.diskFileReturn||history.state?.diskFileReturn;if(saved)return goManage('storage-files',saved.params,{restorePosition:saved});const params=managerNavigationState.params;if(params.video)return goManage('storage-video',{source:params.video});const restored={...params};delete restored.file;delete restored.resource_offset;return goManage('storage-files',restored)}
 async function file(params){
  const endpoint=params.location?'/api/storage/indexed-file?'+new URLSearchParams({id:params.video,location:params.location,resource_offset:params.resource_offset||0}):'/api/storage/file?'+new URLSearchParams({snapshot:params.snapshot||'',ordinal:params.file||'0',resource_offset:params.resource_offset||0});
  const response=await managerFetch(endpoint),data=await response.json();
  if(!response.ok)return renderManagerShell('文件详情暂不可用',`<p role="status">${esc(data.error||'无法读取此条目')}</p><button onclick="DiskFileView.back()">返回原文件列表</button><button onclick="goManage('storage')">检查盘点位置</button>`);
  const state=states[data.status]||states.unavailable,meta=data.metadata,binding=data.binding,resources=data.resources;
  const sourceNames={filename:'文件名 / 目录',nfo:'本地NFO',online:'在线资料',amane:'刮削资料'};
  const candidates=meta.candidates||{},annotation=data.annotation||{};
  const controls=`<div class="row diskFileActions"><button onclick="DiskFileView.back()">← 返回${params.video?'物理位置':'文件列表'}</button>${binding?.video_id?`<button onclick="openVideo(${Number(binding.video_id)},true)">打开视频详情</button><button onclick="DiskFileView.fromVideo(${Number(binding.video_id)})">查看全部物理位置</button>`:''}<button onclick="retryManagerPage()">重新核对属性</button></div>`;
  const relationship=binding?.video_id?`<strong>${text(binding.title)}</strong><p>已入库 · ${binding.manual?'人工确认关系':'推断关系'}${binding.part_no?' · 第 '+Number(binding.part_no)+' 段':''}</p><p class="muted">版本 / 分段关系属于片库；目录合集建议单独显示，不会在这里改写。</p>`:binding?.asset_id?'<p>已登记稳定资产，尚未关联片库作品。</p>':'<p>尚未关联片库作品。查看文件不会自动创建影片卡片。</p>';
  const resourceRows=resources.items.map(item=>`<article class="diskFile"><div><strong>${text(item.name)}</strong><p>${text(item.kind||item.role||'资源')} · ${item.shared?'共享资源，默认保留原位':'需按明确归属审阅'}${item.size!==undefined?' · '+diskBytes(item.size):''}</p></div></article>`).join('');
  const pager=`<div class="diskPager"><span>${resources.total?resources.offset+1:0}–${Math.min(resources.offset+resources.limit,resources.total)} / ${resources.total} 个资源</span><button data-offset="${Math.max(0,resources.offset-resources.limit)}" ${resources.offset?'':'disabled'} onclick="DiskFileView.resources(this)">上一页</button><button data-offset="${resources.offset+resources.limit}" ${resources.offset+resources.limit<resources.total?'':'disabled'} onclick="DiskFileView.resources(this)">下一页</button></div>`;
  renderManagerShell('物理文件详情',controls+`<section class="diskFileHero"><small class="diskEyebrow">${esc(data.device.alias)} · 物理文件</small><h3>${text(annotation.title||meta.title||data.relative_path)}</h3><p class="path">${esc(data.relative_path)}</p><div class="diskFileStatus" role="status"><strong>${esc(state[0])}</strong><p>${esc(state[1])}</p></div></section><div class="diskDetailColumns"><section class="settingsSection"><h3>文件与盘点</h3>${facts([['位置',text(data.device.alias)],['相对路径',text(data.relative_path)],['完整路径',`<span class="path">${esc(data.path)}</span>`],['记录大小',diskBytes(data.size)],['修改时间',date(data.mtime_ns/1e9)],['记录依据',data.source_type==='index'?'已有片库索引，未进行盘点':'固定盘点快照'],['盘点时间',date(data.snapshot_created)],['当前大小',data.current?diskBytes(data.current.size):'当前不可读'],['画面 / 编码',text([meta.width&&meta.height?meta.width+' × '+meta.height:'画质待解析',meta.codec].filter(Boolean).join(' · '))]])}</section><section class="settingsSection"><h3>所属作品与关系</h3>${relationship}<h4>目录合集 / 分集建议</h4><p>${text(annotation.collection||meta.relationship?.collection||'暂无目录合集建议')}${(annotation.number||meta.relationship?.number)?' · 第 '+Number(annotation.number||meta.relationship.number)+' 项':''}</p><p class="muted">${meta.relationship?.manual_required?'归属仍需人工确认':'只读整理建议，不等同已入库关系'}</p></section></div><section class="settingsSection"><h3>名称与识别依据</h3>${facts([['资料来源',text(sourceNames[meta.source]||meta.source)],['文件名候选',text(candidates.filename)],['目录名称候选',text(candidates.directory)],['已有编号',text(meta.code)],['整理名称建议',text(annotation.title||'未手工修正')],['锁定字段',text(Array.isArray(meta.locked_fields)?meta.locked_fields.join('、'):meta.locked_fields||'无')]])}<p class="muted">名称建议、片库字段锁和作品关系分别保存；自动建议不会覆盖人工锁。</p></section><section class="settingsSection"><h3>伴随资源</h3><p class="muted">以下为快照或已有绑定记录；共享资源不会自动跟随整理。</p>${pager}<div class="diskFileList">${resourceRows||'<p>此快照未记录伴随资源。</p>'}</div></section><details class="settingsSection"><summary>校验与稳定标识</summary>${facts([['历史SHA-256',`<span class="path">${text(data.historical_sha256||'未计算')}</span>`],['历史校验时间',date(meta.hash_verified_at)],['完整内容现场校验','未进行'],['资产标识',text(binding?.asset_id)],['作品 / 版本标识',`<span class="path">${text(binding?.movie_key)} / ${text(binding?.version_key)}</span>`]])}</details>`);
 }
 function resources(button){return goManage('storage-file',{...managerNavigationState.params,resource_offset:Number(button.dataset.offset)})}
 async function locations(params){const data=await managerGet('/api/storage/video?'+new URLSearchParams({id:params.source,offset:params.offset||0}));renderManagerShell('视频的物理位置',`<div class="row"><button onclick="DiskFileView.backToMovie(${Number(data.video.id)})">返回视频详情</button></div>`+diskIntro('作品文件与副本',data.video.title,'这里列出这一个分段或版本文件的物理位置。其它版本、分段及目录合集仍由片库关系管理。')+`<div class="diskFileList">${data.items.map(item=>`<article class="diskFile"><div><strong>${item.preferred?'默认播放位置':'其它位置'}</strong><p class="path">${esc(item.path)}</p><small>${item.inventory?esc(item.inventory.alias)+' · '+(item.inventory.online?'设备在线':'离线快照'):'尚未盘点 · 可查看已有索引与当前属性'}</small></div><button data-location="${esc(item.id)}" data-video="${data.video.id}" onclick="DiskFileView.locate(this)">查看文件</button></article>`).join('')}</div>`+diskPagination('storage-video',params.source,data)+`<p class="muted">历史绑定或已验证时间不代表此刻仍可播放；文件详情会核对当前设备和属性。</p><button onclick="DiskFileView.findCopies(this,${Number(data.video.id)})">查找相同文件</button> <button onclick="goManage('storage')">管理盘点位置</button><div id="diskRelinkResults" aria-live="polite"></div>`)}
 async function findCopies(button,id){
  const out=$('diskRelinkResults'),epoch=managerRouteEpoch;
  button.disabled=true;
  out.textContent='正在核对盘点记录与设备…';
  try{
   const data=await managerGet('/api/storage/relink?id='+id);
   if(epoch!==managerRouteEpoch)return;
   out.replaceChildren();
   if(!data.items.length){
    out.textContent=data.verified_source?'未找到在线且可关联的相同文件。请确认新目录已加入媒体库，并完成带完整哈希的盘点。':'原条目缺少完整哈希。请在原盘在线时对原目录执行完整哈希盘点。';
   }
   for(const item of data.items){
    const row=document.createElement('article');
    row.className='diskFile';
    row.innerHTML=`<div><strong>${esc(item.alias)}</strong><p class="path">${esc(item.relative)}</p></div><button></button>`;
    const action=row.querySelector('button');
    action.textContent=data.primary_online?(item.linked?'已关联':'关联副本'):'恢复到此位置';
    action.disabled=data.primary_online&&item.linked;
    action.onclick=async()=>{
     const controls=[...out.querySelectorAll('button')].filter(control=>!control.disabled);
     const label=action.textContent;
     controls.forEach(control=>control.disabled=true);
     button.disabled=true;
     action.textContent='正在核验完整哈希…';
     try{
      const result=await api('/api/storage/relink',{id,snapshot:item.snapshot,relative:item.relative});
      if(epoch!==managerRouteEpoch)return;
      toast(result.state==='restored'?'已恢复播放位置':'已关联副本');
      await goManage('storage-video',{source:id});
     }catch(error){if(epoch===managerRouteEpoch){
      toast(error.message);action.textContent=label;button.disabled=false;
      controls.forEach(control=>control.disabled=false);
     }}
    };
    out.append(row);
   }
  }catch(error){if(epoch===managerRouteEpoch)out.textContent=error.message}
  finally{button.disabled=false}
 }
 async function locate(button){const epoch=managerRouteEpoch;try{const response=await managerFetch('/api/storage/locate?'+new URLSearchParams({id:button.dataset.video,location:button.dataset.location})),result=await response.json();if(!response.ok)throw Error(result.error||'无法定位此文件');if(epoch!==managerRouteEpoch)return;managerNavigationState.diskFileReturn=null;return goManage('storage-file',result.indexed?{video:result.video_id,location:result.location}:{source:result.criteria.device,search:result.criteria.search,snapshot:result.snapshot,file:result.ordinal,video:button.dataset.video})}catch(error){if(error.name!=='AbortError')toast(error.message)}}
 async function backToMovie(id){await exitManager();return openVideo(id,true)}
 return {open,fromVideo,back,file,locations,resources,findCopies,locate,backToMovie};
})();
