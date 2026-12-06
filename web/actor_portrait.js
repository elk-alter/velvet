function openPortraitEditor(actor) {
  openTool('编辑头像', `<div class="portraitEditor">
    <label>选择本地图片<input type="file" accept="image/jpeg,image/png,image/webp" data-file></label>
    <canvas width="192" height="240" aria-label="裁剪预览" hidden></canvas>
    <fieldset disabled><legend>裁剪范围</legend>
      <label>缩放<input type="range" min="1" max="4" step="0.05" value="1" data-zoom></label>
      <label>水平位置<input type="range" min="0" max="100" value="50" data-x></label>
      <label>垂直位置<input type="range" min="0" max="100" value="50" data-y></label>
    </fieldset>
    <p role="status" aria-live="polite"></p>
    <div><button type="button" data-save disabled>保存头像</button>
    ${actor.portrait_revision ? '<button type="button" data-reset>恢复自动头像</button>' : ''}</div>
  </div>`);
  const editor = toolDialog.querySelector('.portraitEditor');
  const find = selector => editor.querySelector(selector);
  const canvas = find('canvas'), ctx = canvas.getContext('2d', {willReadFrequently: true});
  const fileInput = find('[data-file]'), status = find('[role=status]');
  const save = find('[data-save]'), reset = find('[data-reset]'), sliders = find('fieldset');
  let image = null, sequence = 0, saving = false;
  function draw() {
    const scale = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight) * Number(find('[data-zoom]').value);
    const width = canvas.width / scale, height = canvas.height / scale;
    const left = (image.naturalWidth - width) * Number(find('[data-x]').value) / 100;
    const top = (image.naturalHeight - height) * Number(find('[data-y]').value) / 100;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, left, top, width, height, 0, 0, canvas.width, canvas.height);
  }
  sliders.oninput = draw;
  fileInput.onchange = async () => {
    const ticket = ++sequence;
    const file = fileInput.files[0];
    image = null;
    canvas.hidden = save.disabled = sliders.disabled = true;
    status.textContent = '';
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {status.textContent = '请选择 20 MB 以内的图片'; return}
    const url = URL.createObjectURL(file);
    try {
      const next = new Image();
      next.src = url;
      await next.decode();
      if (ticket !== sequence || !editor.isConnected || !toolDialog.open) return;
      image = next;
      for (const range of sliders.querySelectorAll('input')) range.value = range.defaultValue;
      draw();
      canvas.hidden = save.disabled = sliders.disabled = false;
    } catch {
      if (ticket === sequence) status.textContent = '无法读取图片，请选择 JPEG、PNG 或 WebP';
    } finally { URL.revokeObjectURL(url) }
  };
  async function submit(pixels) {
    if (saving) return;
    saving = fileInput.disabled = save.disabled = sliders.disabled = true;
    if (reset) reset.disabled = true;
    try {
      await api('/api/actor-portrait', {name: actor.name, expected: actor.portrait_revision || '', pixels});
      const returnFocus = editor.isConnected && toolDialog.open;
      if (returnFocus) toolDialog.close();
      await loadActors();
      if (returnFocus && currentActor === actor.name && !toolDialog.open) document.getElementById('editPortrait')?.focus();
      toast(pixels ? '头像已保存' : '已恢复自动头像');
    } catch (err) {
      status.textContent = err.message;
      saving = fileInput.disabled = false;
      save.disabled = sliders.disabled = !image;
      if (reset) reset.disabled = false;
    }
  }
  save.onclick = () => {
    if (!image) return;
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let bytes = '';
    for (let i = 0; i < pixels.length; i += 8192) {
      bytes += String.fromCharCode(...pixels.subarray(i, i + 8192));
    }
    submit(btoa(bytes));
  };
  if (reset) reset.onclick = () => submit(null);
}
