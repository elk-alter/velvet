(function(){
 let session=null;
 const button=(label,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=fn;return b};
 function privateView(){return document.documentElement.classList.contains('privacyMode')}
 function canPip(video){return Boolean(document.pictureInPictureEnabled&&video.requestPictureInPicture&&!video.disablePictureInPicture)||Boolean(video.webkitSupportsPresentationMode?.('picture-in-picture'))}
 async function togglePip(video){
  if(document.pictureInPictureElement===video)return document.exitPictureInPicture();
  if(video.webkitPresentationMode==='picture-in-picture'){video.webkitSetPresentationMode('inline');return}
  if(privateView())throw Error('画面已隐藏');
  if(document.pictureInPictureEnabled&&video.requestPictureInPicture)return video.requestPictureInPicture();
  if(video.webkitSupportsPresentationMode?.('picture-in-picture'))return video.webkitSetPresentationMode('picture-in-picture');
  throw Error('画中画不可用')
 }
 function snapshot(v){return {position:v.currentTime,playing:!v.paused&&!v.ended,volume:v.volume,muted:v.muted,rate:v.playbackRate,tracks:Array.from(v.textTracks,t=>t.mode)}}
 function stage(target,closePlayback){
  const dialog=document.createElement('dialog');dialog.className='playbackStage';
  dialog.setAttribute('aria-label','浏览器播放器');
  const heading=document.createElement('header'),title=document.createElement('strong');
  const close=button('关闭播放器',()=>{hide();closePlayback()});
  const appearance=button('外观',()=>{});appearance.dataset.appearanceSettings='';
  heading.append(title,appearance);if(typeof privacyButton==='function')heading.append(privacyButton());heading.append(close);target.before(dialog);dialog.append(heading);
  const home=dialog.parentElement;
  let active=false,inline=false;
  function move(parent,before){
   if(typeof parent.moveBefore==='function')parent.moveBefore(target,before);
   else parent.insertBefore(target,before);
  }
  function hide(){
   active=false;if(target.parentElement===dialog)move(home,dialog);
   if(dialog.open)dialog.close();
  }
  function present(){
   if(!active)return;
   const modal=!inline&&document.documentElement.dataset.material==='glass';
   if(dialog.open===modal)return;
   const video=target.querySelector('video');
   if(!home.moveBefore&&video?.readyState&&!video.paused)return;
   if(modal){dialog.showModal();move(dialog,null)}
   else{move(home,dialog);dialog.close()}
  }
  dialog.addEventListener('cancel',event=>{
   event.preventDefault();event.stopPropagation();
   const parent=dialog.parentElement.closest('dialog[open]');
   if(!dialog.matches(':modal')&&parent)parent.dispatchEvent(new Event('cancel',{cancelable:true}));
   else close.click();
  });
  new MutationObserver(()=>{
   const settings=document.getElementById('appearanceDialog');
   if(settings?.open)settings.addEventListener('close',present,{once:true});else present();
  }).observe(document.documentElement,{attributes:true,attributeFilter:['data-material']});
  return {show(name,inlineOnly=false){title.textContent=name;inline=inlineOnly;active=true;present()},hide};
 }
 function controls(video,target,options){
  const row=document.createElement('div');row.className='floatingControls';
  const notice=document.createElement('span');notice.setAttribute('role','status');
  const pip=button('画中画',async()=>{try{await togglePip(video);notice.textContent=''}catch{notice.textContent='此浏览器当前无法进入系统画中画，可使用网页小窗。'}});
  const mini=button('网页小窗',async()=>{
   if(privateView()||!video.readyState||video.error)return;
   mini.disabled=true;try{await float(video,options)}catch{notice.textContent='小窗打开失败，请重新播放后再试。'}finally{mini.disabled=false}
  });
  pip.title='系统画中画 · 浮在其他应用上';mini.title='网页小窗 · 留在 Velvet 内';
  function sync(){const hidden=privateView();video.disablePictureInPicture=hidden;pip.hidden=hidden||!canPip(video);pip.disabled=mini.disabled=hidden||!video.readyState||Boolean(video.error);pip.setAttribute('aria-pressed',String(document.pictureInPictureElement===video||video.webkitPresentationMode==='picture-in-picture'))}
  const listeners=new AbortController();
  for(const event of ['loadedmetadata','emptied','error','enterpictureinpicture','leavepictureinpicture','webkitpresentationmodechanged'])video.addEventListener(event,sync,{signal:listeners.signal});
  document.addEventListener('velvetprivacychange',sync);
  const detach=()=>{if(!row.isConnected){listeners.abort();document.removeEventListener('velvetprivacychange',sync);observer.disconnect()}};
  const observer=new MutationObserver(detach);observer.observe(target,{childList:true});
  row.append(pip,mini,notice);target.append(row);sync()
 }
 function stop(){
  const s=session;if(!s)return;session=null;
  const record=s.video.readyState?snapshot(s.video):s.start;record.src=s.video.getAttribute('src');
  s.events?.abort();s.observe?.disconnect();s.persist(record.position,s.video.ended);s.attach?.();
  s.video.pause();s.video.removeAttribute('src');s.video.load();s.discard?.();s.shortcut?.remove();s.shell.remove();return record
 }
 async function float(source,options){
  const src=source.getAttribute('src')||source.currentSrc,start=snapshot(source),ctx=options();
  if(document.pictureInPictureElement===source||source.webkitPresentationMode==='picture-in-picture')await togglePip(source);
  if(document.documentElement.dataset.material==='glass'&&typeof source.parentElement.moveBefore==='function'&&ctx.openOrigin){
   await floatLive(source,ctx,start);return;
  }
  if(!await ctx.leave())return;
  stop();
  const shell=document.createElement('section');shell.className='floatingPlayer';shell.setAttribute('aria-label','网页小窗');
  const title=document.createElement('strong');title.textContent=ctx.title;const head=document.createElement('header');
  const v=document.createElement('video');v.controls=true;v.playsInline=true;v.volume=start.volume;v.muted=start.muted;v.defaultPlaybackRate=start.rate;v.playbackRate=start.rate;
  for(const track of ctx.tracks)v.append(track);
  const state=session={video:v,shell,start,persist:ctx.persist||(()=>{})};let saved=0;
  const restore=button('还原',async()=>{restore.disabled=true;try{if(!await ctx.restoreReady())return;if(session!==state)return;const record=stop();await ctx.restore(record)}finally{restore.disabled=false}});
  const close=button('关闭',()=>{stop();ctx.focus?.()});
  const detail=document.querySelector('dialog#detail');
  if(detail){
   // The modal covers the mini player on browsers that cannot move the live decoder.
   const shortcut=document.createElement('div');shortcut.className='floatingReturn';
   const label=document.createElement('strong');label.textContent=ctx.title;
   shortcut.append(label,button('还原小窗',()=>restore.click()),button('关闭小窗',()=>close.click()));
   detail.append(shortcut);state.shortcut=shortcut;
  }
  head.append(title,restore,close);const status=document.createElement('span');status.setAttribute('role','status');shell.append(head,v,status);document.body.append(shell);
  v.addEventListener('loadedmetadata',()=>{v.currentTime=Math.min(start.position,Number.isFinite(v.duration)?v.duration:start.position);start.tracks.forEach((mode,i)=>{if(v.textTracks[i])v.textTracks[i].mode=mode})},{once:true});
  const persist=()=>{if(session===state&&v.readyState)state.persist(v.currentTime,v.ended)};
  v.addEventListener('timeupdate',()=>{if(Date.now()-saved>10000&&!v.seeking){saved=Date.now();persist()}});
  for(const name of ['pause','seeked','ended'])v.addEventListener(name,persist);
  v.addEventListener('error',()=>{status.textContent='无法读取视频，请还原后重试。'});
  v.src=src;if(start.playing)v.play().catch(()=>{if(session===state)status.textContent='点播放继续观看。'});restore.focus({preventScroll:true})
 }
 async function floatLive(video,ctx,start){
  stop();
  const origin=video.parentElement,id=video.id;
  const marker=document.createElement('video');marker.hidden=true;marker.id=id;
  video.removeAttribute('id');origin.insertBefore(marker,video);
  const shell=document.createElement('section'),head=document.createElement('header'),title=document.createElement('strong');
  shell.className='floatingPlayer';shell.setAttribute('aria-label','网页小窗');title.textContent=ctx.title;
  document.body.append(shell);shell.append(head);shell.moveBefore(video,null);
  const events=new AbortController(),signal=events.signal;
  const attach=()=>{origin.moveBefore(video,marker.parentElement===origin?marker:null);marker.remove();if(id)video.id=id};
  const state=session={video,shell,start,persist:ctx.persist||(()=>{}),events,attach,discard:ctx.discard};
  function release(){
   state.events.abort();state.observe?.disconnect();attach();shell.remove();session=null;
  }
  try{if(!await ctx.leave()){if(session===state)release();return}}
  catch(error){if(session===state)release();throw error}
  if(session!==state)return;
  const detail=document.querySelector('dialog#detail');
  if(detail){
   const place=()=>{const parent=detail.open?detail:document.body;if(shell.parentElement!==parent)parent.moveBefore(shell,null)};
   state.observe=new MutationObserver(place);state.observe.observe(detail,{attributes:true,attributeFilter:['open']});place();
  }
  const restore=button('还原',async()=>{
   restore.disabled=true;
   try{if(session!==state)return;
    if(!await ctx.openOrigin()||session!==state)return;
    release();ctx.presentLive(video);
   }finally{restore.disabled=false}
  });
  const close=button('关闭',()=>{stop();ctx.focus?.()});
  head.append(title,restore,close);
  let last=0;
  const persist=()=>{if(session===state&&video.readyState)state.persist(video.currentTime,video.ended)};
  video.addEventListener('timeupdate',()=>{if(Date.now()-last>10000&&!video.seeking){last=Date.now();persist()}},{signal});
  for(const name of ['pause','seeked','ended'])video.addEventListener(name,persist,{signal});
  if(document.activeElement===document.body||document.activeElement===video)restore.focus({preventScroll:true});
 }
 window.addEventListener('pagehide',()=>{if(session?.video.readyState)session.persist(session.video.currentTime,session.video.ended,true)});
 function applyState(v,record){
  v.currentTime=record.position;v.playbackRate=record.rate;v.volume=record.volume;v.muted=record.muted;
  record.tracks.forEach((mode,i)=>{if(v.textTracks[i])v.textTracks[i].mode=mode});if(!record.playing)v.pause();
 }
 window.FloatingPlayback={stage,controls,stop,applyState,owns:video=>session?.video===video,privacy(){stop();if(document.pictureInPictureElement)document.exitPictureInPicture().catch(()=>{});for(const v of document.querySelectorAll('video'))if(v.webkitPresentationMode==='picture-in-picture')v.webkitSetPresentationMode('inline')}};
})();
