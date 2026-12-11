import {useLayoutEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {RailTabs} from './surfaces';
import {DisplayTools,ShellButton,FilterTools,LibrarySearch,AppearancePanel} from './cinema';
import {GlassTabs} from '@/components/liquid-glass/glass-tabs';

// Velvet retains ownership of navigation, validation, permissions and playback.
function Surface({native, group, ready, title, kind, small}){
 useLayoutEffect(ready,[native[0]]);
 if(kind.startsWith('section-'))return <RailTabs native={native} vertical={false}/>;
 if(kind.startsWith('rail-'))return <RailTabs native={native}/>;
 if(kind==='topTools'||kind==='detailTools'||kind==='filmTools'||kind==='artTools')return <DisplayTools native={native} kind={kind}/>;
 if(kind==='back'||kind==='sidebar')return <ShellButton native={native} kind={kind}/>;
 if(kind==='search')return <LibrarySearch native={native}/>;
 if(kind==='filter')return <FilterTools native={native} small={small}/>;
 if(kind==='appearance')return <AppearancePanel native={native}/>;
 if(!group){
  const action=native[0];
  return <button type="button" className="cinemaPrimaryAction" disabled={action.disabled}
   onClick={()=>action.click()}>{action.textContent.trim()}</button>;
 }
 const options=native.map(el=>({value:el.dataset.quick||el.value,label:el.textContent.trim()}));
 const selected=native.findIndex(el=>el.getAttribute('aria-pressed')==='true');
 return <GlassTabs size={matchMedia('(max-width:750px)').matches?'sm':'md'} aria-label={title}
  options={options} value={options[selected]?.value||''}
  onValueChange={value=>native[options.findIndex(o=>o.value===value)]?.click()}/>;
}
// The sheet samples only the currently displayed cover. Its feather scrolls with the
// cover in either the document or the detail scroller, while menu geometry stays fixed.
function mountRailMaterial(rail, hero, detail, viewport) {
 if (!rail || !hero || !detail) return () => {};
 const poster = detail.querySelector('.filmPoster');
 const detailHero = detail.querySelector('.filmHero');
 const body = detail.querySelector('.dialogBody');
 let frame = 0;
 const set = (name, value) => {
  if (rail.style.getPropertyValue(name) !== value) rail.style.setProperty(name, value);
 };
 function paint() {
  frame = 0;
  const root = document.documentElement;
  const visible = !root.classList.contains('privacyMode') &&
   (viewport.matches ? rail.classList.contains('atlasOpen') : !document.body.classList.contains('atlasFold'));
  const image = detail.open ? poster?.style.getPropertyValue('--detail-cover') :
   document.body.style.getPropertyValue('--library-artwork');
  const stage = detail.open ? detailHero : hero;
  if (!visible || !image || !stage?.getClientRects().length) {
   rail.removeAttribute('data-cover-tint');
   rail.style.removeProperty('--rail-image');
   return;
  }
  const box = stage.getBoundingClientRect();
  const top = detail.open ? box.top : -window.scrollY;
  const y = Math.round(top - rail.getBoundingClientRect().top + rail.scrollTop);
  const height = Math.round(box.bottom - top);
  if (box.bottom <= 0 || height <= 0) {
   rail.removeAttribute('data-cover-tint');
   return;
  }
  set('--rail-image', image);
  set('--rail-reach', height + 'px');
  set('--rail-offset', y + 'px');
  rail.setAttribute('data-cover-tint', '');
 }
 function schedule() { if (!frame) frame = requestAnimationFrame(paint); }
 const changes = new MutationObserver(schedule);
 for (const [el, names] of [[poster,['style']], [hero,['hidden']], [detail,['open']],
  [document.body,['class','style']], [rail,['class']], [document.documentElement,['class']]]) {
  if (el) changes.observe(el,{attributes:true,attributeFilter:names});
 }
 const size = new ResizeObserver(schedule);
 size.observe(hero);
 if (detailHero) size.observe(detailHero);
 const scrollers = [window,body,rail].filter(Boolean);
 for (const el of scrollers) el.addEventListener('scroll',schedule,{passive:true});
 window.addEventListener('resize',schedule);
 schedule();
 return () => {
  cancelAnimationFrame(frame); changes.disconnect(); size.disconnect();
  for (const el of scrollers) el.removeEventListener('scroll',schedule);
  window.removeEventListener('resize',schedule);
  rail.removeAttribute('data-cover-tint');
  for (const key of ['--rail-image','--rail-reach','--rail-offset']) rail.style.removeProperty(key);
 };
}
export function mountControls(){
 const viewport=matchMedia('(max-width:750px)');
 const records=new Map();let active=true,frame=0;
 const sources=[
  ['section-category','#categoriesPage:not([hidden]) .categoryTabs > button:not([hidden])'],
  ['section-gallery','#detail[open] #filmGalleryFilters > button:not([hidden])'],
  ['rail-browse','body>aside .browseLinks > button:not([hidden])'],
  ['rail-shelves','body>aside #libraryShelves > button:not([hidden])'],
  ['rail-management','body>aside #managerLinks > button:not([hidden])'],
  ['sidebar','.atlasBar > .atlasHamb'],
  ['topTools','.atlasBar > :is(.atlasTheme,.privacyToggle)'],
  ['search','#libraryPage:not([hidden]) .atlasSearch > #q'],
  ['filter','#libraryPage:not([hidden]) .atlasFilters > #openFilters'],
  ['filmTools','#detail[open] .playback-actions > button:not(.accent):not([hidden])'],
  ['artTools','#artworkLightbox[open]:not(.artworkSingle) .lightboxNav > button'],
  ['back','#detail[open] > .dialogChrome > .close'],
  ['detailTools','#detail[open] > .dialogChrome > :is([data-appearance-settings],.privacyToggle)'],
  ['appearance','#appearanceDialog[open] > .dialogChrome'],
  ['home','.glassFeature:not([hidden]) .glassFeatureAction'],
  ['watch','#libraryPage:not([hidden]) .atlasFilters [data-quick]','观看筛选'],
  ['play','dialog#detail[open] .playback-actions button[onclick="internalPlay()"]'],
  ['versions','dialog#detail[open] .glassVersionChoices > button','播放版本']
 ];
 function remove(rec){
  const previous=document.activeElement,restore=rec.host.contains(previous);
  rec.root.unmount();rec.host.remove();
  rec.native.forEach(el=>el.removeAttribute('data-official-original'));
  if(restore&&previous.isConnected)previous.focus({preventScroll:true});
  else if(restore)(rec.native.find(el=>el.getAttribute('aria-pressed')==='true')||rec.native[0]).focus({preventScroll:true});
 }
 function sync(){
  frame=0;if(!active)return;
  const closedDrawer=viewport.matches&&!document.querySelector('body>aside.atlasOpen');
  for(const [key,selector,title] of sources){
   const skip=key.startsWith('rail-')&&closedDrawer;
   const native=skip?[]:[...document.querySelectorAll(selector)].filter(el=>!el.closest('[hidden]')&&(key==='search'||!el.closest('[inert]')));
   let rec=records.get(key);
   if(rec&&(!rec.host.isConnected||rec.native.length!==native.length||native.some((el,i)=>el!==rec.native[i]))){
    remove(rec);records.delete(key);rec=null;
   }
   if(!native.length)continue;
   if(!rec){
    const host=document.createElement('span');host.className='officialGlass';host.dataset.control=key;
    native[0].before(host);rec={host,native,root:createRoot(host)};records.set(key,rec);
   }
   const state=String(viewport.matches)+document.body.classList.contains('manager-open')+JSON.stringify(native.map(el=>[el.textContent,el.getAttribute('aria-pressed'),el.getAttribute('aria-current'),el.classList.contains('nav-active')||el.classList.contains('active'),el.getAttribute('aria-expanded'),el.getAttribute('aria-label'),el.disabled,el.value]));
   if(rec.state===state)continue;rec.state=state;
   rec.root.render(<Surface native={native} kind={key} small={viewport.matches} group={Boolean(title)} title={title}
    ready={()=>{const focused=native.includes(document.activeElement);native.forEach(el=>el.setAttribute('data-official-original',''));if(focused)rec.host.querySelector('[aria-checked=true],button')?.focus({preventScroll:true});}}/>);
  }
 }
 function schedule(){if(active&&!frame)frame=requestAnimationFrame(sync)}
 const observer=new MutationObserver(entries=>{
  if(entries.some(e=>!e.target.parentElement?.closest('.officialGlass')&&!(e.target.nodeType===1&&e.target.closest('.officialGlass'))))schedule();
 });
 for(const el of document.querySelectorAll('body>aside,.glassFeature,.atlasFilters,#versionPicker,.playback-actions,.atlasBar,.atlasTabs,#detail > .dialogChrome,.lightboxNav')){
  observer.observe(el,{subtree:true,attributes:true,attributeFilter:['hidden','disabled','aria-pressed','aria-current','aria-expanded','aria-label','data-manager-active'],childList:true,characterData:true});
 }
 for(const el of document.querySelectorAll('#managerView,#categoriesPage,#filmGalleryFilters'))observer.observe(el,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','aria-current','aria-pressed','disabled']});
 for(const el of document.querySelectorAll('#detail,body>main,#libraryPage,#appearanceDialog,#artworkLightbox'))observer.observe(el,{attributes:true,attributeFilter:['open','hidden','inert']});
 const rail=document.querySelector('body>aside');
 if(rail)observer.observe(rail,{subtree:true,attributes:true,attributeFilter:['class','hidden','inert','aria-current','aria-pressed','data-manager-active'],childList:true});
 observer.observe(document.documentElement,{attributes:true,attributeFilter:['class']});
 observer.observe(document.body,{attributes:true,attributeFilter:['class']});
 const grid=document.querySelector('#grid');if(grid)observer.observe(grid,{attributes:true,attributeFilter:['aria-busy']});
 const bar=document.querySelector('.atlasBar');
 const feature=document.querySelector('.glassFeature');
 const edge=new IntersectionObserver(([entry])=>{
  bar?.toggleAttribute('data-past-cover',!entry.isIntersecting && entry.boundingClientRect.bottom<=60);
 },{rootMargin:'-60px 0px 0px 0px'});
 if(feature)edge.observe(feature);
 const releaseRail=mountRailMaterial(rail,feature,document.querySelector('#detail'),viewport);
 viewport.addEventListener('change',schedule);
 sync();return ()=>{releaseRail();edge.disconnect();bar?.removeAttribute('data-past-cover');viewport.removeEventListener('change',schedule);active=false;cancelAnimationFrame(frame);observer.disconnect();for(const rec of records.values())remove(rec);records.clear()};
}
