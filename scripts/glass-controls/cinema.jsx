import {Fragment,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {GlassButton} from '@/components/liquid-glass/glass-button';
import {GlassButtonGroup,GlassButtonGroupItem,GlassButtonGroupSeparator} from '@/components/liquid-glass/glass-button-group';
import {GlassTabs} from '@/components/liquid-glass/glass-tabs';
import {GlassSearch} from '@/components/liquid-glass/glass-search';
import {GlassPopover,GlassPopoverTrigger,GlassPopoverContent,GlassPopoverTitle,GlassPopoverClose} from '@/components/liquid-glass/glass-popover';
import {GlassDialog,GlassDialogContent,GlassDialogTitle,GlassDialogFooter,GlassDialogClose} from '@/components/liquid-glass/glass-dialog';

const shapes={
 menu:'M3 5h18v14H3z M9 5v14',back:'M19 12H5m6-6-6 6 6 6',
 search:'M15 15l5 5 M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0',
 heart:'M20 5c-2-2-5-2-8 1-3-3-6-3-8-1-3 3-2 6 0 8l8 8 8-8c2-2 3-5 0-8z',next:'M5 12h14m-6-6 6 6-6 6',external:'M14 3h7v7m0-7L10 14 M10 4H4v16h16v-6',
 eye:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
 hiddenEye:'M3 3l18 18 M4 8l-2 4s4 7 10 7c2 0 4-1 6-2 M8 6c1-1 3-1 4-1 6 0 10 7 10 7l-2 3',
 tone:'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2 M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0',
 filter:'M3 6h18M6 12h12M9 18h6',film:'M3 5h18v14H3z M8 5v14',person:'M5 21v-2a7 7 0 0 1 14 0v2 M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
 categories:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z'
};
function Icon({name}){return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={shapes[name]}/></svg>}
function label(el){return el.getAttribute('aria-label')||el.title||el.textContent.trim()}
export function DisplayTools({native,kind}){
 const art=kind==='artTools',film=kind==='filmTools';
 if(film)return <span className="filmActionButtons">{native.map((el,index)=>{
  const favorite=el.id==='fav',saved=favorite&&el.textContent.includes('已收藏');
  const caption=favorite?(saved?'已收藏':'收藏'):el.textContent.trim();
  return <button type="button" className="cinemaSecondaryAction" key={el.id||index} aria-pressed={favorite?saved:undefined} disabled={el.disabled} onClick={()=>el.click()}><Icon name={favorite?'heart':'external'}/>{caption}</button>;
 })}</span>;
 const name=el=>film?el.textContent.trim():label(el);
 const icon=(el,i)=>art?(i?'next':'back'):film?(el.id==='fav'?'heart':'external'):el.matches('.privacyToggle')?(el.getAttribute('aria-pressed')==='true'?'hiddenEye':'eye'):'tone';
 return <GlassButtonGroup size="sm" material="clear" tint={.2} aria-label={art?'浏览图片':film?'影片操作':'显示选项'}>{native.map((el,i)=><Fragment key={i}>{i>0&&<GlassButtonGroupSeparator/>}<GlassButtonGroupItem title={name(el)} aria-label={name(el)} disabled={el.disabled} aria-pressed={el.id==='fav'?el.textContent.includes('已收藏'):el.getAttribute('aria-pressed')??undefined} onClick={()=>el.click()}><Icon name={icon(el,i)}/></GlassButtonGroupItem></Fragment>)}</GlassButtonGroup>;
}
export function ShellButton({native,kind}){
 const el=native[0],back=kind==='back';
 return <button type="button" className="cinemaShellAction" aria-label={back?'返回片库':label(el)} aria-expanded={el.getAttribute('aria-expanded')??undefined} title={label(el)} onClick={()=>el.click()}><Icon name={back?'back':'menu'}/>{back?'返回片库':<span className="railToggleLabel">{el.getAttribute('aria-expanded')==='true'?'收起侧栏':'展开侧栏'}</span>}</button>;
}
export function FilterTools({native,small}){
 const [value,setValue]=useState('0'),quality=document.querySelector('#resolution');
 if(small)return <GlassButton size="sm" aria-label="打开筛选" onClick={()=>native[0].click()}><Icon name="filter"/></GlassButton>;
 return <GlassPopover tempo="quick" from="top"><GlassPopoverTrigger aria-label="打开筛选" onClick={()=>setValue(quality.value)}><Icon name="filter"/></GlassPopoverTrigger>
 <GlassPopoverContent over="edge" align="end" className="officialPopup"><GlassPopoverTitle>筛选影片</GlassPopoverTitle>
 <GlassTabs size="sm" aria-label="最低画质" options={[...quality.options].map(o=>({value:o.value,label:o.value==='0'?'不限':o.value==='2160'?'4K+':'1080p+'}))} value={value} onValueChange={setValue}/>
 <div className="cinemaFilterActions"><GlassPopoverClose onClick={()=>requestAnimationFrame(()=>native[0].click())}>全部筛选</GlassPopoverClose><GlassPopoverClose>取消</GlassPopoverClose>
 <GlassPopoverClose variant="solid" onClick={()=>{quality.value=value;quality.dispatchEvent(new Event('change',{bubbles:true}));window.pushViewState(true)}}>应用</GlassPopoverClose></div></GlassPopoverContent></GlassPopover>;
}
export function LibrarySearch({native}){
 const q=native[0],box=useRef(null),trigger=useRef(null),editing=useRef(false),[opened,setOpened]=useState(false),[issue,setIssue]=useState('');
 function close(restore){editing.current=false;setOpened(false);if(restore)requestAnimationFrame(()=>(matchMedia('(max-width:750px)').matches?document.querySelector('.dockSearch'):trigger.current?.querySelector('button'))?.focus({preventScroll:true}))}
 function update(value){if(editing.current&&q.value!==value){q.value=value;q.dispatchEvent(new Event('input',{bubbles:true}))}}
 const [scope,setScope]=useState('all');
 const sources=useMemo(()=>{
  const request=(operation)=>async(query,signal)=>{try{const rows=await operation(query,signal);if(!signal.aborted)setIssue('');return rows}catch(error){if(!signal.aborted)setIssue('搜索暂时无法加载，请重新输入重试');return []}};
  return [{value:'movies',label:'影片',icon:<Icon name="film"/>,search:request(async(query,signal)=>(await window.serverBrowse.searchTitles(query,signal)).map(m=>({value:String(m.id),label:m.title,description:m.code||'',collection:m.kind==='collection'})))},
  {value:'actors',label:'演员',icon:<Icon name="person"/>,search:request(async(query,signal)=>{const res=await fetch('/api/library/facets?'+new URLSearchParams({kind:'actors',q:query,limit:6}),{signal});if(!res.ok)throw Error();return (await res.json()).items.slice(0,6).map(a=>({value:a.name,label:a.name,description:a.movies+' 部作品'}))})}];
 },[]);
 const restoreResults=useRef(false);
 useEffect(()=>{
  const film=document.querySelector('#detail');
  function onReturn(){if(!restoreResults.current||film.open)return;
   restoreResults.current=false;
   requestAnimationFrame(()=>{if(!document.querySelector('#managerView')?.hidden||!q.isConnected)return;
    editing.current=true;setOpened(true);
   });
  }
  film.addEventListener('close',onReturn);return ()=>film.removeEventListener('close',onReturn)
 },[q]);
 const layers=useMemo(()=>[{value:'library',label:'片库',icon:<Icon name="search"/>,search:async(query,signal)=>{
  const selected=sources.filter(source=>scope==='all'||scope===source.value);
  const groups=await Promise.all(selected.map(async source=>(await source.search(query,signal)).map(item=>({...item,
   value:source.value+':'+item.value,record:item.value,kind:source.value,icon:source.icon}))));
  return groups.flat();
 }}],[sources,scope]);
 useLayoutEffect(()=>{const dock=document.querySelector('.dockSearch');dock?.setAttribute('aria-expanded',String(opened));
  const toggle=()=>{if(opened)close(true);else{editing.current=true;setOpened(true)}};
  dock?.addEventListener('click',toggle);return ()=>dock?.removeEventListener('click',toggle)
 },[opened]);
 useLayoutEffect(()=>{if(!opened)return;const input=box.current?.querySelector('input');if(!input)return;input.focus({preventScroll:true});if(q.value){Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,q.value);input.dispatchEvent(new Event('input',{bubbles:true}));input.select()}},[opened,q]);
 useEffect(()=>{if(!opened)return;function outside(e){if(!box.current?.contains(e.target)&&!e.target.closest('[data-control=topTools],.privacyToggle,.dockSearch'))close(false)}document.addEventListener('pointerdown',outside,true);return ()=>document.removeEventListener('pointerdown',outside,true)},[opened]);
 if(!opened)return <span ref={trigger}><button type="button" className="librarySearchButton" aria-label="搜索片库" onClick={()=>{editing.current=true;setIssue('');setOpened(true)}}><Icon name="search"/><span className="searchCaption">{q.value||'片名、编号或演员'}</span></button></span>;
 return <div ref={box} className="cinemaSearch" onKeyDownCapture={e=>{if(e.key==='Escape'){e.stopPropagation();e.preventDefault();close(true)}}} onBlur={e=>{if(e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget)&&!e.relatedTarget.closest('[data-control=topTools],.privacyToggle,.dockSearch'))close(false)}}>
 <GlassSearch label="搜索片库" placeholder="片名、编号或演员" layers={layers} limit={12} tempo="quick" tint={.94} blur={5.5} className="w-full" empty={issue||'没有匹配项'} onQueryChange={update}
 onAction={(item,layer)=>{close(false);if(item.kind==='actors')return window.openActor(item.record);if(item.collection)return window.serverBrowse.openCollection(item.record);restoreResults.current=true;return window.openVideo(Number(item.record),true).then(result=>{if(result===false)restoreResults.current=false;return result},err=>{restoreResults.current=false;throw err})}}/>
 <div className="searchScopes" aria-label="搜索范围">{[['all','全部'],['movies','影片'],['actors','演员']].map(([value,name])=><button type="button" key={value} aria-pressed={scope===value} onClick={()=>{setScope(value);box.current?.querySelector('input')?.focus()}}>{name}</button>)}</div>
 </div>;
}
// Keep the native top-layer dialog and its controls, focus lifecycle and preference listeners.
export function AppearancePanel({native}){
 const anchor=useRef(null),header=native[0],dialog=header.closest('dialog');
 useLayoutEffect(()=>{const body=dialog.querySelector('.dialogBody'),next=body.nextSibling;anchor.current.append(body);return ()=>dialog.insertBefore(body,next?.parentNode===dialog?next:null)},[dialog]);
 return <GlassDialog open modal={false} onOpenChange={open=>{if(!open)dialog.close()}}><GlassDialogContent inline dim={0} tint={.93} className="officialPopup cinemaAppearancePane"><GlassDialogTitle>外观</GlassDialogTitle><div className="cinemaPrefs" ref={anchor}/><GlassDialogFooter><GlassDialogClose variant="solid" className="bg-[#574661]! text-white! dark:bg-[#e4d7eb]! dark:text-[#2a2130]!" onClick={()=>dialog.close()}>完成</GlassDialogClose></GlassDialogFooter></GlassDialogContent></GlassDialog>;
}
