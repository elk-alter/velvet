import assert from 'node:assert/strict'
export async function testSelection(browser, root, results) {
  const p = await browser.newPage({
    viewport: { width: 320, height: 844 },
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(7000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const click = (name) => p.getByRole('button', { name, exact: true }).click()
  const query = async (params) =>
    (await p.request.get(root + '/api/library/query?' + params)).json()
  const favorites = async () =>
    (await query('mode=favorite&collections=off')).items.map((m) => m.id).sort()
  const parent = '/app/library?mode=unwatched&source=pending'
  await p.goto(root + parent)
  await p.locator('.filmCard').filter({ hasText: '海岸合集' }).click()
  await p.getByText('1 部作品', { exact: true }).waitFor()
  await click('查看本合集全部')
  await p.getByText('2 部作品', { exact: true }).waitFor()
  const info = async () =>
    (await query(new URL(p.url()).search.slice(1))).collection_info
  const choose = async () => {
    await click('选择合集封面')
    await p.locator('.pickerGrid button').filter({ hasText: '青屿' }).click()
  }
  await choose()
  await click('关闭')
  assert.equal((await info()).custom_cover, null)
  await choose()
  await click('保存封面')
  await p.getByText('合集封面已保存').waitFor()
  await p.reload()
  assert.equal((await info()).custom_cover, 10)
  await click('选择合集封面')
  await click('恢复自动封面')
  await click('保存封面')
  await p.getByText('合集封面已保存').waitFor()
  assert.equal((await info()).custom_cover, null)
  await click('返回片库')
  await p.waitForURL(root + parent)
  await p.locator('.filmCard').filter({ hasText: '海岸合集' }).waitFor()
  await p.goto(root + '/app/library')
  await p.locator('.filmCard').first().waitFor()
  const ratio = async (expected) => {
    const box = await p.locator('.movieGrid .cover').first().boundingBox()
    assert.ok(Math.abs(box.width / box.height - expected) < 0.02)
  }
  await ratio(16 / 9)
  await click('海报')
  await ratio(2 / 3)
  await p.reload()
  await p.locator('.movieGrid[data-view=poster]').waitFor()
  await ratio(2 / 3)
  await click('更多')
  await p
    .getByRole('dialog')
    .getByRole('button', { name: '横版', exact: true })
    .click()
  await ratio(16 / 9)
  await click('选择视频')
  const checks = p.locator('.selectEntry input')
  await checks.first().check()
  await checks.nth(1).check()
  await click('下一页')
  await checks.first().check()
  await p.getByText('本页 1 · 跨页 3').waitFor()
  const before = await favorites()
  await click('核对所选')
  await p.getByText('3 张卡片 · 3 部作品').waitFor()
  await click('关闭')
  assert.deepEqual(await favorites(), before)
  await click('核对所选')
  await click('确认加入收藏')
  await p.getByText('3 部作品已加入收藏').waitFor()
  assert.equal((await favorites()).length, before.length + 3)
  await p.reload()
  await p.locator('.movieGrid[data-view=wide]').waitFor()
  assert.equal(
    await p.locator('main').evaluate((e) => e.scrollWidth - e.clientWidth),
    0,
  )
  assert.deepEqual(errors, [])
  await p.close()
  results.push({
    width: 320,
    scope:
      '合集局部条件、返回、选封面与恢复、跨页 3 项核对与批量收藏、横版持久化',
    result: '通过',
  })
}
