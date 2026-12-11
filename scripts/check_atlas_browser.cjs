(async function(){
 const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
 const browser=await chromium.launch({channel:process.env.VELVET_BROWSER_CHANNEL||'msedge'});
 const before=process.env.ATLAS_PHASE==='before';
 try{
 for(const [device,width,height] of [['desktop',1280,800],['phone',390,844],['wide',1440,900],['tablet',820,1180]]){
  for(const theme of ['dark','light']){
   const page=await browser.newPage({viewport:{width,height},colorScheme:theme,reducedMotion:'reduce',hasTouch:device==='phone'});
   const issues=[];page.on('pageerror',e=>issues.push(e.message));page.setDefaultTimeout(7000);
   const save=async(name)=>{await page.screenshot({path:path.join(process.env.ATLAS_OUTPUT,[process.env.ATLAS_PHASE,device,theme,name].join('-')+'.png'),animations:'disabled'})};
   await page.goto(process.env.VELVET_TEST_LOCAL);await page.locator('#grid .movieCard').first().waitFor();
   await page.waitForFunction(()=>[...document.querySelectorAll('.picture img')].filter(i=>i.getBoundingClientRect().top<innerHeight).every(i=>i.complete&&i.naturalWidth));
   if(!before){await page.locator('#resumeLatest').waitFor();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'片库溢出 '+device)}
   await save('library');await page.evaluate(()=>openVideo(6,true));await page.locator('#shots img').first().waitFor({state:'attached'});await save('detail');
   if(!before&&theme==='dark'&&['desktop','phone'].includes(device)){
    await page.locator('#detail [onclick="internalPlay()"]').click();await page.waitForFunction(()=>$('player').currentTime>1100&&!$('player').paused);
    await page.evaluate(()=>{window.atlasPlayingNode=$('player');cycleTheme();cycleTheme();cycleTheme()});
    assert.ok(await page.evaluate(()=>window.atlasPlayingNode===$('player')&&!$('player').paused),'theme must preserve playback');
    if(device==='desktop'){
     const pip=page.locator('#filmPlayback .floatingControls button').first();
     if(await pip.isVisible()){await pip.click();await page.waitForFunction(()=>document.pictureInPictureElement===$('player'));await page.evaluate(()=>document.exitPictureInPicture());console.log('Native PiP enter/leave passed')}
    }
    await page.getByRole('button',{name:'网页小窗',exact:true}).click();
    await page.waitForFunction(()=>{const v=document.querySelector('.floatingPlayer video');return !detail.open&&v?.currentTime>1100&&!v.paused});await save('mini');
    await page.locator('#q').fill('列车');await page.waitForFunction(()=>document.querySelectorAll('#grid .movieCard').length<10);
    const time=await page.locator('.floatingPlayer video').evaluate(v=>{v.currentTime=1256;v.pause();return v.currentTime});
    await page.getByRole('button',{name:'还原',exact:true}).click();await page.waitForFunction(t=>detail.open&&selected.id===6&&$('player').paused&&Math.abs($('player').currentTime-t)<2,time);console.log(device,'mini seek/pause/return passed');
    await page.locator('#detail .floatingControls button').last().click();await page.locator('.floatingPlayer').waitFor();
    await page.locator('.atlasBar .privacyToggle').click();assert.equal(await page.locator('.floatingPlayer').count(),0);
    await page.locator('.atlasBar .privacyToggle').click();
    if(device==='phone'){await page.locator('.atlasHamb').click();await page.locator('aside.atlasOpen').waitFor();await page.keyboard.press('Escape');assert.ok(!(await page.locator('aside').isVisible()))}
    await page.evaluate(()=>showActors());await page.locator('#actorsGrid .actorCard').first().waitFor();await save('actors');
    await page.evaluate(()=>showCategories());await page.locator('.categoryTabs button').filter({hasText:'厂商'}).click();await page.locator('#categoryResults .categoryCard').first().waitFor();await save('categories');
    for(const route of ['discovery','libraries','library-new','duplicates','review','tasks','sources','priorities','sites','connection','network','storage','auto-archive','organization-tasks','general','rules','people','backups','ledger','lan']){
     await page.evaluate(r=>goManage(r),route);await page.locator('.managerBody[data-route="'+route+'"]').waitFor();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal overflow '+route);
     await save(route);
    }
   }
   assert.deepEqual(issues,[]);await page.close()
  }
 }
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
