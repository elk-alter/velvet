const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
 const b=await chromium.launch({channel:process.env.VELVET_BROWSER_CHANNEL||'msedge',args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  for(const [device,width,height] of [['desktop',1280,800],['phone',390,844]])for(const tone of ['light','dark']){
   console.log(device,tone);const p=await b.newPage({viewport:{width,height},hasTouch:device==='phone',colorScheme:tone});
   p.setDefaultTimeout(20000);
   const clickPlay=async()=>{
    const play=p.locator('#detail [data-control=play] button');
    await play.waitFor({timeout:5000}).catch(async e=>{throw Error(e.message+JSON.stringify(await p.evaluate(()=>({html:document.documentElement.outerHTML.slice(0,220),open:detail.open,action:document.querySelector('.playback-actions')?.innerHTML.slice(0,450),controls:[...document.querySelectorAll('.officialGlass')].map(el=>el.dataset.control)})))+' '+issues.join(';'))});
    await play.click();
   };
   const issues=[];p.on('pageerror',e=>issues.push(e.message));
   await p.addInitScript(t=>{localStorage.setItem('velvet-appearance','glass');localStorage.setItem('velvet-theme',t)},tone);
   const shot=async id=>{await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(100);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'overflow at '+id);
    await p.screenshot({path:path.join(process.env.GLASS_OUTPUT,[device,tone,id].join('-')+'.jpg'),quality:88,animations:'disabled'})};
   await p.goto(process.env.VELVET_TEST_LOCAL);
   await p.locator('.glassFeature:not([hidden]) h2').waitFor();await p.locator('.movieCard').first().waitFor();await p.waitForFunction(()=>{const i=document.querySelector('.glassFeature img');return i.complete&&i.naturalWidth>0});await p.waitForFunction(()=>[...document.querySelectorAll('#grid .picture img')].filter(i=>i.getBoundingClientRect().top<innerHeight).every(i=>i.complete&&i.naturalWidth));await shot('02');
   assert.ok((await p.locator('.glassFeature img').getAttribute('src')).endsWith('-cover.jpg'));
   if(device==='phone'&&tone==='light'){
    assert.equal(await p.locator('.atlasWord').evaluate(e=>getComputedStyle(e).color),'rgb(255, 255, 255)');
   }
   if(device==='desktop'){
    const toggle=p.locator('[data-control=sidebar] button'), side=p.locator('body>aside');
    const material=element=>element.evaluate(e=>{
     const s=getComputedStyle(e);return [s.backgroundColor,s.backgroundImage,s.backdropFilter];
    });
    const backdrop=()=>p.evaluate(()=>{
     const s=getComputedStyle(document.querySelector('.libraryScenery'));return [s.backgroundImage,s.backgroundPosition,s.width,s.height];
    });
    const openMaterial=await material(side), openBackdrop=await backdrop();
    await toggle.click();await p.waitForFunction(()=>document.querySelector('[data-control=sidebar] button').getAttribute('aria-expanded')==='false');
    assert.deepEqual(await material(side),openMaterial);assert.ok(await toggle.getAttribute('data-glass-host')!==null);assert.deepEqual(await backdrop(),openBackdrop);
    await toggle.click();await side.waitFor();
   }
   await p.locator('[data-control=topTools] button[aria-pressed]').last().click({noWaitAfter:true});await p.waitForFunction(()=>document.querySelector('.glassFeature').hidden);await p.locator('[data-control=topTools] button[aria-pressed]').last().click();
   if(device==='desktop'&&tone==='light'){
    const filter=p.getByRole('button',{name:'打开筛选',exact:true});
    await filter.click();
    await p.getByRole('radio',{name:'4K+',exact:true}).click();
    await p.getByRole('button',{name:'取消',exact:true}).click();
    assert.equal(await p.locator('#resolution').inputValue(),'0');
    await filter.click();
    await p.getByRole('radio',{name:'4K+',exact:true}).click();
    await p.getByRole('button',{name:'应用',exact:true}).click();
    assert.equal(await p.locator('#resolution').inputValue(),'2160');
    await filter.click();
    await p.getByRole('radio',{name:'不限',exact:true}).click();
    await p.getByRole('button',{name:'应用',exact:true}).click();
   }
   const favoritesReady=()=>p.waitForFunction(()=>{
    const works=[...document.querySelectorAll('#grid .movieCode>span:first-child')].map(el=>el.textContent.trim()).sort();
    return mode==='favorite'&&$('grid').getAttribute('aria-busy')==='false'&&works.join(',')==='DEMO-006,DEMO-012'&&document.querySelector('.glassFeature').hidden;
   });
   await p.getByRole('radiogroup',{name:'观看筛选'}).getByRole('radio',{name:'已收藏',exact:true}).click();await favoritesReady();
   await p.reload();await favoritesReady();
   await p.getByRole('radiogroup',{name:'观看筛选'}).getByRole('radio',{name:'全部',exact:true}).click();await p.waitForFunction(()=>mode==='all'&&$('grid').getAttribute('aria-busy')==='false');
   await p.evaluate(()=>openVideo(6,true));await p.locator('#filmCreditLinks [data-kind=actor]').first().waitFor();await p.locator('#shots img').first().waitFor({state:'attached'});await shot('12');
   await p.locator('#detail .atlasSceneLink').click();
   const lightbox=p.locator('#artworkLightbox:modal');await lightbox.waitFor();
   if(!await lightbox.evaluate(el=>el.classList.contains('artworkSingle'))){
    const before=await lightbox.locator('img').getAttribute('src');
    await lightbox.getByRole('button',{name:'下一张',exact:true}).click();
    assert.notEqual(await lightbox.locator('img').getAttribute('src'),before);
   }
   await p.keyboard.press('Escape');
   const id=Number(process.env.GLASS_PART);
   await p.evaluate(id=>openVideo(id,true),id);
   await clickPlay();await p.locator('.playbackStage:modal').waitFor();
   await p.waitForFunction(()=>$('player').readyState>=2&&!$('player').paused);
   await shot('15');
   if(device==='desktop'&&tone==='light'){
    await p.locator('#filmPlayback').getByRole('button',{name:'画中画',exact:true}).click();
    await p.waitForFunction(()=>document.pictureInPictureElement===$('player'));
    await p.locator('.playbackStage:modal .privacyToggle').click();
    await p.waitForFunction(()=>!document.pictureInPictureElement&&$('player').disablePictureInPicture&&$('player').paused);
    assert.equal(await p.locator('#filmPlayback').getByRole('button',{name:'画中画',exact:true}).count(),0);
    await p.locator('.playbackStage:modal .privacyToggle').click();
   }
   const subs=p.locator('#playbackSubtitles select');
   await subs.locator('option').nth(1).waitFor({state:'attached'});
   await subs.selectOption({index:1});
   await p.evaluate(()=>{const v=window.testLive=$('player');v.pause();v.currentTime=101;v.playbackRate=1.25;v.volume=.35});
   await p.waitForFunction(()=>!window.testLive.seeking&&window.testLive.currentTime>=100);
   await p.locator('#filmPlayback').getByRole('button',{name:'网页小窗'}).click();
   await p.locator('.floatingPlayer video').waitFor();await p.waitForFunction(()=>!detail.open);
   await p.locator('.floatingPlayer').getByRole('button',{name:'还原'}).waitFor();
   await p.getByRole('button',{name:'搜索片库',exact:true}).click();await p.locator('[data-control=search] input').fill('列车');await p.keyboard.press('Escape');await p.waitForFunction(()=>document.querySelectorAll('#grid .movieCard').length<10);
   await p.evaluate(()=>openVideo(3,true));await p.locator('dialog#detail[open]').waitFor();
   await p.waitForFunction(()=>selected?.id===3);
   const written=p.waitForRequest(r=>r.url().endsWith('/api/progress')&&r.postDataJSON()?.id===id&&Math.abs(r.postDataJSON().position-106)<1);
   await p.locator('.floatingPlayer video').evaluate(v=>v.currentTime=106);
   await written;await shot('15b');
   await p.locator('.floatingPlayer').getByRole('button',{name:'还原'}).click();
   await p.locator('.playbackStage:modal').waitFor();
   const restored=await p.evaluate(()=>({id:selected.id,same:$('player')===window.testLive,t:$('player').currentTime,rate:$('player').playbackRate,volume:$('player').volume,paused:$('player').paused,subtitle:$('player').textTracks[0]?.mode}));
   assert.equal(restored.id,id);assert.equal(restored.same,true);assert.equal(restored.subtitle,'showing');assert.equal(restored.rate,1.25);assert.equal(restored.volume,.35);assert.equal(restored.paused,true);assert.ok(Math.abs(restored.t-106)<2);
   await p.locator('#filmPlayback').getByRole('button',{name:'网页小窗'}).click();
   await p.waitForFunction(()=>!detail.open);
   await p.evaluate(()=>openVideo(3,true));await clickPlay();
   await p.waitForFunction(()=>$('player').getAttribute('src')==='/media/3'&&$('player').readyState>=2);
   assert.equal(await p.locator('.floatingPlayer').count(),0);
   await p.locator('.playbackStage:modal').getByRole('button',{name:'关闭播放器'}).click();await p.keyboard.press('Escape');
   if(device==='desktop'&&tone==='light'){
    await p.evaluate(()=>openVideo(6,true));
    await clickPlay();
    await p.waitForFunction(()=>$('player').readyState>=2&&!$('player').paused);
    await p.evaluate(()=>{const v=$('player');v.currentTime=v.duration-.15});
    await p.waitForFunction(id=>selected.id===id&&$('player').getAttribute('src')==='/media/'+id&&!$('player').paused,id);
    await p.locator('.playbackStage:modal').getByRole('button',{name:'关闭播放器'}).click();await p.keyboard.press('Escape');
   }
   await p.evaluate(()=>showActors());await p.locator('#actorsGrid .actorCard').first().waitFor();await shot('08');
   await p.evaluate(()=>showCategories());await p.locator('.categoryTabs [role=radio]').filter({hasText:'厂商'}).click();
   await p.locator('#categoryResults .categoryCard').first().waitFor();await shot('10');
   await p.evaluate(()=>goManage('auto-archive'));await p.locator('#archiveMode').waitFor();await shot('35');
   assert.deepEqual(issues,[]);await p.close();
  }
  const older=await b.newPage({viewport:{width:390,height:844}});
  console.log('Compatibility playback');older.setDefaultTimeout(8000);await older.addInitScript(()=>{localStorage.setItem('velvet-appearance','glass');Object.defineProperty(Element.prototype,'moveBefore',{value:undefined,configurable:true})});
  await older.goto(process.env.VELVET_TEST_LOCAL);await older.locator('#grid .movieCard').first().waitFor();
  const origin=Number(process.env.GLASS_PART);
  await older.evaluate(id=>openVideo(id,true),origin);
  await older.locator('#detail [data-control=play] button').click();
  await older.waitForFunction(()=>$('player').readyState>=2&&!$('player').paused);
  await older.evaluate(()=>{const v=$('player');v.pause();v.currentTime=117;v.playbackRate=1.5});
  await older.locator('#filmPlayback').getByRole('button',{name:'网页小窗'}).click();
  await older.waitForFunction(()=>document.querySelector('.floatingPlayer video')?.currentTime>=116&&!detail.open);
  await older.evaluate(()=>openVideo(3,true));await older.getByRole('button',{name:'还原小窗'}).click();
  await older.waitForFunction(id=>selected.id===id&&Math.abs($('player').currentTime-117)<2&&$('player').paused&&$('player').playbackRate===1.5,origin).catch(async e=>{throw Error(e.message+' '+JSON.stringify(await older.evaluate(()=>({id:selected?.id,time:$('player').currentTime,rate:$('player').playbackRate,paused:$('player').paused,src:$('player').getAttribute('src'),mini:!!document.querySelector('.floatingPlayer'),open:detail.open,stage:!!document.querySelector('.playbackStage:modal')}))))});
  assert.equal(await older.locator('.floatingPlayer,.floatingReturn').count(),0);
  await older.close();
  console.log('Glass: four viewports, real part 2, live decoder, progress file ID, subtitles/rate, next part, replacement, privacy, artwork, actors, categories and archive.');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
