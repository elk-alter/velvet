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

 function addPicoControls(actions, url, status, playInBrowser) {
  const modes = document.createElement('select');
  modes.setAttribute('aria-label', '画面格式');
  for (const [value, label] of [['0','平面'],['13','180° 左右'],['11','180° 上下'],['10','180° 单眼'],
    ['5','360° 左右'],['3','360° 上下'],['2','360° 单眼']]) {
   modes.add(new Option(label, value));
  }
  const launch = choice('打开 PICO 系统播放器', '');
  const webVR = choice('网页 VR 观影', '');
  const fallback = new URL('/headset.html', location.origin);
  const match = /^\/stream\/([1-9]\d*)\.([a-z0-9]+)$/i.exec(url.pathname);
  if (!match) throw Error('无法识别视频串流地址');
  fallback.searchParams.set('id', match[1]);
  const types = {mp4:'mp4',m4v:'mp4',mkv:'x-matroska',webm:'webm',mov:'quicktime',
   avi:'x-msvideo',wmv:'x-ms-wmv',ts:'mp2t',m2ts:'mp2t',mpg:'mpeg',mpeg:'mpeg'};
  const mime = 'video/' + (types[match[2].toLowerCase()] || '*');
  const update = () => {
   fallback.searchParams.set('mode', modes.value);
   webVR.href = fallback.href;
   launch.href = 'intent://' + url.host + url.pathname + url.search +
    '#Intent;scheme=https;action=android.intent.action.VIEW;type=' + mime +
    ';S.browser_fallback_url=' + encodeURIComponent(fallback.href) + ';end';
  };
  modes.onchange = update;
  update();
  launch.onclick = () => {status.textContent = '请在头显中选择系统播放器。如果没有弹出选择窗口，点「网页 VR 观影」。';};
  const browser = document.createElement('button');
  browser.type = 'button';
  browser.textContent = '网页播放';
  browser.onclick = playInBrowser;
  actions.append(modes, launch, webVR, browser);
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
   if (isPico()) {
    status.textContent = '可选择系统播放器或网页 VR 观影。画面格式用于网页 VR。';
    addPicoControls(actions, url, status, playInBrowser);
    actions.append(copy);
   } else {
    actions.append(choice('在 nPlayer 播放', 'nplayer-' + url.href),
    choice('在 Infuse 播放', 'infuse://x-callback-url/play?url=' + encoded),
    choice('在 VLC 播放', 'vlc-x-callback://x-callback-url/stream?url=' + encoded), copy);
    const more = document.createElement('details');
    const heading = document.createElement('summary');
    heading.textContent = 'PICO 头显';
    more.append(heading);
    addPicoControls(more, url, status, playInBrowser);
    actions.append(more);
   }
   target.append(actions);
  } catch (error) {
   if (status.isConnected) status.textContent = error.message || '暂时无法生成播放地址';
  }
 }

 return {prepare, isPico};
})();
