/* Review organization metadata on a fixed selection of physical files. */
window.BacklogView = (() => {
 function edit() {
  let scope;
  try { scope = DiskFileSelection.payload(); } catch (error) { return toast(error.message); }
  openTool('批量修正整理建议', `<p>选择属于同一作品的文件，先逐项核对。单批最多 200 项。</p>
    <label>关系<select id="backlogKind"><option value="episode">分集</option><option value="part">分段</option><option value="collection">合集</option><option value="movie">各自独立的影片</option></select></label>
    <label id="backlogNameField">作品或合集名称<input id="backlogName" maxlength="200" placeholder="留空采用有辨识度的父目录名"></label>
    <label id="backlogStartField">起始序号（可选）<input type="number" min="1" max="999" id="backlogStart" placeholder="留空沿用各文件序号"></label>
    <p id="backlogHelp" class="muted"></p><button id="backlogReview">预览修正</button><div aria-live="polite" id="backlogPreview"></div>`);
  const preview = $('backlogPreview'), button = $('backlogReview');
  let revision = 0;
  function fields() {
   const kind = $('backlogKind').value, numbered = ['part','episode'].includes(kind);
   ++revision;
   preview.replaceChildren();
   $('backlogStartField').hidden = !numbered;
   $('backlogNameField').hidden = kind === 'movie';
   $('backlogHelp').textContent = numbered ? '填写起始序号时按文件名的自然顺序连续编号，例如 VIDEO2 排在 VIDEO10 前面。' : '保存后可在修正记录中撤销。';
  }
  for (const id of ['backlogKind','backlogName','backlogStart']) $(id).addEventListener('input',fields);
  fields();
  button.onclick = async () => {
   const run = ++revision, kind = $('backlogKind').value;
   const body = {...scope, kind, collection:kind === 'movie' ? '' : $('backlogName').value.trim(),
    start:['part','episode'].includes(kind) && $('backlogStart').value ? Number($('backlogStart').value) : null};
   button.disabled = true;
   preview.textContent = '正在核对选择范围…';
   try {
    const data = await api('/api/storage/batch-review',body);
    if (run !== revision || !preview.isConnected) return;
    preview.innerHTML = `<h4>核对 ${data.items.length} 个文件</h4>${data.items.map(item=>`<div class="diskFile"><div><strong>${esc(item.relative)}</strong><p>${esc(item.after.collection || item.title)}${item.after.number ? ' · 第 '+item.after.number+' 项' : ''}</p></div></div>`).join('')}
      <button class="accent" id="backlogApply">确认保存整理建议</button>`;
    $('backlogApply').onclick = async event => {
     const save = event.currentTarget;
     save.disabled = true;
     try {
      const result = await api('/api/storage/batch-apply',{...body,digest:data.digest,confirmed:true});
      if (!preview.isConnected) return;
      toolDialog.close(); toast(`已修正 ${result.total} 个文件`); diskRestartFiles();
     } catch (error) { toast(error.message); save.disabled = false; }
    };
   } catch (error) { if (run === revision) preview.textContent = error.message; }
   finally { button.disabled = false; }
  };
 }
 async function history(offset=0) {
  try {
   const data = await managerGet('/api/storage/batch-history?offset='+offset);
   openTool('整理建议修正记录', data.items.map(item=>`<article class="diskFile"><div><strong>${esc(item.label)}</strong>
     <p>${esc(new Date(item.created*1000).toLocaleString())} · ${item.total} 个文件 · ${item.state==='undone'?'已撤销':'已保存'}</p></div>
     ${item.state==='applied'?`<button data-undo="${esc(item.id)}">撤销本批修正</button>`:''}</article>`).join('') || '<p>这里会显示已确认的批量修正。</p>',
    `<button id="backlogPrev" ${offset?'':'disabled'}>上一页</button><button id="backlogNext" ${data.items.length===20?'':'disabled'}>下一页</button>`);
   $('backlogPrev').onclick=()=>history(Math.max(0,offset-20));
   $('backlogNext').onclick=()=>history(offset+20);
   $('toolBody').querySelectorAll('[data-undo]').forEach(button=>{
    button.onclick=()=>{
     button.textContent='确认恢复本批之前的建议';
     button.onclick=async()=>{
      button.disabled=true;
      try {
       await api('/api/storage/batch-undo',{id:button.dataset.undo,confirmed:true});
       toolDialog.close(); toast('已恢复本批之前的整理建议'); diskRestartFiles();
      } catch(error) { toast(error.message); button.disabled=false; }
     };
    };
   });
  } catch (error) { toast(error.message); }
 }
 function locate(button) {
  toolDialog.close();
  return goManage('storage-files',{source:button.dataset.device,search:button.dataset.relative,offset:0});
 }
 return {edit,history,locate};
})();
