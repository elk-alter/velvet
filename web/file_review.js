/* File-level review; quality targets are preferences, never proof of a better release. */
const reviewLabels={watermark:'明显水印',damaged:'损坏（人工确认）',replace:'需要更新',decode_error:'解码异常',below_target:'低于目标'};
function reviewParts(v){return v._versions?.flatMap(version=>version._parts)||v._parts||[v]}
function fileReview(id){return library.review?.files?.[id]||{issues:[],status:'unchecked',decision:'open'}}
function reviewCardBadge(v){if(v.kind==='movie')return v.needs_update?'<span class="reviewBadge" title="此作品有文件待更新，详情可查看具体原因">待更新</span>':'';const parts=reviewParts(v),count=parts.reduce((n,p)=>n+(fileReview(p.id).needs_update?fileReview(p.id).issues.length:0),0);return count?`<span class="reviewBadge" title="此影片有文件待更新；进入详情查看原因">待更新 · ${count} 项</span>`:''}
function reviewPasses(v){const filter=$('reviewFilter')?.value;if(!filter)return true;return reviewParts(v).some(p=>reviewFileMatches(p,filter))}
function reviewFileMatches(v,filter){const r=fileReview(v.id);if(!filter)return true;if(filter==='update')return r.needs_update;if(filter==='auto_pending')return (r.automatic_findings||[]).some(i=>i.review==='pending');if(filter==='auto_error')return r.auto_status==='error';if(filter==='auto_unchecked')return r.auto_status!=='done';if(filter==='watermark')return r.issues.some(i=>i.code==='watermark'||i.code==='suspected_watermark'&&i.review==='confirmed');if(filter==='unchecked')return ['unchecked','stale'].includes(r.status);if(filter==='active')return ['queued','running'].includes(r.status);if(filter==='inspection')return ['probe_error','decode_error','unavailable','unsupported','timeout','error','changed'].includes(r.result);if(filter==='accepted'||filter==='ignored')return r.decision===filter;if(filter==='pending')return !['amane','online','nfo'].includes(v.source);if(filter==='metadata_error')return !!v.error||!!v._scrape_failure;if(filter==='incomplete')return !v.actors||!v.studio||!v.source_tags;if(filter==='no_cover')return !r.has_cover;return r.issues.some(i=>i.code===filter)}
const reviewChoices=[['','所有文件'],['update','需要更新'],['auto_pending','自动结果待确认'],['suspected_watermark','自动文字水印标记'],['suspected_black','疑似长黑屏'],['suspected_freeze','疑似长静止画面'],['auto_unchecked','尚未自动识别'],['auto_error','自动识别未完成'],['watermark','明显水印（人工）'],['damaged','人工确认损坏'],['decode_error','解码异常'],['below_target','低于画质目标'],['higher_local','本地有更高分辨率候选'],['unchecked','尚未检查 / 已变化'],['active','检查中 / 排队'],['inspection','检查异常 / 无法判断'],['pending','待匹配资料'],['metadata_error','资料处理错误'],['incomplete','资料缺字段'],['no_cover','缺少缓存封面'],['accepted','已接受现状'],['ignored','已忽略']];
function reviewOptions(value){return reviewChoices.map(([id,label])=>`<option value="${id}" ${id===value?'selected':''}>${label}</option>`).join('')}
const reviewFilterLabel=document.createElement('label');reviewFilterLabel.innerHTML='文件与整理状态<select id="reviewFilter" onchange="page=1;render()">'+reviewOptions('')+'</select>';$('scrapeState').closest('label').parentElement.append(reviewFilterLabel);
const reviewEntry=document.createElement('button');reviewEntry.textContent='待处理';reviewEntry.onclick=()=>goManage('review');$('videoLayoutButton').parentElement.append(reviewEntry);
let reviewSelection=new Set(),reviewTimer;
function reviewIds(){return [...reviewSelection]}
function updateReviewSelection(id,checked){checked?reviewSelection.add(id):reviewSelection.delete(id);$('reviewSelectedCount').textContent=reviewSelection.size}
const reviewReasons={identification:'编号待核对',retryable:'网络或来源故障',restricted:'站点限制',artwork:'缺少封面'};
function reviewReasonMatches(video,reason){
 const kind=video._scrape_failure?.kind;
 if(reason==='identification')return !video.code||['not_found','identity_mismatch','needs_review'].includes(kind);
 if(reason==='artwork')return !fileReview(video.id).has_cover;
 return !reason||kind===reason;
}
async function renderReviewManager(){
 const data=await managerGet('/api/library?review=1');
 library=data;token=data.token;
 const params=managerNavigationState.params,filter=params.status||'',query=(params.search||'').toLowerCase();
 for(const v of data.videos){
  const code=(v.code||'').trim().toUpperCase();
  v._scrape_failure=data.scrape_failures?.[code];v._scrape_job=data.scrape_work?.[code];
 }
 const rows=data.videos.filter(v=>reviewReasonMatches(v,params.reason)&&reviewFileMatches(v,filter)&&(!query||[v.title,v.code,v.path].join(' ').toLowerCase().includes(query)));
 const visible=new Set(rows.map(v=>v.id));
 reviewSelection=new Set([...reviewSelection].filter(id=>visible.has(id)));
 const offset=Math.min(Math.max(0,Number(params.offset)||0),Math.max(0,Math.floor((rows.length-1)/30)*30));
 if(offset!==(Number(params.offset)||0)){
  managerNavigationState.params={...params,offset};
  writeManagementLocation('review',managerNavigationState.params,true);
 }
 const modes={quick:'探测',sample:'抽样',full:'全片',auto:'自动识别'},states={unchecked:'未检查',stale:'文件变化，需复查',queued:'排队',running:'检查中',done:'已检查',cancelled:'已取消'};
 renderManagerShell('待处理与文件质量',`<p class="muted">按具体文件检查与标记。目标画质是个人偏好，不代表外部一定有更高清版本；抽样通过不代表全片正常。重扫发现文件变化后，旧结论失效。</p><div class="taskFilters">${[['','全部问题'],...Object.entries(reviewReasons)].map(([reason,label])=>`<button data-reason="${reason}" class="${(params.reason||'')===reason?'active':''}" onclick="changeReviewReason(this.dataset.reason)">${label}</button>`).join('')}</div><div class="row"><label class="automaticSwitch"><input type="checkbox" ${data.review.automatic?.enabled?'checked':''} ${data.review.automatic?.available?'':'disabled'} onchange="setAutomaticReview(this.checked)">后台自动识别</label><small class="muted">${data.review.automatic?.available?'本地OCR就绪 · 每分钟最多领取一个文件':'需安装 requirements-vision.txt 与 FFmpeg'}</small></div><div class="row"><label>目标画质<select id="reviewTarget" onchange="saveReviewTarget(this.value)">${[[0,'不限'],[720,'720p'],[1080,'1080p'],[2160,'4K']].map(([n,label])=>`<option value="${n}" ${data.review.target===n?'selected':''}>${label}</option>`).join('')}</select></label><label>状态<select onchange="changeReviewFilter(this.value)">${reviewOptions(filter)}</select></label><label>搜索<input id="reviewSearch" value="${esc(managerNavigationState.params.search||'')}" onkeydown="if(event.key==='Enter')searchReview()"></label><button onclick="searchReview()">搜索</button><button onclick="goManage('review',managerNavigationState.params,{replace:true})">刷新</button></div><p class="muted">${rows.length} 个文件 · 已选 <span id="reviewSelectedCount">${reviewSelection.size}</span> · ${data.review.running?'正在检查':'检查空闲'} · 排队 ${data.review.queued}</p><div class="reviewBatch row"><select id="reviewBatchAction"><option value="auto">自动识别水印/画面异常</option><option value="quick">快速探测</option><option value="sample">抽样解码</option><option value="full">完整解码（较慢）</option><option value="scrape">刮削选中资料（最多50个）</option><option value="retry">核对并重试失败任务</option><option value="watermark">标记明显水印</option><option value="damaged">标记损坏</option><option value="replace">标记需要更新</option><option value="accepted">接受现状</option><option value="ignored">忽略问题</option><option value="open">恢复待处理</option><option value="remove_watermark">撤销水印标记</option><option value="remove_damaged">撤销损坏标记</option><option value="remove_replace">撤销更新标记</option></select><button onclick="applyReviewBatch()">应用到已选文件</button><button onclick="cancelReviewChecks()">取消检查队列</button><button onclick="resumeReviewChecks()">继续队列</button></div><div class="reviewRows">${rows.slice(offset,offset+30).map(v=>{const r=fileReview(v.id);return `<article class="reviewRow"><label class="reviewCheck"><input type="checkbox" ${reviewSelection.has(v.id)?'checked':''} onchange="updateReviewSelection(${v.id},this.checked)" aria-label="选择 ${esc(v.title)}"></label><div><strong>${esc(v.title)}</strong><small>${esc(v.code||'无编号')} · ${esc(v.resolution_label||'画质待解析')} · ${esc(states[r.status]||r.status)} ${modes[r.mode]||''}${r.updated?' · '+new Date(r.updated*1000).toLocaleString():''}</small><p class="reviewListIssues">${r.issues.map(i=>`<span class="reviewIssue">${esc(i.label)} · ${i.source==='manual'||i.source==='automatic_confirmed'?'人工确认':i.source==='rule'?'规则':i.source==='automatic'?'自动·待确认':'检测'}</span>`).join('')||'<span class="muted">暂无已记录问题</span>'}${r.decision!=='open'?` <span class="muted">${r.decision==='accepted'?'已接受现状':'已忽略'}</span>`:''}</p>${r.detail?`<p class="reviewDiagnostic">${esc(r.detail)}</p>`:''}${v._scrape_failure?`<p class="reviewDiagnostic">刮削：${esc([v._scrape_failure.message||v._scrape_failure.kind,v._scrape_failure.action].filter(Boolean).join(' · '))}</p>`:''}${r.note?`<p>${esc(r.note)}</p>`:''}<small class="reviewPath">${esc(v.path)}</small></div><div class="reviewRowActions"><button id="review-open-${v.id}" onclick="openVideo(${v.id},true)">详情 / 标记</button>
  ${!v.code||v._scrape_failure||!['amane','online','nfo'].includes(v.source)?`<button onclick="editReviewCode(${v.id},this)">核对编号</button>`:''}
  ${v._scrape_failure?.kind==='retryable'&&v._scrape_job?`<button onclick="reviewRetry([${v.id}])">核对重试</button>`:''}
  ${v._scrape_failure?.kind==='restricted'?'<button onclick="goManage(\'sites\')">检查来源设置</button>':''}
  ${!v.missing&&!r.has_cover&&(v.amane_id||v.cover_origin||v.poster_origin)?`<button onclick="retryReviewCover(${v.id},this)">补封面</button>`:''}</div></article>`}).join('')||'<p class="muted">没有符合条件的文件。</p>'}</div><div class="row"><button ${offset<=0?'disabled':''} onclick="reviewPage(${Math.max(0,offset-30)})">上一页</button><span>${rows.length?offset+1:0}–${Math.min(offset+30,rows.length)} / ${rows.length}</span><button ${offset+30>=rows.length?'disabled':''} onclick="reviewPage(${offset+30})">下一页</button></div>`);
 if(data.review.running||data.review.queued)scheduleReviewRefresh();
}
function scheduleReviewRefresh(){clearTimeout(reviewTimer);reviewTimer=setTimeout(()=>{if(managerNavigationState.route!=='review')return;if(detail.open||toolDialog.open||['INPUT','SELECT','TEXTAREA'].includes(document.activeElement?.tagName)){scheduleReviewRefresh();return}goManage('review',managerNavigationState.params,{replace:true})},5000)}
function changeReviewFilter(status){reviewSelection.clear();goManage('review',{status,reason:managerNavigationState.params.reason,search:$('reviewSearch').value.trim()})}
function changeReviewReason(reason){
 reviewSelection.clear();goManage('review',{reason,status:managerNavigationState.params.status,search:$('reviewSearch').value.trim()});
}
function searchReview(){
 reviewSelection.clear();const {status,reason}=managerNavigationState.params;
 goManage('review',{status,reason,search:$('reviewSearch').value.trim()});
}
function reviewRetry(ids){
 if(ids.length>50)return toast('每批最多核对 50 个文件');
 const chosen=new Set(ids),matches=library.videos.filter(v=>chosen.has(v.id));
 const jobs=[...new Set(matches.map(v=>v._scrape_job?.id).filter(Boolean))];
 if(!jobs.length)return toast('这些文件暂无可核对的任务，可先检查编号或来源');
 return confirmScrapeRetry(jobs,()=>goManage('review',managerNavigationState.params,{replace:true,
  restorePosition:{scroll:window.scrollY||0,focus:document.activeElement?.id||''}}),matches.filter(v=>!v._scrape_job).length);
}
async function editReviewCode(id,button){
 if(!await openVideo(id,true)||!detail.open||selected.id!==id)return;
 editor.open=true;$('edit_code').focus();
 detail.addEventListener('close',()=>{if(button.isConnected)button.focus({preventScroll:true})},{once:true});
}
async function retryReviewCover(id,button){
 const epoch=managerRouteEpoch;button.disabled=true;
 try{
  const result=await api('/api/cover-retry',{id});
  if(epoch!==managerRouteEpoch)return;
  if(result.failed.length)toast(result.fetched.length?'已补充部分图片，剩余图片请核对来源后重试':'补图失败，可核对来源或网络后重试');
  else toast(result.fetched.length?'封面图片已更新':'已有可用图片');
  if(result.fetched.length)await goManage('review',managerNavigationState.params,{replace:true,restorePosition:{scroll:window.scrollY||0,focus:'review-open-'+id}});
 }catch(error){if(epoch===managerRouteEpoch)toast(error.message)}
 finally{if(button.isConnected)button.disabled=false}
}
function reviewPage(offset){goManage('review',{...managerNavigationState.params,offset})}
async function reviewRequest(path,data){await api(path,data);if(data.ids)reviewSelection.clear();await refresh(true);if(managerNavigationState.route==='review')await goManage('review',managerNavigationState.params,{replace:true});if(detail.open)renderFileReviewDetail()}
async function saveReviewTarget(value){try{await reviewRequest('/api/file-review/target',{height:Number(value)})}catch(error){toast(error.message)}}
async function applyReviewBatch(){const ids=reviewIds(),action=$('reviewBatchAction').value;if(!ids.length)return toast('请先选择文件');try{if(action==='retry')return reviewRetry(ids);if(action==='scrape'){if(ids.length>50)return toast('每批刮削最多50个文件');await submitIds(ids);return}if(['quick','sample','full','auto'].includes(action))await reviewRequest('/api/file-review/check',{ids,mode:action});else await reviewRequest('/api/file-review/mark',{ids,...(['accepted','ignored','open'].includes(action)?{decision:action}:{flag:action.replace('remove_',''),enabled:!action.startsWith('remove_')})});toast('已应用到 '+ids.length+' 个文件')}catch(error){toast(error.message)}}
async function cancelReviewChecks(){try{await reviewRequest('/api/file-review/cancel',{})}catch(error){toast(error.message)}}
async function resumeReviewChecks(){try{await reviewRequest('/api/file-review/resume',{})}catch(error){toast(error.message)}}
const reviewDrawer=document.createElement('details');
reviewDrawer.className='filmDisclosure';
reviewDrawer.innerHTML='<summary>文件质量与更新</summary>';
const reviewDetail=document.createElement('section');
reviewDetail.className='fileReviewDetail';
reviewDrawer.append(reviewDetail);
gallerySection.after(reviewDrawer);
detail.addEventListener('close',()=>{reviewDrawer.open=false});
let reviewEditorBaseline=null;
function discardFileReviewDraft(id=reviewEditorBaseline?.id){if(reviewEditorBaseline?.id===id)reviewEditorBaseline=null}
function currentReviewDraft(){const note=$('currentReviewNote'),decision=$('currentReviewDecision');if(!selected||reviewEditorBaseline?.id!==selected.id||!note||!decision)return null;return {note:note.value,decision:decision.value,dirty:note.value!==reviewEditorBaseline.note||decision.value!==reviewEditorBaseline.decision}}
function hasFileReviewChanges(){return !!currentReviewDraft()?.dirty}
function updateCurrentReviewDirty(){const hint=$('currentReviewDirty');if(hint)hint.textContent=hasFileReviewChanges()?'备注或处理状态有未保存修改':''}
function reviewDecisionLabel(value){return value==='accepted'?'已接受现状':value==='ignored'?'已忽略':'待审阅'}
function renderFileReviewDetail(){if(!selected)return;const draft=currentReviewDraft(),r=fileReview(selected.id);reviewEditorBaseline={id:selected.id,note:r.note||'',decision:r.decision};reviewDrawer.firstElementChild.textContent=r.needs_update?'文件质量与更新 · 待更新':'文件质量与更新';reviewDetail.innerHTML=`<div class="filmSectionHeader"><h3>当前文件检查</h3><button onclick="goManageFromFileReview()">待处理工作台</button></div><p><span id="currentReviewIssues">${r.issues.map(i=>`<span class="reviewIssue">${esc(i.label)}</span>`).join('')||'暂无已记录问题'}</span> · <span id="currentReviewDecisionLabel">${reviewDecisionLabel(r.decision)}</span></p><p class="muted" id="currentReviewStatus">检查状态：${esc(({unchecked:'未检查',stale:'文件变化，需复查',queued:'排队',running:'检查中',done:'已检查',cancelled:'已取消'})[r.status]||r.status)}${r.mode?' · '+esc(({quick:'快速探测',sample:'抽样解码',full:'全片解码',auto:'自动识别'})[r.mode]||r.mode):''}。${esc(r.detail||'尚无检查结论')}</p><div class="row">${['watermark','damaged','replace'].map(flag=>`<button onclick="markCurrentReview('${flag}',${!r.issues.some(i=>i.code===flag)})">${r.issues.some(i=>i.code===flag)?'撤销':'标记'}${reviewLabels[flag]}</button>`).join('')}<select id="currentReviewDecision"><option value="open" ${r.decision==='open'?'selected':''}>待处理</option><option value="accepted" ${r.decision==='accepted'?'selected':''}>接受现状</option><option value="ignored" ${r.decision==='ignored'?'selected':''}>忽略</option></select></div><label>人工备注<textarea id="currentReviewNote" maxlength="1000">${esc(r.note||'')}</textarea></label><div class="row"><button onclick="saveCurrentReview()">保存备注与处理状态</button><small id="currentReviewDirty" class="muted" role="status"></small><select id="currentCheckMode"><option value="auto">自动识别水印/画面异常</option><option value="quick">快速探测</option><option value="sample">开头/中间/结尾抽样</option><option value="full">全片解码（较慢）</option></select><button onclick="checkCurrentReview()">检查当前文件</button></div><small class="muted">标记和检查仅属于当前文件。已有更好版本请在版本选择中对比；目标画质不等于最高发行画质。</small><div id="automaticFindings"></div>`;if(draft?.dirty){$('currentReviewNote').value=draft.note;$('currentReviewDecision').value=draft.decision}updateCurrentReviewDirty();renderAutomaticFindings()}
reviewDetail.addEventListener('input',updateCurrentReviewDirty);reviewDetail.addEventListener('change',updateCurrentReviewDirty);detail.addEventListener('close',()=>discardFileReviewDraft());
const reviewOpenVideo=openVideo;openVideo=async function(...args){document.querySelectorAll('.movieCard .picture').forEach(stopCardPreview);const result=await reviewOpenVideo(...args);if(result===false)return false;if(selected&&detail.open)renderFileReviewDetail();return result};
async function goManageFromFileReview(){if(!await closeDetail())return false;return goManage('review')}
async function markCurrentReview(flag,enabled){try{await reviewRequest('/api/file-review/mark',{ids:[selected.id],flag,enabled})}catch(error){toast(error.message)}}
async function saveCurrentReview(){try{await reviewRequest('/api/file-review/mark',{ids:[selected.id],note:$('currentReviewNote').value,decision:$('currentReviewDecision').value});toast('文件标记已保存')}catch(error){toast(error.message)}}
async function checkCurrentReview(){try{await reviewRequest('/api/file-review/check',{ids:[selected.id],mode:$('currentCheckMode').value});toast('已加入检查队列')}catch(error){toast(error.message)}}

