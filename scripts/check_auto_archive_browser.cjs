const { chromium } = require('playwright');
const assert = require('node:assert/strict');

(async () => {
 const browser = await chromium.launch({ channel: process.env.VELVET_BROWSER_CHANNEL || 'msedge', headless:true });
 try {
  const page = await browser.newPage({viewport:{width:390,height:844}});
  await page.goto(process.env.VELVET_TEST_LOCAL+'/?manage=auto-archive');
  assert.equal(await page.locator('#archiveLayout').inputValue(),'jp-actor-film');
  await page.locator('#archiveFilmHint').waitFor();
  await page.locator('#archiveLayout').selectOption('custom');
  await page.locator('#archiveFolder').waitFor();
  await page.locator('#archiveLayout').selectOption('jp-actor-film');
  await page.locator('#archiveTarget').fill(process.env.VELVET_TEST_TARGET);
  await page.locator('#archiveInspect').click();
  await page.locator('#archiveEnable').waitFor();
  assert.match(await page.locator('#archivePreview').innerText(), /1 个可自动归档/);
  assert.match(await page.locator('#archivePreview').innerText(),/目标盘空间试算/);
  assert.match(await page.locator('#archivePreview').innerText(),/写[真眞]集\/001\.jpg/);
  await page.locator('#archivePreview').getByText('配套写真 · 1 张',{exact:true}).click();
  await page.locator('#archivePreview summary').filter({hasText:'请补充归档演员'}).click();
  const form=page.locator('#archivePreview form[data-relative*="DEMO-456"]');
  await form.locator('[name=actor]').fill('月野空');
  await form.getByRole('button',{name:'保存归档建议'}).click();
  await page.getByText('2 个可自动归档 · 0 个待确认').waitFor();
  assert.match(await page.locator('#archivePreview').innerText(),/DEMO-456 - CD02/);
  await page.locator('#archiveMigration').click();
  await page.locator('#migrationConfirm').waitFor();
  assert.match(await page.locator('#archiveMigrationDetails').innerText(),/花野凪/);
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
