import assert from 'node:assert/strict'

export async function testShell(browser, root, results) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  p.setDefaultTimeout(6000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.addInitScript(() => {
    localStorage.setItem('velvet.platform.material', 'light')
    window.motions = []
    const animate = Element.prototype.animate
    Element.prototype.animate = function (keys, options) {
      if (options?.id?.startsWith('velvet-')) window.motions.push(options.id)
      return animate.call(this, keys, options)
    }
  })
  const nav = (name) => p.locator('.dock').getByRole('link', { name }).click()
  const click = (name) => p.getByRole('button', { name, exact: true }).click()
  const hold = async (pattern) => {
    let release, ready
    const pending = new Promise((r) => (release = r))
    const requested = new Promise((r) => (ready = r))
    await p.route(
      pattern,
      async (r) => {
        ready()
        await pending
        await r.continue().catch(() => {})
      },
      { times: 1 },
    )
    return { requested, release }
  }
  try {
    await p.goto(root + '/app/library')
    await p.locator('.filmCard').first().waitFor()
    const input = await p
      .locator('.shellTop .librarySearch input')
      .elementHandle()
    const actors = await hold('**/api/actors')
    await nav('演员')
    await actors.requested
    await p.waitForTimeout(80)
    const retained = await p.locator('.filmCard').count()
    actors.release()
    assert.ok(retained, '演员响应前应保留片库')
    await p.locator('.personCard').first().waitFor()
    await nav('分类')
    await p.locator('.facet').first().waitFor()
    await nav('管理')
    await p.locator('.managementGrid').waitFor()
    await nav('片库')
    await p.locator('.filmCard').first().waitFor()
    assert.ok(
      await input.evaluate(
        (el) => el === document.querySelector('.shellTop .librarySearch input'),
      ),
    )
    const status = p.locator('.serviceStamp')
    const { version } = await (await p.request.get(root + '/api/health')).json()
    assert.ok((await status.innerText()).includes(version))
    assert.match(await status.innerText(), /©.*Velvet/)
    await status.getByText('在线', { exact: true }).waitFor()
    const slow = await hold('**/api/library/query?*mode=favorite*')
    await click('收藏')
    await slow.requested
    await p.waitForTimeout(280)
    const count = await p.locator('.filmCard').count()
    assert.equal(await p.locator('.navigationPending').count(), 1)
    slow.release()
    assert.ok(count)
    await p.waitForURL('**/app/library?mode=favorite')
    await click('重置全部')
    await p.locator('.homeHero').waitFor()
    await click('筛选')
    await p.getByRole('dialog').getByText('4K+', { exact: true }).click()
    await p.locator('dialog .apply').click()
    await p.locator('.applied button').first().click()
    await p.locator('.homeHero').waitFor()
    const motions = await p.evaluate(() => window.motions)
    assert.ok(motions.filter((m) => m === 'velvet-page').length >= 4)
    assert.ok(motions.filter((m) => m === 'velvet-results').length >= 4)
    await p.emulateMedia({ reducedMotion: 'reduce' })
    const late = await hold('**/api/library/query?*mode=favorite*')
    await click('收藏')
    await late.requested
    await click('未观看')
    await p.waitForURL('**/app/library?mode=unwatched')
    late.release()
    await p.waitForTimeout(120)
    assert.ok(p.url().endsWith('mode=unwatched'))
    await p.goBack()
    await p.locator('.homeHero').waitFor()
    assert.deepEqual(await p.evaluate(() => window.motions), motions)
    await p.route('**/api/health', (r) => r.abort(), { times: 1 })
    await p.evaluate(() => window.dispatchEvent(new Event('online')))
    await status.getByText('连接中断').waitFor()
    await p.evaluate(() => window.dispatchEvent(new Event('online')))
    await status.getByText('在线', { exact: true }).waitFor()
    for (const width of [1280, 390, 320]) {
      await p.setViewportSize({ width, height: 800 })
      const group = p.getByRole('group', { name: '显示选项' })
      const appearance = await group.getByRole('button', { name: '外观' }).boundingBox()
      const privacy = await group.getByRole('button', { name: '隐私' }).boundingBox()
      assert.equal(privacy.width, appearance.width)
      assert.equal(privacy.y, appearance.y)
      assert.ok(privacy.height >= 44 && privacy.x + privacy.width <= width)
      if (width > 720) {
        const search = await p.locator('.shellTop .librarySearch').boundingBox()
        assert.ok(Math.abs(search.y + search.height / 2 - privacy.y - privacy.height / 2) < 1)
        assert.ok(search.x + search.width <= appearance.x)
      }
      const box = await status.boundingBox()
      assert.ok(
        box.x >= 0 && box.x + box.width <= width && box.y + box.height <= 800,
      )
      await p.locator('main').evaluate((el) => {
        el.scrollTop = el.scrollHeight
      })
      assert.deepEqual(await status.boundingBox(), box)
      assert.ok(await status.evaluate((el) => el.scrollWidth <= el.clientWidth))
    }
    assert.deepEqual(errors, [])
    results.push({
      scope: '常驻版本和连接状态、页面和筛选过渡、慢响应、取消与减少动效',
      result: '通过',
    })
  } finally {
    await p.close()
  }
}
