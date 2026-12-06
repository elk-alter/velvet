const openMetadataRepair=(()=>{
 let generation=0;
 const request=(action,payload)=>api('/api/metadata-repair/'+action,payload);
 const names={actors:'演员',tags:'类别标签',cover:'封面'};
 const labels={pending:'待处理',done:'成功',skipped:'跳过',conflict:'待核对',failed:'失败'};
 return async function open(){
  const ticket=++generation;
  openTool('按筛选补资料',`<label>仅补<select id="repairField">${Object.entries(names).map(([key,label])=>`<option value="${key}">${label}</option>`).join('')}</select></label>
   <p id="repairPreview" role="status"></p><button type="button" id="repairConfirm" disabled>确认补全</button>
   <h3>最近批次</h3><div id="repairHistory"></div><div id="repairResult" role="status"></div>`);
  const field=$('repairField'),preview=$('repairPreview'),confirm=$('repairConfirm'),result=$('repairResult');
  const active=()=>ticket===generation&&field.isConnected&&toolDialog.open;
  let batch=null,sequence=0,busy=false;
  function show(report){
   const counts=Object.entries(report.counts).map(([key,n])=>`${labels[key]} ${n}`).join(' · ');
   result.innerHTML=`<p>${esc(counts)}</p>`+report.items.map(item=>`<div>#${Number(item.video)} · ${esc(labels[item.state])} · ${esc(item.note)}</div>`).join('');
   if(!busy&&report.total>50){
    const paging=document.createElement('div');
    paging.append(`${report.offset+1}–${report.offset+report.items.length} / ${report.total} `);
    for(const [label,offset] of [['上一页',report.offset-50],['下一页',report.offset+50]]){
     const button=document.createElement('button');button.textContent=label;button.disabled=offset<0||offset>=report.total;
     button.onclick=async()=>{try{const next=await request('status',{batch:report.batch,offset});if(active()&&!busy)show(next)}catch(e){if(active())result.textContent=e.message}};
     paging.append(button);
    }
    result.append(paging);
   }
   if(report.counts.pending&&!busy){
    const more=document.createElement('button');more.textContent='继续下一批（最多 50 项）';
    more.onclick=()=>process(report.batch);result.prepend(more);
   }
  }
  async function process(id){
   if(busy)return;
   busy=true;confirm.disabled=true;field.disabled=true;
   let report;
   try{
    for(let i=0;i<50&&active();i++){
     report=await request('step',{batch:id});
     if(!active())return;
     show(report);
     if(!report.counts.pending)break;
    }
   }catch(error){if(active())result.textContent=error.message}
   finally{
    busy=false;
    if(active()){
     field.disabled=false;
     if(report)show(report);
     await historyList();
    }
    if(report)refresh(true).catch(()=>{});
   }
  }
  async function historyList(){
   try{
    const history=await request('status',{});
    if(!active())return;
    const list=$('repairHistory');list.replaceChildren();
    for(const item of history.batches){
     const button=document.createElement('button');
     button.textContent=names[item.field]+' · '+new Date(item.created*1000).toLocaleString();
     button.onclick=async()=>{if(busy)return;try{const report=await request('status',{batch:item.id});if(active()&&!busy)show(report)}catch(e){if(active())result.textContent=e.message}};
     list.append(button);
    }
    if(!history.batches.length)list.textContent='暂无批次';
   }catch(error){if(active())result.textContent=error.message}
  }
  async function update(){
   const current=++sequence;
   batch=null;confirm.disabled=true;
   try{
    const snapshot=await window.serverBrowse.repairSnapshot();
    const report=await request('preview',{snapshot,field:field.value});
    if(!active()||current!==sequence)return;
    batch={snapshot,field:field.value,digest:report.digest};
    preview.textContent=`当前范围有 ${report.counts.pending} 部未刮削，${report.counts.actors} 部缺演员，${report.counts.cover} 部缺封面。可补${names[field.value]}的有 ${report.works} 部作品、${report.files} 个文件，共 ${report.tasks} 项任务。`;
    for(const [gap,label] of [['pending','未刮削'],['actors','缺演员'],['cover','缺封面']]){
     const button=document.createElement('button');
     button.type='button';button.textContent=label+' '+report.counts[gap];button.disabled=!report.counts[gap]||Boolean($('metadataGap').value&&$('metadataGap').value!==gap);
     button.onclick=()=>{toolDialog.close();$('metadataGap').value=gap;page=1;render(true);pushViewState()};
     preview.append(' ',button);
    }
    confirm.disabled=!report.tasks;
   }catch(error){if(active()&&current===sequence)preview.textContent=error.message}
  }
  field.onchange=update;
  confirm.onclick=async()=>{
   if(!batch||busy)return;
   confirm.disabled=true;field.disabled=true;
   try{const saved=await request('confirm',batch);if(active())await process(saved.digest)}
   catch(error){if(active())preview.textContent=error.message}
   finally{if(active())field.disabled=false}
  };
  await Promise.all([update(),historyList()]);
 };
})();

