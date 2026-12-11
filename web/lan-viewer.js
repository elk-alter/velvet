'use strict';

const element = id => document.getElementById(id);
const state = {offset: 0, search: '', privacy: false, request: null, player: null, artwork: [], trigger: null};
try { state.privacy = localStorage.getItem('velvet-viewer-no-art') === '1'; } catch {}

function node(name, text, className) {
  const item = document.createElement(name);
  if (text) item.textContent = text;
  if (className) item.className = className;
  return item;
}

async function get(path, signal) {
  const response = await fetch(path, {signal});
  if (response.status === 401) {
    location.replace('/lan-login');
    throw new Error('登录已过期');
  }
  if (!response.ok) throw new Error(response.status === 404 ? '此作品已离线或不再共享' : '请求失败，请重试');
  return response.json();
}

function image(url, description) {
  const item = node('img');
  item.alt = description;
  item.loading = 'lazy';
  item.addEventListener('error', () => item.remove(), {once: true});
  item.src = url;
  return item;
}

function updateViewerBackdrop(){
 const hero=element('viewerBackdrop'),url=hero.dataset.url;
 const visible=url&&!state.privacy&&!element('detail').hidden&&document.documentElement.dataset.material==='glass';
 hero.hidden=!visible;
 if(visible){if(hero.getAttribute('src')!==url)hero.src=url}else hero.removeAttribute('src');
}
new MutationObserver(updateViewerBackdrop).observe(document.documentElement,{attributes:true,attributeFilter:['data-material']});
function addArtwork() {
  updateViewerBackdrop();
  for (const poster of element('items').querySelectorAll('.poster')) {
    poster.querySelector('img')?.remove();
    if (!state.privacy) poster.append(image(poster.dataset.url, ''));
  }
  element('artwork').replaceChildren();
  if (!state.privacy) {
    element('artwork').append(...state.artwork.filter(item => item.kind === 'still').map(item => image(item.url, item.label)));
  }
}

function setPrivacy() {
  if(state.privacy)FloatingPlayback.privacy();
  element('privacy').setAttribute('aria-pressed', String(state.privacy));
  document.dispatchEvent(new Event('velvetprivacychange'));
  addArtwork();
}

function card(row) {
  const button = node('button', '', 'card');
  const poster = node('span', '', 'poster');
  const glyph = node('span', '▶');
  glyph.setAttribute('aria-hidden', 'true');
  poster.dataset.url = row.poster;
  poster.append(glyph);
  const label = node('span', '', 'label');
  label.append(node('strong', row.title), node('small', [row.code, row.resolution, row.missing ? '离线' : ''].filter(Boolean).join(' · ')));
  button.append(poster, label);
  button.onclick = () => {
    state.trigger = button;
    history.pushState({work: row.id}, '', '#work-' + row.id);
    openDetail(row.id);
  };
  return button;
}

