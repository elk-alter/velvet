const {chromium}=require('playwright');
const path=require('node:path');
const assert=require('node:assert/strict');
const phase=process.env.CINEMA_PHASE;
(async()=>{
 const browser=await chromium.launch({channel:'msedge'});
 try{
  for(const [label,width,height] of [['desktop',1280,800],['phone',390,844]]){
   if(label!==process.env.CINEMA_VIEWPORT)continue;
   const page=await browser.newPage({viewport:{width,height},hasTouch:label==='phone',colorScheme:'dark',reducedMotion:'reduce'});
   page.setDefaultTimeout(6000);
   page.on('pageerror',error=>console.error('Browser error:',error.message));
   const save=name=>page.screenshot({path:path.join(process.env.CINEMA_OUTPUT,[phase,label,name].join('-')+'.png'),animations:'disabled'});
   await page.goto(process.env.VELVET_TEST_LOCAL);
   const card=page.locator('.movieCard').first();
   await card.waitFor();
   await page.waitForFunction(()=>[...document.querySelectorAll('.picture img')].filter(e=>e.getBoundingClientRect().top<innerHeight).every(e=>e.complete&&e.naturalWidth));
   await save('library');
   await page.evaluate(()=>openVideo(6,true));
   await page.locator('#detail[open] #shots img').first().waitFor({state:'attached'});
   await page.waitForFunction(()=>document.querySelector('#coverPreview').complete);
   await save('detail');
   console.log(label,phase,'first card Y',Math.round((await card.boundingBox()).y));
   if(phase==='after'){
    const linked=page.locator('#filmCreditLinks'),play=page.locator('.playback-actions .accent');
    const hasFirstScreen=async loc=>{const rect=await loc.boundingBox();assert.ok(rect&&rect.y>=0&&rect.y+rect.height<=height,'首屏 '+await loc.textContent())};
    for(const loc of [play,...['actor','studio','series'].map(k=>linked.locator('[data-kind="'+k+'"]').first())])await hasFirstScreen(loc);
    await linked.locator('summary').focus();await page.keyboard.press('Enter');
    assert.equal(await linked.locator('[data-kind=actor]:visible').count(),6);
    await linked.locator('summary').click();
    await page.locator('#versionSelect').selectOption('36');
    await page.waitForFunction(()=>selected.id===36&&document.querySelector('#filmSummary').textContent.includes('1080'));
    await page.locator('#versionSelect').selectOption('6');
    await page.waitForFunction(()=>selected.id===6);
    await play.click();
    await page.waitForFunction(()=>{const p=document.querySelector('#player');return !p.paused&&p.currentTime>=1125&&p.currentTime<1140},null,{timeout:12000});
    await page.keyboard.press('Escape');
    await page.locator('#detail').waitFor({state:'hidden'});
    await page.evaluate(()=>{$('sort').value='new';changePageSize(24);setMode('unwatched')});
    await page.waitForFunction(()=>maxpage===2);
    await page.locator('#bottomPagination [aria-label="第 2 页"]').click();
    const sourceCard=page.locator('.movieCard[data-video-id="6"] .movieCardOpen');
    await page.waitForFunction(()=>$('grid').getAttribute('aria-busy')==='false'&&page===2);
    await sourceCard.waitFor();await sourceCard.scrollIntoViewIfNeeded();await sourceCard.focus();
    await sourceCard.press('Enter');
    await page.locator('#detail[open] #filmCreditLinks [data-kind=actor]').first().waitFor();
    const originIds=await page.locator('#grid [data-video-id]').evaluateAll(cards=>cards.map(card=>card.dataset.videoId));
    const originScroll=await page.evaluate(()=>scrollY);
    assert.ok(originScroll>0,'fixture must open a scrolled library');
    for(const [kind,expected] of [['actor',[3,6]],['studio',[3,6]],['series',[4,6]]]){
     const trigger=linked.locator('[data-kind="'+kind+'"]').first();
     await trigger.focus();
     await page.locator('#detail .dialogBody').evaluate(el=>{el.scrollTop=64});
     const detailOffset=await page.locator('#detail .dialogBody').evaluate(el=>el.scrollTop);
     assert.ok(detailOffset>0,'fixture must navigate from a scrolled detail');
     await trigger.press('Enter');
     await page.waitForFunction(ids=>JSON.stringify([...document.querySelectorAll('#grid [data-video-id]')].map(c=>Number(c.dataset.videoId)).sort((a,b)=>a-b))===JSON.stringify(ids),expected).catch(async e=>{throw Error(kind+' '+JSON.stringify(await page.evaluate(()=>({mode,actor:currentActor,facet:activeCatalogFacet,cards:[...document.querySelectorAll('#grid .movieCard')].map(c=>[c.dataset.videoId,c.querySelector('b').innerText]),summary:$('filterSummary').innerText,dialogs:[...document.querySelectorAll('dialog[open]')].map(d=>d.id),focus:document.activeElement.outerHTML.slice(0,140),dirty:$('editDirty').textContent,view:history.state,open:detail.open})))+' '+e.message)});
     assert.equal(await page.evaluate(()=>mode),'all');
     const chip=page.locator('#filterSummary [data-filter]').first();
     assert.ok((await chip.innerText()).includes({actor:'林秋（北）',studio:'岸线影业',series:'山海之间'}[kind]));
     if(kind==='series'){
      await page.locator('#q').fill('月台尽头');
      await page.waitForFunction(()=>document.querySelectorAll('#grid .movieCard').length===1);
      await page.locator('#filterSummary [data-filter=facet]').click();
      await page.waitForFunction(()=>!document.querySelector('#filterSummary [data-filter=facet]'));
      assert.equal(await page.locator('#q').inputValue(),'月台尽头');
     }
     if(kind==='studio')await page.goBack();
     else await page.locator('#filterSummary').getByRole('button',{name:/返回原影片/}).click();
     await trigger.waitFor();
     assert.equal(await page.evaluate(()=>selected.id),6);
     await page.waitForFunction(y=>Math.abs(document.querySelector('#detail .dialogBody').scrollTop-y)<4,detailOffset);
    }
    await page.goBack();
    await page.locator('#detail').waitFor({state:'hidden'});
    await page.waitForFunction(()=>mode==='unwatched'&&page===2&&$('grid').getAttribute('aria-busy')==='false');
    assert.deepEqual(await page.locator('#grid [data-video-id]').evaluateAll(cards=>cards.map(card=>card.dataset.videoId)),originIds);
    // A shorter final row can put the former offset below the end of the restored document.
    await page.waitForFunction(y=>Math.abs(scrollY-Math.min(y,document.documentElement.scrollHeight-innerHeight))<6,originScroll);
    assert.equal(await page.evaluate(()=>document.activeElement.closest('.movieCard')?.dataset.videoId),'6');
    const missing=await page.evaluate(async()=>{await openVideo(1,true);return document.querySelector('#filmCreditLinks').hidden});
    assert.equal(missing,true);
    await page.keyboard.press('Escape');await page.locator('#detail').waitFor({state:'hidden'});
    await page.evaluate(()=>{applyTheme('light');setPrivacyMode(true)});
    await page.evaluate(()=>openVideo(6,true));
    await page.waitForFunction(()=>document.querySelector('.cinemaBackdrop')?.getAttribute('src'));
    for(const sel of ['.cinemaBackdrop','#coverPreview','#shots img','#grid .picture img']){
     const hidden=await page.locator(sel).first().evaluate(el=>{const cs=getComputedStyle(el);return cs.display==='none'||cs.visibility==='hidden'||Number(cs.opacity)===0||!el.getClientRects().length});
     assert.ok(hidden,'隐私遮图 '+sel);
    }
    assert.equal(await page.locator('html').getAttribute('data-theme'),'light');
    await page.evaluate(()=>setPrivacyMode(false));
    await hasFirstScreen(play);
    await save('detail-light');
   }
   await page.close();
  }
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
