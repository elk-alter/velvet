/* Bounded work navigation; paging never discards the editor or expands edit scope. */
window.MovieDetailView=(()=>{
 let current=null,epoch=0,controller=null,compareRequest;
 function cancelComparison(){compareRequest?.abort();compareRequest=null}
 function movie(data){
  const headers=[...data.versions.items];for(const pinned of [data.active_version,data.default_version])if(pinned&&!headers.some(v=>v.version_key===pinned.version_key))headers.push(pinned);
  const files=data.parts.items.map(part=>part.id===data.selected.id?data.selected:part);if(!files.some(p=>p.id===data.selected.id))files.push(data.selected);
  return {...data.selected,movie_key:data.movie_key,id:data.selected.id,version_key:data.default_version_key,favorite:data.favorite,mtime:data.mtime,_total_files:data.total_files,_edit_file_count:data.edit_file_count,_version_count:data.versions.total,_detail:data,
   _versions:headers.map(v=>({...v,_parts:v.version_key===data.active_version.version_key?files:[]}))};
 }
 function busy(value){for(const id of ['versionPicker','partPicker']){const node=$(id);node.setAttribute('aria-busy',String(value));node.querySelectorAll('button,select').forEach(input=>input.disabled=value||input.dataset.boundary==='true')}}
 function cancelPending(){cancelComparison();++epoch;controller?.abort();controller=null;busy(false)}
 function count(page,label){return `${page.offset+1}–${Math.min(page.offset+page.limit,page.total)} / ${page.total} ${label}`}
 function pager(kind,page,label){return `<div class="movieDetailPager"><span tabindex="-1">${count(page,label)}</span><button data-boundary="${page.offset===0}" ${page.offset===0?'disabled':''} onclick="MovieDetailView.page('${kind}',${Math.max(0,page.offset-page.limit)})" aria-label="上一页${label}">上一页</button><button data-boundary="${page.offset+page.limit>=page.total}" ${page.offset+page.limit>=page.total?'disabled':''} onclick="MovieDetailView.page('${kind}',${page.offset+page.limit})" aria-label="下一页${label}">下一页</button></div>`}
 function partButton(part,selected,single=false){
  const active=part.id===selected.id;
  return `<button class="moviePartButton ${active?'accent':''}" ${active?'aria-current="true"':''} ${single?'data-play-current-part':`onclick="openVideo(${part.id},true)"`} ${single&&part.missing?'disabled data-boundary="true"':''}>
    <span class="moviePartThumbnail"><span aria-hidden="true">${part.part_index||1}</span><img loading="lazy" decoding="async" src="/thumb/${part.id}-cover.jpg" alt="" onerror="collectionImageFallback(this,${part.id})"></span>
    <span><strong>${single?'播放完整影片':`第 ${part.part_index} 段`}</strong><small>${esc(part.resolution_label)}${part.vr?' · VR':''}${part.missing?' · 离线':''}</small></span>
  </button>`;
 }
 $('partPicker').addEventListener('click',event=>{
  if(event.target.closest('[data-play-current-part]'))detail.querySelector('.playback-actions .accent')?.click();
 });
 function render(){
  if(!current||!detail.open)return;
  cancelComparison();
  const d=current,versions=[...d.versions.items];for(const pinned of [d.default_version,d.active_version])if(pinned&&!versions.some(v=>v.version_key===pinned.version_key))versions.unshift(pinned);
  $('versionPicker').innerHTML=d.versions.total>1?`<label>播放版本 <select id="versionSelect" onchange="MovieDetailView.chooseVersion(this)">${versions.map(v=>`<option value="${v.resume_id}" ${v.version_key===d.active_version.version_key?'selected':''}>${esc(v.resolution_label||'画质未记录')} · 版本 ${d.versions.items.includes(v)?d.versions.offset+d.versions.items.indexOf(v)+1:'（固定）'} · ${v.part_count} 段${v.version_key===d.default_version_key?' · 默认':''}</option>`).join('')}</select></label><button onclick="MovieDetailView.prefer()">设为默认版本</button>${d.versions.total>d.versions.limit?pager('versions',d.versions,'版本'):''}${versions.length>d.versions.items.length?'<small class="moviePinnedHint">当前 / 默认版本固定列出</small>':''}<details class="versionComparison" ontoggle="MovieDetailView.compare(this)"><summary>对比版本</summary><div class="versionComparisonResults" aria-live="polite"></div></details>`:'';
  if(d.versions.total>1&&d.versions.total<=4&&versions.length===d.versions.total){
   const choices=document.createElement('div');choices.className='glassVersionChoices';
   choices.setAttribute('role','group');choices.setAttribute('aria-label','播放版本');
   for(const [index,version] of versions.entries()){
    const button=document.createElement('button');button.type='button';button.value=version.resume_id;
    const quality=version.resolution_label||'';
    const unique=quality&&versions.filter(v=>v.resolution_label===quality).length===1;
    button.textContent=unique?quality:['版本 '+(index+1),quality].filter(Boolean).join(' · ');
    button.setAttribute('aria-pressed',String(version.version_key===d.active_version.version_key));
    button.title=button.textContent+' · '+version.part_count+' 段';button.onclick=()=>chooseVersion(button);
    choices.append(button);
   }
   $('versionPicker').prepend(choices);
  }
  $('partPicker').classList.add('pagedParts');
  $('partPicker').innerHTML=d.parts.total>1?`${pager('parts',d.parts,'分段')}<div class="moviePartButtons">${d.parts.items.map(part=>partButton(part,d.selected)).join('')}</div>`:
   `<div class="moviePartButtons glassSinglePart">${partButton(d.selected,d.selected,true)}</div>`;
  const tools=detail.querySelector('.dialogTools');
  tools.classList.toggle('singlePartOnly',d.versions.total<2&&d.parts.total<2);
  tools.hidden=tools.classList.contains('singlePartOnly')&&document.documentElement.dataset.material!=='glass';
 }
 async function compare(panel){
  if(!panel.isConnected)return;
  cancelComparison();
  if(!panel.open||!current||!detail.open)return;
  const d=current,request=compareRequest=new AbortController();
  const target=panel.querySelector('.versionComparisonResults');
  target.textContent='正在读取版本对比…';
  const params=new URLSearchParams({id:d.selected.id,exact:'1',compare:'1',revision:d.revision,version_offset:d.versions.offset,version_limit:d.versions.limit});
  try{
   const response=await fetch('/api/library/detail?'+params,{signal:request.signal});
   if(response.status===409)throw Error('版本资料已更新，请重新打开影片后对比。');
   if(!response.ok)throw Error('无法加载版本对比，请关闭后重新展开。');
   const result=await response.json();
   if(request.signal.aborted||!panel.isConnected||!panel.open||current!==d)return;
   target.innerHTML=`<div class="versionComparisonTable"><table><thead><tr><th>版本</th><th>分辨率</th><th>代表文件编码</th><th>估算平均码率</th><th>文件大小</th><th>分段</th><th>外挂字幕</th><th>检查结果</th></tr></thead><tbody>${result.versions.map((v,index)=>{
    const bitrate=v.estimated_bitrate===null?'未知':(v.estimated_bitrate/1000000).toFixed(2)+' Mbps';
    const origins={manual:'手动标记',automatic:'待复核',automatic_confirmed:'已确认'};
    const quality=(v.quality_evidence||[]).map(issue=>`<div>${esc(origins[issue.source])} · ${esc(issue.label)}（${Number(issue.parts)} 段）</div>`).join('');
    const checked=v.checks.passed+v.checks.errors+v.checks.probe_errors;
    const evidence=v.parts_evidence;
    const gaps=evidence.gaps.map(([a,b])=>a===b?a:a+'–'+b).join('、');
    const parts=[v.part_count+' 段',evidence.offline?evidence.offline+' 段离线':'',gaps?'缺 '+evidence.gap_count+' 段（'+gaps+'）':''].filter(Boolean).join(' · ');
    const subs=evidence.subtitle_formats.join('、')||(evidence.inventory_parts?'未发现':'待盘点');
    return `<tr><th scope="row"><button onclick="openVideo(${v.resume_id},true)">${index<d.versions.items.length?'版本 '+(d.versions.offset+index+1):'固定版本'}${v.version_key===d.default_version_key?' · 默认':''}</button><details class="versionFile"><summary>代表文件</summary><span class="path">${esc(v.representative_path||v.version_label)}</span></details></th><td data-label="分辨率">${esc(v.resolution_label)}</td><td data-label="编码">${esc(v.codec||'未知')}</td><td data-label="估算码率">${bitrate}</td><td data-label="大小">${diskBytes(v.size)}</td><td data-label="分段">${parts}</td><td data-label="外挂字幕">${subs} · ${evidence.inventory_parts}/${v.part_count} 段已盘点</td><td data-label="文件检查">${v.missing?'离线 · ':''}${v.checks.probe_errors?'探测失败 '+v.checks.probe_errors+' 段 · ':''}${v.checks.errors?'解码异常 '+v.checks.errors+' 段 · ':''}${checked?'检查通过 '+v.checks.passed+' / '+v.part_count+' 段':'暂无有效检查'}${quality}</td></tr>`;
   }).join('')}</tbody></table></div><small class="muted">码率按文件大小和时长估算，包含音轨等开销。分段缺口按已知编号计算。外挂字幕取自最近盘点，内封字幕另计。</small>`;
  }catch(error){if(!request.signal.aborted)target.textContent=error.message||'无法加载版本对比。'}
 }
 function show(data){cancelPending();current=data;render()}
 function parameters(id,{preservePartPage=false}={}){
  if(!current)return {};const d=current;id=Number(id);
  const known=d.selected.id===id||d.next?.id===id||d.default_version?.resume_id===id||d.active_version.resume_id===id||d.parts.items.some(p=>p.id===id)||d.versions.items.some(v=>v.resume_id===id);
  return known?{version_offset:d.versions.offset,version_limit:d.versions.limit,part_limit:d.parts.limit,...(preservePartPage&&d.selected.id===id?{part_offset:d.parts.offset}:{})}:{};
 }
 async function chooseVersion(select){if(!select.value)return;const success=await openVideo(Number(select.value),true);if(success===false)render()}
 async function prefer(){
  if(!current)return;const d=current;cancelPending();const ticket=epoch;busy(true);
  try{await api('/api/preferred-version',{id:d.selected.id});await refresh();const work=await serverBrowse.loadMovie(d.selected.id,{exact:true,...parameters(d.selected.id),part_offset:d.parts.offset,accept:()=>ticket===epoch&&detail.open&&current===d});if(work&&ticket===epoch){current=work._detail;render();toast('默认展示与播放已切换至该版本')}}catch(error){toast(error.message)}finally{if(ticket===epoch)busy(false)}
 }
 async function page(kind,offset){
  if(!current)return;const d=current;cancelPending();const ticket=epoch;controller=new AbortController();busy(true);
  const options={exact:true,version_offset:d.versions.offset,version_limit:d.versions.limit,part_offset:d.parts.offset,part_limit:d.parts.limit,revision:d.revision,signal:controller.signal,accept:()=>ticket===epoch&&detail.open&&current===d};
  if(kind==='versions')options.version_offset=offset;else options.part_offset=offset;
  try{
   const work=await serverBrowse.loadMovie(d.selected.id,options);if(!work||ticket!==epoch||!detail.open||current!==d)return;current=work._detail;render();
   const controls=$(kind==='versions'?'versionPicker':'partPicker');controls.querySelector('.movieDetailPager')?.setAttribute('role','status');controls.querySelector('.movieDetailPager span')?.focus({preventScroll:true});
  }catch(error){
   if(error.name==='AbortError'||ticket!==epoch)return;
   let notice=$('movieDetailPageError');if(!notice){notice=document.createElement('div');notice.id='movieDetailPageError';notice.className='notice';$('partPicker').append(notice)}
   notice.innerHTML=`${esc(error.message)} <button onclick="openVideo(${d.selected.id},true)">重新打开作品</button>`;
  }finally{if(ticket===epoch)busy(false)}
 }
 detail.addEventListener('close',()=>{if(!detail.open){if(!window.serverBrowse?.reopeningDetail)cancelPending();current=null}});
 return {compare,movie,show,page,prefer,chooseVersion,cancelPending,parameters,restore:render,get generation(){return epoch}};
})();
