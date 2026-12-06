/* Owner's discovery feed. Source credentials stay on the server. */
const DiscoveryView = (() => {
 const labels={all:'全部',pending:'待关注',owned:'已入库',ignored:'已忽略'};
 const kinds={actor:'演员',series:'系列'};
 const sites={javdb:'JavDB',javbus:'JavBus'};
 const time=value=>value?new Date(value*1000).toLocaleString():'尚未刷新';
 const endpoint='/api/discovery';
 const active=()=>managerNavigationState.route==='discovery';
 let snapshot=null,inflight=null,timer=0,request=0;

 function match(f,button){
  const key=button.dataset.name.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
  return f.kind===button.dataset.kind&&(f.key===key||f.name===button.dataset.name);
 }
 function hydrate(){
  for(const button of document.querySelectorAll('button.discoveryFollow')){
   const f=snapshot?.follows.find(f=>match(f,button));
   button.textContent=f?'已关注'+kinds[f.kind]:'关注'+kinds[button.dataset.kind];
   button.setAttribute('aria-pressed',String(!!f));
  }
 }
 function warm(){
  if(snapshot){hydrate();return}
  if(!inflight)inflight=fetch(endpoint+'/settings').then(r=>r.ok?r.json():null).then(value=>{
   if(value&&!snapshot)snapshot=value;
   hydrate();
  }).catch(()=>{}).finally(()=>{inflight=null});
 }
 function followButton(kind,name){
  queueMicrotask(warm);
  return `<button class="discoveryFollow" type="button" data-kind="${esc(kind)}" data-name="${esc(name)}" onclick="DiscoveryView.toggle(this)">关注${kinds[kind]}</button>`;
 }
 async function toggle(button){
  button.disabled=true;
  try{
   const settings=await(await fetch(endpoint+'/settings')).json();
   const follow=settings.follows.find(f=>match(f,button));
   if(follow)await api(endpoint+'/unfollow',{id:follow.id});
   else await api(endpoint+'/follow',{kind:button.dataset.kind,name:button.dataset.name});
   snapshot=null;warm();
   toast(follow?'已取消关注':'已添加到「关注与新作」');
  }catch(err){toast(err.message)}finally{button.disabled=false}
 }
 function editor(f,enabled){
  return `<details data-sub="${f.id}"><summary><b>${esc(f.name)}</b> · ${kinds[f.kind]}</summary>
   <p data-timestamp></p><div class="ds-actions"><button data-action="refresh" data-id="${f.id}">刷新这个关注</button>
   <button data-action="unfollow" data-id="${f.id}">取消关注</button></div>
   ${enabled.map(site=>{
    const source=f.sources.find(s=>s.site===site);
    return `<form data-link="${esc(site)}" data-id="${f.id}"><label>${sites[site]} 主页<input type="url" name="url" placeholder="自动匹配，或粘贴准确的来源主页" value="${esc(source?.url||'')}"></label><button>保存主页</button></form><p data-site="${esc(site)}"></p>`
   }).join('')}</details>`;
 }
 function row(item){
  const source=item.sources.map(s=>`<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(sites[s.site]||s.site)}</a>`).join(' · ');
  const action=item.state==='owned'?`<button data-action="open" data-id="${item.video_id}">打开馆藏详情</button>`:
   `<button data-action="ignore" data-key="${esc(item.key)}" data-enabled="${item.state==='pending'}">${item.state==='pending'?'忽略':'恢复待关注'}</button>`;
  return `<article class="ds-work"><div><small>${esc(item.code)} · ${esc(item.released||'日期未知')}</small><h3>${esc(item.title)}</h3>
   <p>${item.matches.map(m=>esc(m.name)).join(' · ')}</p><small>来源　${source}</small></div><div class="ds-end"><span class="ds-state" data-state="${item.state}">${labels[item.state]}</span>${action}</div></article>`;
 }
 function drawResults(page,params){
  $('dsStates').innerHTML=Object.entries(labels).map(([key,label])=>`<button data-action="filter" data-state="${key}" aria-pressed="${key===(params.status||'all')}">${label} · ${key==='all'?Object.values(page.counts).reduce((a,b)=>a+b,0):page.counts[key]}</button>`).join('');
  $('dsResults').innerHTML=page.items.map(row).join('')||`<p class="muted">${!snapshot.follows.length?'先关注演员或系列，再刷新新作。':page.total===0&&params.status?'此状态下还没有作品。':'暂无发现。刷新后可在「管理关注」查看每个来源的结果。'}</p>`;
  $('dsPages').innerHTML=page.total>page.limit?`<button data-action="page" data-offset="${page.offset-page.limit}" ${page.offset?'':'disabled'}>上一页</button> ${Math.floor(page.offset/page.limit)+1} / ${Math.ceil(page.total/page.limit)} <button data-action="page" data-offset="${page.offset+page.limit}" ${page.offset+page.limit>=page.total?'disabled':''}>下一页</button>`:'';
 }
 function status(s){
  $('dsRun').textContent=s.running?'正在刷新 '+(s.progress||'…'):s.error||(!s.sites.length?'先在刮削来源中启用 JavBus 或 JavDB。':s.follows.some(f=>f.error)?'部分来源读取失败，已保留上次发现。展开管理关注可查看原因。':'');
  for(const button of document.querySelectorAll('#dsView [data-action="refresh"]'))button.disabled=s.running||!s.follows.length||!s.sites.length;
  for(const f of s.follows){
   const box=document.querySelector(`#dsView [data-sub="${f.id}"]`);if(!box)continue;
   box.querySelector('[data-timestamp]').textContent='最近成功更新 · '+time(f.last_success);
   for(const el of box.querySelectorAll('[data-site]')){
    const src=f.sources.find(x=>x.site===el.dataset.site);
    el.textContent=src?.attempt?`${time(src.attempt)} · ${src.error||'已更新'}${!src.url&&src.resolved?' · 已匹配 '+src.resolved:''}`:'';
   }
  }
 }
 function stop(){clearTimeout(timer);request++}
 function poll(params,ticket){
  clearTimeout(timer);
  timer=setTimeout(async()=>{
   if(ticket!==managerRouteEpoch||!active())return;
   const seq=++request;
   try{
    const s=await managerGet(endpoint+'/settings');
    if(seq!==request||ticket!==managerRouteEpoch||!active())return;
    if(!s.running){await load(params);return}
    snapshot=s;status(s);poll(params,ticket);
   }catch{
    if(active()&&seq===request&&ticket===managerRouteEpoch)$('dsRun').textContent='读取进度失败，请重新刷新。';
   }
  },1100);
 }
 async function load(params,initial=false){
  clearTimeout(timer);
  const seq=++request,ticket=managerRouteEpoch;
  const query=new URLSearchParams({state:params.status||'all',follow:params.source||0,offset:params.offset||0});
  const [s,page]=await Promise.all([managerGet(endpoint+'/settings'),managerGet(endpoint+'?'+query)]);
  if(seq!==request||ticket!==managerRouteEpoch||!active())return;
  snapshot=s;hydrate();
  if(initial){
   renderManagerShell('关注与新作',`<div class="ds-view" id="dsView">
    <div class="ds-actions"><button data-action="refresh">立即刷新</button><label><input id="dsSchedule" type="checkbox" ${s.scheduled?'checked':''}> 每日自动刷新</label></div>
    <p id="dsRun" role="status"></p><details class="ds-manage" ${s.follows.length?'':'open'}><summary>管理关注（${s.follows.length}）</summary>
    <form id="dsAdd"><select aria-label="关注类型" name="kind"><option value="actor">演员</option><option value="series">系列</option></select><input aria-label="关注名称" name="name" required maxlength="150" placeholder="演员或系列名称"><button>添加关注</button></form>
    ${s.follows.map(f=>editor(f,s.sites)).join('')}</details>
    <section><div class="ds-actions"><h3>发现的作品</h3><select aria-label="筛选关注对象" id="dsScope"><option value="">全部关注</option>${s.follows.map(f=>`<option value="${f.id}">${kinds[f.kind]} · ${esc(f.name)}</option>`).join('')}</select></div>
    <div id="dsStates" class="ds-actions" aria-label="作品状态"></div><div id="dsResults"></div><div class="ds-actions" id="dsPages"></div></section></div>`);
   $('dsScope').value=params.source||'';
   $('dsView').onclick=e=>{const b=e.target.closest('[data-action]');if(b)act(b,params).catch(err=>toast(err.message))};
   $('dsView').onsubmit=e=>{e.preventDefault();submit(e.target,params).catch(err=>toast(err.message))};
   $('dsScope').onchange=e=>goManage('discovery',{...params,source:e.target.value,offset:0});
   $('dsSchedule').onchange=async e=>{const input=e.target;try{await api(endpoint+'/schedule',{enabled:input.checked})}catch{input.checked=!input.checked}};
  }
  status(s);drawResults(page,params);
  if(s.running)poll(params,ticket);
 }
 async function submit(form,params){
  const ticket=managerRouteEpoch,values=Object.fromEntries(new FormData(form));
  if(form.id==='dsAdd'){
   const result=await api(endpoint+'/follow',values);
   if(ticket!==managerRouteEpoch)return;
   await goManage('discovery',{...params,source:result.id,offset:0});
   toast('已添加关注，可以刷新新作');
  }else{
   await api(endpoint+'/link',{...values,id:Number(form.dataset.id),site:form.dataset.link});
   if(ticket===managerRouteEpoch){await load(params);toast('主页已保存，刷新后生效')}
  }
 }
 async function act(b,params){
  const action=b.dataset.action,id=Number(b.dataset.id||0),ticket=managerRouteEpoch;
  if(action==='filter')return goManage('discovery',{...params,status:b.dataset.state,offset:0});
  if(action==='page')return goManage('discovery',{...params,offset:b.dataset.offset});
  if(action==='open'){
   await openVideo(id,true);
   if(detail.open&&selected?.id===id)detail.addEventListener('close',async()=>{
    if(ticket!==managerRouteEpoch||!active())return;
    try{
     await load(params,true);
     if(ticket===managerRouteEpoch)document.querySelector(`#dsResults [data-action="open"][data-id="${id}"]`)?.focus({preventScroll:true});
    }catch(err){if(ticket===managerRouteEpoch)toast(err.message)}
   },{once:true});
   return;
  }
  b.disabled=true;
  try{
   if(action==='ignore')await api(endpoint+'/ignore',{key:b.dataset.key,enabled:b.dataset.enabled==='true'});
   if(action==='unfollow')await api(endpoint+'/unfollow',{id});
   if(action==='refresh')await api(endpoint+'/refresh',{id});
   if(ticket!==managerRouteEpoch)return;
   if(action==='unfollow')await goManage('discovery',{...params,source:Number(params.source)===id?'':params.source,offset:0});
   else await load(params);
  }finally{if(b.isConnected&&!(action==='refresh'&&snapshot?.running))b.disabled=false}
 }
 return {render:params=>load(params,true),stop,followButton,toggle};
})();