let cardPreviewEnabled=localStorage.getItem('velvet-card-preview')!=='off';
const previewSetting=document.createElement('button');previewSetting.textContent=cardPreviewEnabled?'悬停预览：开':'悬停预览：关';previewSetting.onclick=()=>{cardPreviewEnabled=!cardPreviewEnabled;localStorage.setItem('velvet-card-preview',cardPreviewEnabled?'on':'off');previewSetting.textContent=cardPreviewEnabled?'悬停预览：开':'悬停预览：关';document.querySelectorAll('.movieCard .picture').forEach(stopCardPreview)};$('videoLayoutButton').parentElement.append(previewSetting);
const previewManifests=new Map();
function stopCardPreview(picture){
 if(!picture)return;
 clearTimeout(picture._previewDelay);
 clearInterval(picture._previewInterval);
 picture._previewRequest?.abort();
 picture._previewRequest=null;
 const img=picture.querySelector(':scope > img');
 if(img&&picture._previewOriginal)img.src=picture._previewOriginal;
 picture._previewOriginal=null;
}
function startCardPreview(picture,id,event){
 const reducedMotion=matchMedia('(prefers-reduced-motion:reduce)');
 const canPreview=()=>picture.isConnected&&cardPreviewEnabled&&!chosenIds.size&&picture.closest('#grid')?.dataset.selecting!=='true'&&!reducedMotion.matches&&!document.documentElement.classList.contains('privacyMode');
 if(!canPreview()||event.pointerType==='touch'||!matchMedia('(hover:hover)').matches)return;
 stopCardPreview(picture);
 const request=new AbortController();
 picture._previewRequest=request;
 const {signal}=request;
 reducedMotion.addEventListener?.('change',()=>{if(reducedMotion.matches)stopCardPreview(picture)},{signal});
 picture._previewDelay=setTimeout(async()=>{
  if(signal.aborted||!canPreview()||picture.querySelector('.cardSelection:hover'))return;
  try{
   const cached=previewManifests.get(id);
   let shots=cached?.expires>Date.now()?cached.items:null;
   if(!shots){
    const response=await fetch('/api/video-artwork/'+id,{signal});
    if(!response.ok)return;
    const {items}=await response.json();
    shots=[...items.filter(item=>item.kind==='still'),...items.filter(item=>item.kind==='screenshot')];
    if(signal.aborted||!canPreview())return;
    if(shots.length){
     if(previewManifests.size>=64)previewManifests.delete(previewManifests.keys().next().value);
     previewManifests.set(id,{items:shots,expires:Date.now()+60_000});
    }
   }
   if(signal.aborted||!canPreview()||!shots.length)return;
   const img=picture.querySelector(':scope > img');
   if(!img)return;
   picture._previewOriginal=img.src;
   let index=0,loading=false;
   const next=()=>{
    if(signal.aborted)return;
    if(!canPreview()){stopCardPreview(picture);return}
    if(loading)return;
    loading=true;
    const candidate=new Image();
    candidate.onload=()=>{
     loading=false;
     if(!signal.aborted&&canPreview())img.src=candidate.src;
    };
    candidate.onerror=()=>{loading=false};
    candidate.src=shots[index++%shots.length].url;
   };
   next();
   picture._previewInterval=setInterval(next,1100);
  }catch(error){if(!signal.aborted)stopCardPreview(picture)}
 },600);
}
document.addEventListener('pointerover',event=>{if(event.target.closest('.cardSelection')){const picture=event.target.closest('.picture');stopCardPreview(picture)}});
document.addEventListener('visibilitychange',()=>{if(document.hidden)document.querySelectorAll('.movieCard .picture').forEach(stopCardPreview)});

