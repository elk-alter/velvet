const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel:process.env.VELVET_BROWSER_CHANNEL || 'msedge'});
  try {
    const page = await browser.newPage({viewport:{width:Number(process.env.VELVET_TEST_WIDTH), height:844}});
    page.setDefaultTimeout(10000);
    await page.goto('http://127.0.0.1:' + process.env.VELVET_TEST_PORT);
    await page.locator('#grid .movieCard').first().waitFor();
    const search = async (name) => {
      await (page.viewportSize().width <= 750
        ? page.locator('nav.atlasTabs').getByRole('button', {name:'演员',exact:true})
        : page.locator('aside [data-mode="actors"]')).click();
      await page.locator('#actorSearch').fill(name);
      await page.locator('#actorsGrid .actorName').first().waitFor();
    };
    const profile = async () => {
      await search('Stage');
      await page.getByRole('button', {name:'Later', exact:true}).click();
      await page.locator('#grid .movieCard .movieActors').filter({hasText:'原署名 · Early'}).waitFor();
      assert.equal(await page.locator('#grid .movieCard').count(), 2);
      assert.match(await page.locator('#actorProfile').innerText(), /来源艺名（Amane） · Stage/);
      assert.match(await page.locator('#grid').innerText(), /原署名 · Early（NFO）/);
      assert.match(await page.locator('#grid').innerText(), /Later（Fixture Feed）/);
    };
    await search('Shared');
    assert.equal(await page.locator('#actorsGrid .actorName').count(), 2);
    await profile();
    await page.locator('#editPortrait').click();
    const source = await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width=200; canvas.height=100;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle='red'; ctx.fillRect(0,0,100,100);
      ctx.fillStyle='blue'; ctx.fillRect(100,0,100,100);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    const editor = page.locator('.portraitEditor');
    await editor.locator('input[type=file]').setInputFiles({name:'crop.png', mimeType:'image/png', buffer:Buffer.from(source,'base64')});
    await editor.locator('canvas').waitFor();
    await editor.locator('[data-zoom]').fill('2');
    await editor.locator('[data-x]').fill('100');
    const save = page.waitForResponse(r => r.url().endsWith('/api/actor-portrait'));
    await editor.locator('[data-save]').click(); assert.equal((await save).status(), 200);
    await page.locator('.heroPortrait img[src*="local="]').waitFor();
    const pixel = await page.locator('.heroPortrait img').evaluate(async img => {
      await img.decode();
      const c = document.createElement('canvas'); const ctx = c.getContext('2d');
      ctx.drawImage(img,0,0);
      return Array.from(ctx.getImageData(80,80,1,1).data);
    });
    assert.deepEqual(pixel,[0,0,255,255]);
    await page.reload();
    await page.locator('.heroPortrait img[src*="local="]').waitFor();
    await page.locator('#editPortrait').click();
    await editor.locator('[data-reset]').click();
    await page.locator('.heroPortrait .portraitPlaceholder').waitFor();
    await search('Other');
    await page.getByRole('button',{name:'Other',exact:true}).click();
    await page.locator('#grid [data-video-id="3"] .movieActors').filter({hasText:'原署名 · Early'}).waitFor();
    assert.equal(await page.locator('#grid .movieCard').count(), 1);
    assert.match(await page.locator('#grid').innerText(), /Early（手动编辑）/);
    console.log('Actor search, distinct identities, original credits, crop, reload and reset passed at width', process.env.VELVET_TEST_WIDTH);
  } finally { await browser.close() }
})().catch(error => {console.error(error); process.exitCode=1});
