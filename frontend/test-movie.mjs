import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
export async function testMovie(browser, root, results) {
  const page = await browser.newPage({ viewport: { width: 320, height: 844 } })
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const data = async (id) =>
    (
      await (
        await page.request.get(
          root + '/api/library/detail?id=' + id + '&exact=1',
        )
      ).json()
    ).detail
  await page.goto(root + '/app/film/6')
  const shortcut = page.locator('.dock .searchSlot')
  const search = page.locator('.searchOverlay .librarySearch input')
  const dock = page.locator('.dock')
  await page.locator('.detail').waitFor()
  assert.equal(await dock.count(), 1)
  assert.equal(
    await dock.locator('[aria-current]').getAttribute('href'),
    '/app/library',
  )
  await shortcut.waitFor()
  assert.equal(await page.locator('.librarySearch').count(), 0)
  const pinned = async () => [
    await shortcut.boundingBox(),
    await dock.boundingBox(),
  ]
  const initial = await pinned()
  await page.locator('main').evaluate((el) => {
    el.scrollTop = 320
  })
  await page.locator('main[data-scrolled]').waitFor()
  assert.deepEqual(await pinned(), initial)
  const top = await page.locator('main').evaluate((el) => el.scrollTop)
  await shortcut.click()
  await page.locator('.searchOverlay input:focus').waitFor()
  await click('关闭搜索')
  await page.locator('.searchOverlay[open]').waitFor({ state: 'detached' })
  assert.equal(await page.locator('main').evaluate((el) => el.scrollTop), top)
  assert.ok(await shortcut.evaluate((el) => el === document.activeElement))
  await shortcut.click()
  await search.fill('DEMO-006')
  await search.press('Enter')
  const card = page.locator('#film-6')
  await card.waitFor()
  for (const value of ['2024', '林秋', '岸线影业', '2 版', '已看'])
    assert.ok((await card.textContent()).includes(value), value)
  await page.goBack()
  await page.locator('.detail').waitFor()
  assert.equal(await page.locator('.librarySearch').count(), 0)
  assert.equal(await shortcut.count(), 1)
  assert.equal(await page.locator('.creditCast a').count(), 4)
  await click('全部演员')
  assert.equal(await page.locator('.creditCast a').count(), 6)
  await click('收起演员')
  assert.equal(await page.locator('.creditCast a').count(), 4)
  await click('本地截图 1')
  await click('放大')
  await click('关闭')
  await page.waitForFunction(
    () => document.activeElement.getAttribute('aria-label') === '本地截图 1',
  )
  await click('重试失败图片')
  await button('剧照 1').waitFor()
  await click('剧照 1')
  await click('下一张')
  await page.getByText('本地截图 1 · 2 / 2').waitFor()
  await page.keyboard.press('Escape')
  await click('对比版本')
  await page.locator('.versionCard').first().waitFor()
  assert.equal(await page.locator('.versionCard').count(), 2)
  assert.equal(
    await page.locator('main').evaluate((e) => e.scrollWidth - e.clientWidth),
    0,
  )
  await page
    .locator('.versionCard')
    .filter({ hasText: '1080p' })
    .getByRole('button', { name: '切换到此版本' })
    .click()
  await page.waitForURL(/version=36/)
  assert.equal((await data(6)).default_version_key, 'uhd')
  await click('设为默认版本')
  await page.getByText('当前为默认版本', { exact: true }).waitFor()
  assert.equal((await data(6)).default_version_key, 'hd')
  await click('4K · 1 段')
  await click('设为默认版本')
  await page.getByText('当前为默认版本', { exact: true }).waitFor()
  await click('编辑资料')
  await page.getByLabel('片名', { exact: true }).fill('未提交')
  await click('关闭')
  await click('放弃修改')
  assert.equal((await data(6)).selected.title, '月台尽头')
  await click('编辑资料')
  await page.getByLabel('类别标签', { exact: true }).fill('风景, 夜景, 银河')
  await page.getByLabel('个人评分', { exact: true }).selectOption('5')
  await click('保存更改')
  await page.getByRole('link', { name: '银河', exact: true }).waitFor()
  const m = (await data(6)).selected
  assert.equal(m.rating, 5)
  assert.ok(m.locked_fields.includes('category_tags'))
  assert.equal((await data(36)).selected.rating, 0)
  const bytes = await readFile(m.path)
  await click('管理版本与分段')
  await page.getByLabel('分段序号 #6').fill('2')
  await click('核对关联')
  await click('确认保存关联')
  await page.getByText('关联已保存', { exact: true }).waitFor()
  assert.equal((await data(6)).selected.part_index, 2)
  await click('管理版本与分段')
  await click('撤销上次关联')
  await click('确认撤销关联')
  await page.getByText('已撤销关联', { exact: true }).waitFor()
  const restored = (await data(6)).selected
  assert.equal(restored.part_index, 1)
  assert.equal(restored.path, m.path)
  assert.deepEqual(await readFile(restored.path), bytes)
  assert.equal(await page.locator('.stillRail').count(), 1)
  const controls = page.locator('.hero .actions')
  const headset = controls.getByRole('link', { name: '头显观影' })
  const action = controls.locator('.playAction')
  const favorite = controls.getByRole('button', { name: /收藏/ })
  const geometry = () =>
    page
      .locator('.hero .actions > *, .credits, .stillRail, .shellTop .button')
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const { x, y, width, height } = node.getBoundingClientRect()
          return [x, y, width, height].map(Math.round)
        }),
      )
  await page.locator('main').evaluate((el) => {
    el.scrollTop = 110
  })
  const before = await geometry()
  for (let n = 0; n < 10; n++) {
    const hidden = n % 2 === 0
    await click(hidden ? '隐私' : '退出隐私')
    await page.locator('.shell[data-private=' + hidden + ']').waitFor()
    assert.equal(await headset.count(), 1)
    assert.equal(
      await headset.getAttribute('href'),
      hidden ? null : '/app/headset?id=6',
    )
    assert.equal(await action.isDisabled(), hidden)
    assert.equal(await button('播放此段').isDisabled(), hidden)
    assert.equal(await favorite.isEnabled(), true)
    assert.equal(
      await page.locator('.stillRail img, .hero img').count(),
      hidden ? 0 : 3,
    )
    assert.deepEqual(await geometry(), before)
  }
  await click('隐私')
  await click('1080p · 1 段')
  await page.waitForURL(/version=36/)
  await page.locator('.hero .actions .playAction').waitFor()
  assert.equal(await headset.getAttribute('href'), null)
  await click('退出隐私')
  assert.equal(await headset.getAttribute('href'), '/app/headset?id=36')
  assert.deepEqual(errors, [])
  await page.close()
  results.push({
    width: 320,
    scope:
      '剧照重试、放大与翻页、版本对比和默认项、资料取消与字段锁、分段调整与撤销、隐私',
    result: '通过',
  })
}
