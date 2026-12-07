const { chromium } = require('playwright');
const assert = require('node:assert/strict');

(async () => {
 const browser = await chromium.launch({ channel: process.env.VELVET_BROWSER_CHANNEL || 'msedge', headless:true });
 try {
  const page = await browser.newPage({viewport:{width:390,height:844}});
  await page.goto(process.env.VELVET_TEST_LOCAL+'/?manage=auto-archive');
  await page.locator('#archiveTarget').fill(process.env.VELVET_TEST_TARGET);
  await page.locator('#archiveInspect').click();
  await page.locator('#archiveEnable').waitFor();
  assert.match(await page.locator('#archivePreview').innerText(), /1 个可自动归档/);
  await page.locator('#archiveEnable').click();
  await page.getByRole('button',{name:'暂停新增任务'}).waitFor();
  await page.reload();
  await page.getByRole('button',{name:'暂停新增任务'}).click();
  await page.getByText('已暂停生成新任务').waitFor();
  await page.setViewportSize({width:1280,height:800});
  await page.reload();
  assert.equal(await page.locator('#archiveTarget').inputValue(),process.env.VELVET_TEST_TARGET);
  console.log('390px and desktop: preview, enable, refresh, pause and persistence passed');
 } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});
