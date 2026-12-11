// Browser acceptance of the default navigation and read-only import preview.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

(async () => {
 const browser = await chromium.launch({channel:process.env.VELVET_BROWSER_CHANNEL || 'msedge'});
 try {
  for (const [device,width,height] of [['desktop',1280,800],['phone',390,844]]) {
   for (const tone of ['light','dark']) {
    const p=await browser.newPage({viewport:{width,height},colorScheme:tone,hasTouch:device==='phone'});
    const shot=id=>p.screenshot({path:path.join(process.env.ATLAS_OUTPUT,`ux-${device}-${tone}-${id}.png`),animations:'disabled'});
    await p.goto(process.env.VELVET_TEST_LOCAL);
    await p.locator('#grid .movieCard').first().waitFor();
    assert.equal(await p.locator('html').getAttribute('data-material'),'classic');
    const nav=p.locator(device==='phone'?'.atlasTabs':'#managerLinks').getByRole('button',{name:'管理',exact:true});
    await nav.click();
    await p.locator('.managementDestinations').waitFor();
    await shot('management');
    await p.locator('.managementDestinations button').filter({hasText:'硬盘与归档'}).click();
    await p.locator('.managerBody[data-route=storage] .diskHomeActions').first().waitFor();
    await p.locator('.managerBack').click();
    await p.locator('.managementDestinations').waitFor();
    await p.locator('.managerBack').click();
    await p.locator('#grid .movieCard').first().waitFor();
    await p.evaluate(()=>openVideo(6,true));
    await p.locator('#filmCreditLinks [data-kind=studio]').first().waitFor();
    for(const sel of ['#detail .playback-actions .accent','#filmCreditLinks [data-kind=studio]']){
     const box=await p.locator(sel).first().boundingBox();
     assert.ok(box && box.y>=0 && box.y+box.height<=height,sel+' must be visible in first viewport');
    }
    await p.locator('.versionComparison summary').click();
    await p.locator('.versionComparisonTable td').first().waitFor();
    await p.locator('.versionComparisonTable').scrollIntoViewIfNeeded();
    if(device==='phone')assert.equal(await p.locator('.versionComparisonTable td').first().evaluate(el=>getComputedStyle(el).display),'grid');
    await shot('13');
    await p.keyboard.press('Escape');
    await p.evaluate(()=>folderDialog.showModal());
    await p.locator('#manualFolder summary').click();
    await p.locator('#folderPath').fill(process.env.VELVET_TEST_TARGET+'/Missing');
    await p.locator('#folderError').waitFor();
    assert.ok(await p.locator('#importFolderButton').isDisabled());
    await p.locator('#folderPath').fill(process.env.VELVET_TEST_TARGET);
    await p.waitForFunction(()=>!document.getElementById('importFolderButton').disabled);
    await shot('61');
    await p.locator('#folderDialog').getByRole('button',{name:'取消'}).click();
    await p.evaluate(()=>goManage('library-new'));
    await p.locator('#mlPath').waitFor();
    assert.ok(await p.locator('#mlExclude').isHidden());
    await shot('library-new');
    await p.evaluate(()=>goManage('backups'));
    await p.getByRole('heading',{name:'检查与恢复应用数据'}).waitFor();
    await shot('backups');
    await p.close();
   }
  }
  console.log('Default layout passed at 1280x800 and 390x844 in light and dark: management return, first-screen controls, version comparison, invalid and cancelled import.');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
