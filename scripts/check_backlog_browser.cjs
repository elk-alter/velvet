const { chromium } = require('playwright');
const assert = require('node:assert/strict');

(async () => {
 const browser = await chromium.launch({channel:process.env.VELVET_BROWSER_CHANNEL || 'msedge'});
 try {
  const page = await browser.newPage({viewport:{width:390,height:844}});
  await page.goto(process.env.VELVET_TEST_LOCAL+'/?manage=storage-files');
  await page.getByRole('button',{name:'选择全部匹配文件'}).click();
  await page.getByRole('button',{name:'批量修正分集或合集'}).click();
  await page.locator('#backlogName').fill('Example Series');
  await page.locator('#backlogStart').fill('1');
  await page.getByRole('button',{name:'预览修正'}).click();
  const paths = await page.locator('#backlogPreview strong').allTextContents();
  if (!paths.length) await page.locator('#backlogApply').waitFor();
  assert.deepEqual(await page.locator('#backlogPreview strong').allTextContents(),['Example Series/VIDEO2.mp4','Example Series/VIDEO10.mp4']);
  await page.getByRole('button',{name:'确认保存整理建议'}).click();
  await page.locator('#backlogApply').waitFor({state:'hidden'});
  await page.reload();
  await page.getByRole('button',{name:'修正记录',exact:true}).click();
  await page.getByRole('button',{name:'撤销本批修正'}).click();
  await page.getByRole('button',{name:'确认恢复本批之前的建议'}).click();
  await page.locator('#toolDialog').waitFor({state:'hidden'});
  await page.setViewportSize({width:1280,height:800});
  await page.getByRole('button',{name:'选择全部匹配文件'}).click();
  await page.getByRole('button',{name:'为所选文件制定计划'}).click();
  await page.getByText('按目录估算',{exact:false}).click();
  await page.getByText(/Incoming \/ Example Series/).waitFor();
  await page.goto(process.env.VELVET_TEST_LOCAL+'/?manage=storage');
  await page.getByRole('button',{name:'跨盘重复与版本比较'}).click();
  await page.getByText('历史内容哈希相同').waitFor();
  await page.getByRole('button',{name:'在硬盘文件中定位'}).first().click();
  await page.locator('.diskPhysicalCheckbox').first().waitFor();
  assert.equal(await page.locator('.diskPhysicalCheckbox').count(),1);
  console.log('390px batch review, refresh and undo; desktop scope and exact comparison passed');
 } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