const reviewOriginalRefresh=refresh;
refresh=async function(...args){await reviewOriginalRefresh(...args);if(detail.open&&selected){const r=fileReview(selected.id);const state=({unchecked:'未检查',stale:'文件变化，需复查',queued:'排队',running:'检查中',done:'已检查',cancelled:'已取消'})[r.status]||r.status;const scope=({quick:'快速探测',sample:'抽样解码',full:'全片解码',auto:'自动识别'})[r.mode]||'';if($('currentReviewStatus'))$('currentReviewStatus').textContent='检查状态：'+state+(scope?' · '+scope:'')+'。'+(r.detail||'尚无检查结论');if($('currentReviewIssues'))$('currentReviewIssues').innerHTML=r.issues.map(i=>`<span class="reviewIssue">${esc(i.label)}</span>`).join('')||'暂无已记录问题';if($('currentReviewDecisionLabel'))$('currentReviewDecisionLabel').textContent=reviewDecisionLabel(r.decision);renderAutomaticFindings()}};

async function setAutomaticReview(enabled){try{await reviewRequest('/api/file-review/automatic',{enabled});toast(enabled?'已开启后台自动识别；按队列逐个处理':'已暂停自动领取；正在执行的任务可用取消队列停止')}catch(error){toast(error.message)}}
const automaticEvidenceDialog=document.createElement('dialog');automaticEvidenceDialog.id='automaticEvidenceDialog';automaticEvidenceDialog.innerHTML='<div class="dialogChrome"><h2 id="automaticEvidenceTitle">检测截图</h2><button class="close" onclick="automaticEvidenceDialog.close()" aria-label="关闭检测截图">×</button></div><img id="automaticEvidenceImage" alt="自动检测证据截图">';document.body.append(automaticEvidenceDialog);
function openAutomaticEvidence(id,frame,at){$('automaticEvidenceImage').src='/api/review-evidence/'+id+'/'+frame;$('automaticEvidenceTitle').textContent='检测截图 · '+Number(at).toFixed(1)+' 秒';automaticEvidenceDialog.showModal()}
function renderAutomaticFindings(){const host=$('automaticFindings');if(!host||!selected)return;const r=fileReview(selected.id);const findings=r.automatic_findings||[];host.innerHTML=`<div class="filmSectionHeader"><h3>自动识别依据</h3><small class="muted">本地检测 · 待人工审阅</small></div><p class="muted">${r.auto_status==='done'?'已完成抽样OCR及画面检测；未发现不代表全片没有问题':r.auto_status==='error'?'自动识别未完成：'+esc(r.auto_error||'请重新检查'):r.status==='queued'||r.status==='running'?'正在排队或检测':'尚无有效自动识别结果，可选择自动识别后检查当前文件'}</p>${findings.map(item=>`<article class="automaticFinding ${item.review==='dismissed'?'dismissed':''}"><div><strong>${esc(item.label)}</strong><span class="reviewIssue">${item.review==='confirmed'?'人工已确认':item.review==='dismissed'?'已忽略':'待确认'} · 置信评分 ${Math.round(item.confidence*100)}%</span></div>${item.text?`<p>识别文字：${esc(item.text)}</p>`:''}<p class="muted">${esc(item.reason)}</p><div class="automaticEvidence">${(item.samples||[]).slice(0,4).map(sample=>`<button onclick="openAutomaticEvidence(${selected.id},${Number(sample.frame)},${Number(sample.evidence_at??sample.at)})"><img loading="lazy" src="/api/review-evidence/${selected.id}/${Number(sample.frame)}" alt="${Number(sample.evidence_at??sample.at).toFixed(1)} 秒检测截图"><small>${Number(sample.at).toFixed(1)} 秒${sample.end?'–'+Number(sample.end).toFixed(1)+' 秒':''}</small></button>`).join('')}</div><div class="row"><button onclick="reviewAutomaticMark('${item.code}','${item.id}','confirmed')">确认问题</button><button onclick="reviewAutomaticMark('${item.code}','${item.id}','dismissed')">误报 / 忽略</button><button onclick="reviewAutomaticMark('${item.code}','${item.id}','pending')">恢复待确认</button></div></article>`).join('')}<small class="muted">评分为检测规则分数，未经统计校准。字幕/台标/片头可能误判；图形Logo、移动水印及未采到的区间可能漏检。人工标记不会被自动结果覆盖。</small>`}
async function reviewAutomaticMark(code,finding,decision){try{await reviewRequest('/api/file-review/automatic-mark',{ids:[selected.id],code,finding,generation:fileReview(selected.id).auto_generation,decision});toast('自动标记审阅已保存')}catch(error){toast(error.message)}}

