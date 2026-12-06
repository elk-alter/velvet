'use strict';

const LANPlayer = (() => {
 function choice(label, href) {
  const link = document.createElement('a');
  link.textContent = label;
  link.href = href;
  link.rel = 'noreferrer';
  return link;
 }

 function isPico() {
  return /pico(?:browser|neo|[ _-]?[0-9]|[ _-]?vr)|\bpico\b/i.test(navigator.userAgent);
 }

 function formatLink(id) {
  return choice('选择 VR 画面格式', '/headset.html?' + new URLSearchParams({id}));
 }

 function fullscreen(video, onBlocked) {
  try {
   if (video.requestFullscreen) video.requestFullscreen().catch(onBlocked);
   else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
   else onBlocked();
  } catch { onBlocked(); }
 }

 async function prepare(target, id, playInBrowser) {
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.textContent = '正在生成局域网播放地址…';
  target.replaceChildren(status);
  try {
   const response = await fetch('/api/lan/player', {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({id: Number(id)}),
   });
   const data = await response.json();
   if (!response.ok) throw Error(data.error || '请重新登录后再试');
   const url = new URL(data.url);
   if (url.origin !== location.origin || url.protocol !== 'https:' || !url.pathname.startsWith('/stream/')) {
    throw Error('播放地址无效');
   }
   if (!status.isConnected) return;
   status.textContent = '选择已安装的播放器';
   const actions = document.createElement('div');
   actions.className = 'lanPlayerActions';
   const copy = document.createElement('button');
   copy.type = 'button';
   copy.textContent = '复制播放地址';
   copy.onclick = async () => {
    try {
     await navigator.clipboard.writeText(url.href);
     status.textContent = '地址已复制，可在播放器中打开网络串流';
    } catch {
     const input = document.createElement('input');
     input.value = url.href;
     input.readOnly = true;
     input.setAttribute('aria-label', '播放地址');
     status.replaceChildren(document.createTextNode('长按复制播放地址'), input);
     input.select();
    }
   };
   const encoded = encodeURIComponent(url.href);
   actions.append(choice('在 nPlayer 播放', 'nplayer-' + url.href),
    choice('在 Infuse 播放', 'infuse://x-callback-url/play?url=' + encoded),
    choice('在 VLC 播放', 'vlc-x-callback://x-callback-url/stream?url=' + encoded), copy);
   const more = document.createElement('details');
   const heading = document.createElement('summary');
   heading.textContent = 'PICO 头显';
   const button = document.createElement('button');
   button.type = 'button';
   button.textContent = 'VR 全屏播放';
   button.onclick = playInBrowser;
   more.append(heading, button, formatLink(id));
   actions.append(more);
   target.append(actions);
  } catch (error) {
   if (status.isConnected) status.textContent = error.message || '暂时无法生成播放地址';
  }
 }

 return {prepare, isPico, formatLink, fullscreen, fullscreenHint:'请点视频控件右下角的全屏按钮进入 VR 播放器。'};
})();