const viewerStage=FloatingPlayback.stage(element('player'),()=>{playbackCleanup();element('play-methods').querySelector('button')?.focus()});
function playbackCleanup() {
  viewerStage.hide();
  state.player?.abort();
  const video = element('player').querySelector('video');
  if (video) {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
  element('player').replaceChildren();
  state.artwork = [];
  element('artwork').replaceChildren();
}

function returnToCatalog() {
  state.request?.abort();
  playbackCleanup();
  element('detail').hidden = true;delete element('viewerBackdrop').dataset.url;updateViewerBackdrop();
  element('catalog').hidden = false;
  state.trigger?.focus();
}

function newRequest() {
  state.request?.abort();
  state.request = new AbortController();
  return state.request.signal;
}

async function loadCatalog() {
  const signal = newRequest();
  const notice = element('status');
  notice.textContent = '正在加载共享片库…';
  element('pagination').hidden = true;
  element('items').replaceChildren();
  try {
    const result = await get('/api/viewer/catalog?' + new URLSearchParams({q: state.search, offset: state.offset}), signal);
    if (signal.aborted) return;
    if (result.total && state.offset >= result.total) {
      state.offset = Math.floor((result.total - 1) / result.limit) * result.limit;
      return loadCatalog();
    }
    const page = Math.floor(result.offset / result.limit) + 1;
    const pages = Math.ceil(result.total / result.limit);
    notice.textContent = result.total ? `${result.total} 部作品` : (state.search ? '没有匹配的作品' : '当前没有共享作品');
    element('items').append(...result.items.map(card));
    addArtwork();
    element('page').textContent = `${page} / ${pages}`;
    element('previous').disabled = page <= 1;
    element('next').disabled = page >= pages;
    element('previous').onclick = () => turnPage(-result.limit);
    element('next').onclick = () => turnPage(result.limit);
    element('pagination').hidden = pages <= 1;
  } catch (error) {
    if (!signal.aborted) showRetry(notice, error.message, loadCatalog);
  }
}

function turnPage(change) {
  state.offset += change;
  window.scrollTo(0, 0);
  loadCatalog();
}

function showRetry(target, message, retry) {
  target.textContent = message + ' ';
  const button = node('button', '重试');
  button.onclick = retry;
  target.append(button);
}

function selectPlayback(part) {
  playbackCleanup();
  const methods = element('play-methods');
  const browser = node('button', '浏览器播放');
  const phone = node('button', LANPlayer.isPico() ? 'VR 全屏播放' : '用手机播放器');
  browser.type = phone.type = 'button';browser.className='viewerPrimary';
  browser.disabled = phone.disabled = part.missing;
  browser.onclick = () => play(part);
  phone.onclick = () => {
    if (LANPlayer.isPico()) play(part, true);
    else {
      playbackCleanup();
      viewerStage.show(element('detail-title').textContent,true);
      LANPlayer.prepare(element('player'), part.id, () => play(part, true));
    }
  };
  methods.replaceChildren(browser, phone);
  if (LANPlayer.isPico() && !part.missing) methods.append(LANPlayer.formatLink(part.id));
}

function useSearch(value) {
  if (history.state?.work) history.replaceState(null, '', location.pathname);
  element('query').value = value;
  state.search = value.trim();
  state.offset = 0;
  returnToCatalog();
  window.scrollTo(0, 0);
  loadCatalog();
}

async function openDetail(id) {
  const signal = newRequest();
  playbackCleanup();
  element('catalog').hidden = true;
  element('detail').hidden = false;
  element('versions').replaceChildren();
  element('metadata').replaceChildren();
  element('play-methods').replaceChildren();
  const heading = element('detail-title');
  const notice = element('detail-status');
  delete element('viewerBackdrop').dataset.url;updateViewerBackdrop();
  heading.textContent = '作品详情';
  notice.textContent = '正在加载…';
  window.scrollTo(0, 0);
  heading.focus();
  try {
    const detail = await get('/api/viewer/detail/' + id, signal);
    if (signal.aborted) return;
    heading.textContent = detail.selected.title;
    element('viewerBackdrop').dataset.url=detail.selected.poster;updateViewerBackdrop();
    notice.textContent = [detail.selected.code, detail.selected.resolution].filter(Boolean).join(' · ');
    for (const value of new Set([...detail.selected.actors, ...detail.selected.tags])) {
      const chip = node('button', value);
      chip.onclick = () => useSearch(value);
      element('metadata').append(chip);
    }
    const choices = [];
    const many=detail.versions.reduce((sum,v)=>sum+v.parts.length,0)>1;
    const picker=node('details');picker.append(node('summary','选择播放文件'));
    if(many)element('versions').append(picker);
    for (const [index, version] of detail.versions.entries()) {
      const group = node('div', '', 'chips');
      if(many)picker.append(node('h2', detail.versions.length > 1 ? `版本 ${index + 1}` : '播放文件'),group);
      else{group.hidden=true;element('versions').append(group)}
      for (const part of version.parts) {
        const label = [version.parts.length > 1 ? `第 ${part.part || group.children.length + 1} 段` : '选择此文件', part.resolution, part.missing ? '离线' : ''];
        const choice = node('button', label.filter(Boolean).join(' · '));
        choice.dataset.fileId=String(part.id);
        choice.setAttribute('aria-pressed', String(part.id === detail.selected.id));
        choice.onclick = () => {
          for (const button of choices) button.setAttribute('aria-pressed', String(button === choice));
          picker.querySelector('summary').textContent='播放文件 · '+choice.textContent;picker.open=false;selectPlayback(part);
        };
        choices.push(choice);
        group.append(choice);
      }
    }
    selectPlayback(detail.selected);
  } catch (error) {
    if (!signal.aborted) showRetry(notice, error.message, () => openDetail(id));
  }
}

function viewerFloating(video,part,work){
 const target=element('player');
 async function openOrigin(){
  history.pushState({work},'','#work-'+work);await openDetail(work);
  const choice=element('versions').querySelector('[data-file-id="'+Number(part.id)+'"]');
  if(history.state?.work!==work||!choice||choice.disabled)return false;
  choice.click();return true;
 }
 FloatingPlayback.controls(video,target,()=>({
  title:element('detail-title').textContent,tracks:[...video.querySelectorAll('track')].map(t=>t.cloneNode(true)),
  leave:()=>{history.replaceState(null,'',location.pathname);returnToCatalog();return true},restoreReady:()=>true,openOrigin,discard:()=>video.remove(),
  presentLive:()=>{
   state.player=new AbortController();
   video.addEventListener('error',()=>{playbackCleanup();viewerStage.show(element('detail-title').textContent);showRetry(target,'暂时无法读取视频',()=>play(part))},{once:true,signal:state.player.signal});
   viewerStage.show(element('detail-title').textContent);
   viewerFloating(video,part,work);
  },
  restore:async record=>{if(await openOrigin())await play(part,false,record)},
  focus:()=>element('query').focus()
 }));
}
async function play(part, fullscreen = false, resume = null) {
  const floating=FloatingPlayback.stop();
  if(!resume&&floating?.src==='/media/'+part.id)resume={...floating,playing:true};
  const target = element('player');
  const current = target.querySelector('video');
  if (fullscreen && current?.getAttribute('src') === '/media/' + part.id && !current.error && !current.ended) {
    if (current.paused) current.play().catch(() => {});
    LANPlayer.fullscreen(current, () => {
      if (current.isConnected) target.querySelector('[role=status]').textContent = LANPlayer.fullscreenHint;
    });
    return;
  }
  playbackCleanup();
  state.player = new AbortController();
  const {signal} = state.player;
  const video = node('video');
  video.controls = true;
  video.playsInline = true;
  video.preload = 'metadata';
  const notice = node('p', '正在检查播放资源…');
  notice.setAttribute('role', 'status');
  target.replaceChildren(notice);
  viewerStage.show([element('detail-title').textContent,part.resolution,part.part?'第 '+part.part+' 段':''].filter(Boolean).join(' · '),fullscreen);
  const retry = () => play(part, fullscreen);
  const unsupported = () => {
    playbackCleanup();
    viewerStage.show(element('detail-title').textContent);
    target.textContent = LANPlayer.isPico() ? '头显浏览器无法解码此格式，请选择其他视频版本。' : '浏览器无法播放此格式，可以用手机播放器直接串流。';
  };
  video.addEventListener('error', () => {
    if (signal.aborted) return;
    if (video.error?.code === 3 || video.error?.code === 4) unsupported();
    else { playbackCleanup(); viewerStage.show(element('detail-title').textContent);showRetry(target, '暂时无法读取视频', retry); }
  });
  function startVideo() {
    target.prepend(video);

    if(resume)video.addEventListener('loadedmetadata',()=>FloatingPlayback.applyState(video,resume),{once:true});
    const work=history.state?.work||part.id;
    viewerFloating(video,part,work);
    video.src = '/media/' + part.id;
    video.play().catch(() => {});
  }
  if (fullscreen) {
    startVideo();
    LANPlayer.fullscreen(video, () => { if (!signal.aborted) notice.textContent = LANPlayer.fullscreenHint; });
  }
  try {
    const info = await get('/api/playback-info?id=' + part.id, signal);
    if (signal.aborted) return;
    if (info.state !== 'ready') throw new Error('视频当前离线或无法读取，请检查主机媒体库');
    if (info.type && !video.canPlayType(info.type)) {
      unsupported();
      return;
    }
    for (const option of info.tracks) {
      const track = node('track');
      track.kind = 'subtitles';
      track.srclang = 'und';
      track.label = option.label;
      track.src = '/api/playback-subtitle?' + new URLSearchParams({id: part.id, track: option.id});
      video.append(track);
    }
    if (!fullscreen) startVideo();
    if (notice.textContent !== LANPlayer.fullscreenHint) notice.textContent = '';
    get('/api/video-artwork/' + part.id, signal).then(artwork => {
      if (!signal.aborted) {
        state.artwork = artwork.items;
        addArtwork();
      }
    }).catch(() => {});
  } catch (error) {
    if (!signal.aborted) { playbackCleanup(); viewerStage.show(element('detail-title').textContent);showRetry(target, error.message, retry); }
  }
}

element('privacy').onclick = () => {
  state.privacy = !state.privacy;
  try { localStorage.setItem('velvet-viewer-no-art', state.privacy ? '1' : '0'); } catch {}
  setPrivacy();
};
element('search').onsubmit = event => {
  event.preventDefault();
  useSearch(element('query').value);
};
element('back').onclick = () => history.state?.work ? history.back() : useSearch(state.search);
window.addEventListener('popstate', event => event.state?.work ? openDetail(event.state.work) : returnToCatalog());
setPrivacy();
loadCatalog().then(() => {
  const work = /^#work-([1-9][0-9]{0,18})$/.exec(location.hash);
  if (work) openDetail(work[1]);
});