function paintPrivacyButton(button,enabled){
 button.textContent=enabled?'隐私模式：开':'隐私模式：关';
 button.setAttribute('aria-pressed',String(enabled));
}
function setPrivacyMode(enabled,persist=true){document.documentElement.classList.toggle('privacyMode',enabled);if(persist)try{localStorage.setItem('velvet-privacy',enabled?'on':'off')}catch(error){}if(enabled){window.FloatingPlayback?.privacy();if(typeof cancelCardArtwork==='function')cancelCardArtwork();document.querySelectorAll('.movieCard .picture').forEach(stopCardPreview);document.querySelectorAll('video').forEach(video=>video.pause())}document.dispatchEvent(new Event('velvetprivacychange'));if(typeof syncMovieCardTextPrivacy==='function')syncMovieCardTextPrivacy();document.querySelectorAll('.privacyToggle').forEach(button=>paintPrivacyButton(button,enabled))}
function privacyButton(){const button=document.createElement('button');button.type='button';button.className='privacyToggle';button.title='一键隐藏或恢复所有封面、头像、截图和视频画面。可在片库选项中同时隐藏标题和路径';button.onclick=()=>setPrivacyMode(!document.documentElement.classList.contains('privacyMode'));paintPrivacyButton(button,document.documentElement.classList.contains('privacyMode'));return button}
$('viewMenu').before(privacyButton());
for(const toolbar of document.querySelectorAll('.dialogChrome,.lightboxToolbar'))toolbar.append(privacyButton());
setPrivacyMode(document.documentElement.classList.contains('privacyMode'),false);
window.addEventListener('storage',event=>{if(event.storageArea===localStorage&&(event.key==='velvet-privacy'||event.key===null))setPrivacyMode(event.newValue==='on',false)});

