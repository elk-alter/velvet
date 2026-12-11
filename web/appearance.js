window.addEventListener('DOMContentLoaded',function(){
 const root=document.documentElement;
 const assets=root.hasAttribute('data-login-ui')?'/login-ui':'';
 const key='velvet-appearance',reduceKey='velvet-reduce-transparency',toneKey='velvet-theme',motionKey='velvet-reduce-motion';
 const queries=['(max-width:750px)','(prefers-reduced-motion:reduce)','(prefers-reduced-transparency:reduce)','(forced-colors:active)','(prefers-color-scheme:dark)'].map(q=>matchMedia(q));
 const [,motion,transparency,contrast,scheme]=queries;
 const read=(k,v)=>{try{return localStorage.getItem(k)||v}catch{return v}};
 const write=(k,v)=>{try{localStorage.setItem(k,v)}catch{}};
 let style=read(key,'classic')==='glass'?'glass':'classic',reduced=read(reduceKey,'off')==='on';
 let still=read(motionKey,'off')==='on';
 let tone=read(toneKey,'system'),glassCSS,controlCSS,unmount=null,loading=false,revision=0;
 const viewer=document.querySelector('#catalog')&&document.querySelector('#play-methods');
 const dialog=document.createElement('dialog');dialog.id='appearanceDialog';dialog.setAttribute('aria-labelledby','appearanceHeading');
 dialog.innerHTML='<div class="dialogChrome"><h2 id="appearanceHeading">外观</h2><button type="button" class="close" aria-label="关闭外观设置" autofocus>×</button></div><div class="dialogBody"><fieldset><legend>界面风格</legend><label><input type="radio" name="surface" value="classic">经典</label><label><input type="radio" name="surface" value="glass">液态玻璃</label></fieldset><fieldset><legend>明暗模式</legend><label><input type="radio" name="tone" value="system">跟随系统</label><label><input type="radio" name="tone" value="light">浅色</label><label><input type="radio" name="tone" value="dark">深色</label></fieldset><label><input type="checkbox" name="opaque">减少透明效果</label><label><input type="checkbox" name="still">减少动效</label></div>';
 const materialHint=document.createElement('p');materialHint.className='muted';materialHint.setAttribute('role','status');materialHint.hidden=true;
 dialog.querySelector('.dialogBody').append(materialHint);
 document.body.append(dialog);dialog.querySelector('.close').onclick=()=>dialog.close();
 const show=()=>{syncForm();if(!dialog.open)dialog.showModal()};
 function syncForm(){
  for(const input of dialog.querySelectorAll('input'))input.checked=input.name==='surface'?input.value===style:input.name==='tone'?input.value===read(toneKey,tone):input.name==='still'?still:reduced;
 }
 function stop(){revision++;loading=false;unmount?.();unmount=null}
 function paint(){
  const opaque=reduced||transparency.matches||contrast.matches;
  const reason=reduced?'「减少透明效果」':contrast.matches?'系统强制配色':'系统减少透明效果';
  materialHint.hidden=style!=='glass'||!opaque;
  if(!materialHint.hidden)materialHint.textContent=reason+'已开启，当前使用实色控件。';
  root.toggleAttribute('data-reduce-motion',still||motion.matches);if(root.dataset.material!==style)root.dataset.material=style;root.toggleAttribute('data-opaque-glass',opaque);
  if(style==='classic'){
   stop();glassCSS?.remove();controlCSS?.remove();glassCSS=controlCSS=null;return;
  }
  if(!glassCSS){glassCSS=document.createElement('link');glassCSS.rel='stylesheet';glassCSS.href=assets+'/liquid-glass.css';document.head.append(glassCSS)}
  if(opaque||still||motion.matches){stop();return}
  if(!controlCSS){controlCSS=document.createElement('link');controlCSS.rel='stylesheet';controlCSS.href=assets+'/glass-controls.css';document.head.append(controlCSS)}
  if(unmount||loading)return;
  const current=++revision;loading=true;
  import(assets+'/glass-controls.js').then(({mountControls})=>{
   if(current!==revision)return;
   loading=false;unmount=mountControls();
  }).catch(()=>{if(current===revision)loading=false});

 }
 function applyTone(){
  if(typeof applyTheme==='function')applyTheme(tone);
  else root.dataset.theme=tone==='dark'||tone==='system'&&scheme.matches?'dark':'light';
 }
 function synchronize(){
  style=read(key,'classic')==='glass'?'glass':'classic';reduced=read(reduceKey,'off')==='on';tone=read(toneKey,'system');still=read(motionKey,'off')==='on';applyTone();paint();syncForm();
 }
 dialog.onchange=e=>{
  const control=e.target;
  if(control.name==='surface'){style=control.value;write(key,style)}
  if(control.name==='opaque'){reduced=control.checked;write(reduceKey,reduced?'on':'off')}
  if(control.name==='still'){still=control.checked;write(motionKey,still?'on':'off')}
  if(control.name==='tone'){tone=control.value;write(toneKey,tone);applyTone()}
  paint();
 };
 document.addEventListener('click',e=>{if(e.target.closest('[data-appearance-settings]'))show()});
 window.addEventListener('storage',e=>{if(!e.key||[key,reduceKey,toneKey,motionKey].includes(e.key))synchronize()});
 queries.forEach(q=>q.addEventListener('change',()=>{tone=read(toneKey,tone);applyTone();paint()}));
 const observer=new MutationObserver(paint);observer.observe(root,{attributes:true,attributeFilter:['class','data-theme']});
 const tabs=document.querySelector('.atlasTabs');if(tabs)observer.observe(tabs,{subtree:true,attributes:true,attributeFilter:['aria-current']});
 for(const element of document.querySelectorAll('dialog#detail,.playbackStage')){
  observer.observe(element,{attributes:true,attributeFilter:['open']});
 }
 const privacy=document.querySelector('#privacy');if(privacy)observer.observe(privacy,{attributes:true,attributeFilter:['aria-pressed']});
 if(viewer||typeof applyTheme!=='function')applyTone();
 paint();
});
