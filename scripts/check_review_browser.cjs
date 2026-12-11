const {chromium}=require('playwright');
const assert=require('node:assert/strict');

(async()=>{
 const browser=await chromium.launch({channel:process.env.VELVET_BROWSER_CHANNEL||'msedge'});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const scope=process.env.VELVET_RETRY_TEST_SCOPE;
  if(scope==='selected'||scope==='page'){
   await page.goto(process.env.VELVET_TEST_LOCAL+'/?manage=tasks&m_status=failed');
   const available=page.locator('input[data-retry-job]');await available.first().waitFor();
   if(scope==='selected')await available.first().check();
   const included=scope==='selected'?available.first():available;
   const codes=await included.evaluateAll(inputs=>inputs.map(i=>i.closest('tr').querySelector('strong').textContent.trim()));
   const review=page.locator(scope==='selected'?'#managerRetrySelected':'#managerRetryPage');
   await review.click();await page.locator('#toolDialog').getByText(new RegExp('可重试 '+codes.length+' 项')).waitFor();
   await page.locator('#toolDialog').getByRole('button',{name:'取消'}).click();
   await review.click();await page.locator('#submitRetryScope').click();
   await page.getByText(new RegExp('已提交 '+codes.length+' / '+codes.length)).waitFor();
   require('node:fs').writeFileSync(process.env.VELVET_RETRY_TEST_RECEIPT,JSON.stringify(codes));return;
  }
  await page.goto(process.env.VELVET_TEST_LOCAL);
  const card=page.locator('.movieCard').first();
  await card.waitFor();
  const picture=await card.locator('.picture').boundingBox(),width=(await page.locator('#q').boundingBox()).width;
  const footer=await page.locator('.atlasTabs').boundingBox();
  assert.ok(picture.y+picture.height<=footer.y&&width>=210,JSON.stringify({picture,width,footer}));
  await page.locator('#resumeLatest').click();
  await page.locator('#detail[open]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#recentlyAdded').click();
  await page.waitForFunction(()=>document.querySelector('#sort').value==='added'&&document.querySelector('.movieCard')?.textContent.includes('TEST-055'));
  await page.setViewportSize({width:1280,height:850});
  await page.goto(process.env.VELVET_TEST_LOCAL+'/?manage=tasks&m_status=failed');
  const button=page.getByRole('button',{name:'重试',exact:true}).first();
  await button.focus();
  const key=await button.evaluate(el=>el.closest('tr').dataset.job);
  for(let cycle=0;cycle<2;cycle++){
   await page.waitForResponse(r=>r.url().includes('/api/amane-jobs?'));
   await page.waitForTimeout(90);
   assert.equal(await page.evaluate(()=>document.activeElement.closest('tr')?.dataset.job),key);
   assert.equal(await page.evaluate(()=>document.activeElement.textContent),'重试');
  }
  const one=page.locator('input[data-retry-job]').first();await one.check();await page.locator('#managerRetrySelected').click();
  await page.locator('#toolDialog').getByText(/可重试 1 项/).waitFor();await page.locator('#toolDialog').getByRole('button',{name:'取消'}).click();
  const pageSize=await page.locator('input[data-retry-job]').count();await page.locator('#managerRetryPage').click();
  await page.locator('#toolDialog').getByText(new RegExp('可重试 '+pageSize+' 项')).waitFor();await page.locator('#toolDialog').getByRole('button',{name:'取消'}).click();
  await page.locator('#managerRetryFiltered').click();
  const modal=page.locator('#toolDialog[open]');
  await modal.getByText(/可重试 52 项 · 已排队或执行中 1 项 · 需人工处理 3 项/).waitFor();
  await modal.locator('#submitRetryScope').click();
  await page.waitForResponse(r=>r.url().includes('/api/amane-jobs?'));
  await page.reload();
  await page.getByText(/已提交 52 \/ 52/).waitFor();
  await page.goto(process.env.VELVET_TEST_LOCAL+'/?manage=auto-archive');
  await page.locator('#archiveMode').selectOption('move');
  await page.locator('#archiveOptions summary').click();
  await page.locator('#archiveLayout').selectOption('code');
  await page.locator('#archiveTarget').fill(process.env.VELVET_TEST_TARGET);
  await page.locator('#archiveInspect').click();
  await page.getByText(/可处理 57 · 待确认 0/).waitFor();
  await page.locator('[data-select-work]').first().check();
  await page.locator('#archiveNext').click();
  await page.getByText('51–57 / 57').waitFor();
  await page.locator('[data-select-work]').first().check();
  await page.getByRole('button',{name:'仅预览已选 2 部'}).click();
  await page.getByText(/可处理 2 · 待确认 0/).waitFor();
  await page.reload();
  await page.locator('#archiveInspect').click();
  await page.getByText(/可处理 2 · 待确认 0/).waitFor();
  await page.locator('#archiveMigration').click();
  await page.getByText(/2 个视频、2 个专属附件/).waitFor();
  assert.equal(await page.locator('#migrationConfirm').isDisabled(),true);
  await page.locator('#migrationCancel').click();
  console.log(JSON.stringify({selected_after_refresh:2,first_card_y:picture.y,search_input_width:width,poll_cycles:2,submitted:52}));
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
