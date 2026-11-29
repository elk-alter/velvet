const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const channel = process.env.VELVET_BROWSER_CHANNEL;
  const browser = await chromium.launch(channel ? {channel, headless:true} : {headless:true});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844}, ignoreHTTPSErrors:true});
    await page.goto(process.env.VELVET_TEST_ADDRESS);
    await page.getByRole('heading', {name:'登录 Velvet'}).waitFor();
    await page.getByLabel('账号').fill(process.env.VELVET_TEST_USER);
    await page.getByLabel('密码').fill(process.env.VELVET_TEST_PASSWORD);
    const login = page.waitForResponse(response => response.url().endsWith('/api/lan/session'));
    await page.getByRole('button',{name:'登录',exact:true}).click();
    assert.equal((await login).status(),303);
    const card = page.locator('#grid .movieCard').first();
    await card.waitFor();
    await card.click();
    await page.locator('#detail button[onclick="internalPlay()"]').click();
    await page.waitForFunction(() => document.querySelector('#player').readyState >= 2);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('detail').open);
    await page.locator('#navigationToggle').click();
    await page.locator('button[data-manage="settings"]').click();
    const backup = await page.evaluate(async () => {
      const context = await (await fetch('/api/context')).json();
      const response = await fetch('/api/backup', {method:'POST',
        headers:{'Content-Type':'application/json', 'X-Velvet-Token':context.token}, body:'{}'});
      return {owner:context.lan_owner,status:response.status};
    });
    assert.deepEqual(backup, {owner:true,status:200});
    await page.getByRole('button',{name:'退出局域网登录'}).click();
    await page.getByRole('heading',{name:'登录 Velvet'}).waitFor();
    assert.equal(await page.evaluate(async () => (await fetch('/api/context')).status),401);
    console.log('Verified login, playback, owner settings, backup and logout at a 390 px viewport.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