const exclusionButton=document.createElement('button');exclusionButton.textContent='排除目录';exclusionButton.onclick=showExcludedDirectories;$('videoLayoutButton').parentElement.append(exclusionButton);
async function showExcludedDirectories(){await refresh();openTool('排除目录',`<p class="muted">排除目录及其子目录，不删除文件；恢复后重新扫描可补全索引。</p><label>目录完整路径<input id="excludedPath" placeholder="填写媒体库内的目录路径"></label><button onclick="addExcludedDirectory()">添加排除</button>${(library.excluded_directories||[]).map(path=>`<div class="folder"><span class="path">${esc(path)}</span><button data-path="${esc(path)}" onclick="restoreExcludedDirectory(this.dataset.path)">恢复</button></div>`).join('')||'<p class="muted">暂无排除目录</p>'}`)}
async function addExcludedDirectory(){try{await confirmDirectoryExclusion({path:$('excludedPath').value});await showExcludedDirectories()}catch(error){toast(error.message)}}
async function restoreExcludedDirectory(path){try{await api('/api/excluded-directories',{path,enabled:false});await refresh(true);toast('已有索引已恢复；新增文件请重扫');await showExcludedDirectories()}catch(error){toast(error.message)}}
const exclusionRenderReview=renderFileReviewDetail;renderFileReviewDetail=function(){exclusionRenderReview();const button=document.createElement('button');button.textContent='排除此文件所在目录';button.onclick=async()=>{try{if(!await confirmDirectoryExclusion({id:selected.id}))return;toast('已排除目录，原文件保留')}catch(error){toast(error.message)}};reviewDetail.append(button)};

