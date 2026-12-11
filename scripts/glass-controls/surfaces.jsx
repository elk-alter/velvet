import {useLayoutEffect,useRef} from 'react';
import {GlassTabs} from './components/liquid-glass/glass-tabs';
function RailIcon({source}){
 const ref=useRef(null);
 useLayoutEffect(()=>{const svg=source.cloneNode(true);svg.setAttribute('aria-hidden','true');ref.current.replaceChildren(svg)},[source]);
 return <span className="railGlyph" ref={ref}/>;
}
export function RailTabs({native,vertical=true}){
 const row=useRef(null);
 const options=native.map((el,i)=>({value:String(i),label:el.dataset.manage==='overview'?'管理概览':el.textContent.trim()||el.title,icon:el.querySelector('svg')?<RailIcon source={el.querySelector('svg')}/>:undefined}));
 const index=vertical?native.findIndex(el=>el.getAttribute('aria-current')==='page'):
  native.findIndex(el=>el.getAttribute('aria-current')==='page'||el.classList.contains('active')||el.getAttribute('aria-pressed')==='true');
 const nav=native[0].closest('nav');
 const groupName=nav?.getAttribute('aria-label') || (nav?.classList.contains('categoryTabs')?'分类':native[0].closest('#filmGalleryFilters')?'图片类型':'管理');
 const choose=i=>native[Number(i)]?.click();
 useLayoutEffect(()=>{row.current?.querySelector('[role=radiogroup]')?.setAttribute('aria-orientation',vertical?'vertical':'horizontal')},[vertical]);
 return <div ref={row} className={vertical?"cinemaRailTabs":"cinemaSectionTabs"} onKeyDownCapture={e=>{
  if(!vertical||!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
  const buttons=[...row.current.querySelectorAll('[role=radio]')],at=buttons.indexOf(document.activeElement);
  const next=e.key==='Home'?0:e.key==='End'?buttons.length-1:(at+(e.key==='ArrowUp'?-1:1)+buttons.length)%buttons.length;
  e.preventDefault();e.stopPropagation();buttons[next].focus();choose(next);
 }} onClickCapture={e=>{
  const button=e.target.closest('[role=radio]');if(!vertical&&button?.getAttribute('aria-checked')==='true')choose(index);
 }}>
  {vertical ? <div role="radiogroup" aria-label={groupName} aria-orientation="vertical">
   {options.map((option,i)=><button key={option.value} type="button" role="radio"
    aria-checked={index===i} tabIndex={i===Math.max(0,index)?0:-1} disabled={native[i].disabled}
    onClick={()=>choose(i)}>{option.icon}<span>{option.label}</span></button>)}
  </div> : <GlassTabs size="lg" aria-label={groupName} options={options} value={index<0?'':String(index)} onValueChange={choose}/>}
 </div>;
}
