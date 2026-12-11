import assert from 'node:assert/strict'

export async function testDock(browser, root, results) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  })
  page.setDefaultTimeout(12000)
  try {
    await page.goto(root + '/app/library')
    const track = page.locator('.dock .track')
    const library = track.getByRole('link', { name: '片库' })
    const manage = track.getByRole('link', { name: '管理' })
    await track.locator('canvas').waitFor({ state: 'attached' })
    await page.evaluate(() => {
      window.dockEvents = { pushes: 0, cancels: 0 }
      const push = history.pushState
      history.pushState = function (...args) {
        window.dockEvents.pushes++
        return push.apply(this, args)
      }
      document.addEventListener(
        'pointercancel',
        () => window.dockEvents.cancels++,
      )
    })
    const start = await library.boundingBox()
    const stop = await manage.boundingBox()
    const x = start.x + start.width / 2
    const y = start.y + start.height / 2
    const end = stop.x + stop.width / 2
    const state = () =>
      page.evaluate(() => ({
        ...window.dockEvents,
        focused: document.activeElement.getAttribute('href'),
        route: location.pathname,
        index: history.state.idx,
        scroll: window.scrollY,
      }))
    const verify = async (route, pushes, index) => {
      await track
        .locator('a[aria-current][href="/app/' + route + '"]')
        .waitFor()
      await track.locator('[data-glass-moving]').waitFor({ state: 'detached' })
      const current = await state()
      assert.equal(current.route, '/app/' + route)
      assert.equal(current.pushes, pushes)
      assert.equal(current.index, index)
      assert.equal(current.scroll, 0)
      return current
    }
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(end, y, { steps: 14 })
    await page.mouse.up()
    const drag = await verify('manage', 1, 1)
    assert.equal(drag.focused, drag.route)
    await page.goBack()
    assert.equal((await verify('library', 1, 0)).focused, '/app/library')
    const client = await page.context().newCDPSession(page)
    const touch = (type, points) =>
      client.send('Input.dispatchTouchEvent', { type, touchPoints: points })
    await touch('touchStart', [{ x, y }])
    await touch('touchMove', [{ x: x + 6, y: y - 5 }])
    await touch('touchMove', [{ x: x + 11, y: y - 85 }])
    await touch('touchEnd', [])
    await page.waitForFunction(() => window.dockEvents.cancels > 0)
    const cancel = await verify('library', 1, 0)
    assert.equal(
      await track.locator('a[aria-current] [data-glass-highlight]').count(),
      1,
    )
    await manage.click()
    await verify('manage', 2, 1)
    await page.keyboard.press('Shift+Tab')
    assert.equal((await state()).focused, '/app/categories')
    await page.keyboard.press('Enter')
    await verify('categories', 3, 2)
    await page.goBack()
    assert.equal((await verify('manage', 3, 1)).focused, '/app/manage')
    await page.goBack()
    await verify('library', 3, 0)
    results.push({
      scope: '底栏松手焦点、纵向取消、单次导航、键盘和后退',
      drag,
      cancel,
      result: '通过',
    })
  } finally {
    await page.close()
  }
}