function requestDirectoryExclusion(preview,dirty,apply){
 const dialog=document.createElement('dialog');dialog.className='exclusionDialog';dialog.setAttribute('aria-labelledby','excludeDirectoryTitle');
 dialog.innerHTML=`<form method="dialog"><div class="dialogChrome"><h2 id="excludeDirectoryTitle">排除此目录？</h2><button class="close" value="cancel" aria-label="取消排除">×</button></div><div class="dialogBody"><p>此目录及其子目录将从片库和扫描中排除。</p><p class="path exclusionPath">${esc(preview.path)}</p><p><strong>${preview.files} 个文件 · ${preview.movies} 部影片</strong></p>${dirty?'<p class="notice">当前详情有未保存的资料或质量备注。确认排除后会放弃这些修改；取消则继续保留。</p>':''}<p class="muted">原文件保留，可在排除目录管理中恢复显示。</p><p role="status" class="muted"></p></div><div class="actions dialogFooter"><button value="cancel" autofocus>取消</button><button class="accent" value="exclude">确认排除</button></div></form>`;
 let applying=false;
 return new Promise((resolve,reject)=>{
  dialog.addEventListener('cancel',event=>{if(applying)event.preventDefault()});
  dialog.addEventListener('close',()=>{const applied=dialog.returnValue==='excluded';dialog.remove();resolve(applied)},{once:true});
  dialog.querySelector('form').addEventListener('submit',async event=>{
   if(event.submitter?.value!=='exclude')return;event.preventDefault();if(applying)return;applying=true;
   dialog.querySelectorAll('button').forEach(button=>button.disabled=true);dialog.querySelector('[role="status"]').textContent='正在应用排除…';
   try{const applied=await apply();dialog.close(applied===false?'cancel':'excluded')}catch(error){reject(error);dialog.close('cancel')}
  });
  document.body.append(dialog);dialog.showModal();
 });
}
let exclusionPending=false;
async function confirmDirectoryExclusion(scope){
 if(exclusionPending)return false;exclusionPending=true;
 const context=detail.open&&selected?.id===scope.id?{id:selected.id,generation:detailGeneration}:null;
 const current=()=>context&&detail.open&&selected?.id===context.id&&detailGeneration===context.generation;
 try{
  const preview=await api('/api/exclusion-preview',scope);if(context&&!current())return false;
  return await requestDirectoryExclusion(preview,!!context&&detailHasChanges(),async()=>{
   if(context&&!current())return false;
   await api('/api/excluded-directories',{...scope,enabled:true,digest:preview.digest});
   if(current()){$('editDirty').textContent='';discardFileReviewDraft(context.id);await closeDetail()}
   await refresh(true);return true;
  });
 }finally{exclusionPending=false}
}
