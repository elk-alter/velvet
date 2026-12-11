import assert from 'node:assert/strict'
export async function testCatalog(browser, root, results) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = async (name) => button(name).click()
  const url = (path) => page.goto(root + '/app/' + path)
  const current = async (key) =>
    assert.equal(
      await page.locator('.dock a[aria-current=page]').getAttribute('href'),
      '/app/' + key,
    )
  const get = async (path) =>
    (await page.request.get(root + '/api/' + path)).json()
  await url('actors')
  await page.getByLabel('搜索演员', { exact: true }).fill('林秋')
  await page.locator('.personCard').first().waitFor()
  assert.equal(await page.locator('.personCard').count(), 2)
  await page.locator('.personCard').filter({ hasText: '林秋（北）' }).click()
  await page.locator('.personHead').waitFor()
  await page.getByText('2 部作品', { exact: true }).waitFor()
  await current('actors')
  assert.deepEqual(
    (
      await page
        .locator('.filmCard')
        .evaluateAll((cards) => cards.map((c) => c.id))
    ).sort(),
    ['film-3', 'film-6'],
  )
  await page.getByLabel('搜索此演员的作品').fill('月台')
  await page.getByText('1 部作品', { exact: true }).waitFor()
  await click('收藏演员')
  await button('取消收藏').waitFor()
  await page.getByLabel('演员评分').selectOption('4')
  await page.waitForFunction(
    () => document.querySelector('[aria-label="演员评分"]').value === '4',
  )
  await click('编辑头像')
  assert.equal(await page.locator('input[type=range]').count(), 0)
  const file = page.getByLabel('选择本地图片')
  await file.setInputFiles({
    name: 'bad.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from('bad'),
  })
  await page.getByRole('alert').waitFor()
  await file.setInputFiles('fixtures/hero.jpg')
  await page.getByLabel('缩放').waitFor()
  await page.getByLabel('缩放').press('ArrowRight')
  await click('关闭')
  await click('继续编辑')
  await click('保存头像')
  await page.locator('.personHead img[src*="local="]').waitFor()
  await page.reload()
  await page.locator('.personHead img[src*="local="]').waitFor()
  assert.equal(await page.getByLabel('演员评分').inputValue(), '4')
  await click('编辑头像')
  await click('恢复自动头像')
  await page.locator('dialog[open]').waitFor({ state: 'detached' })
  await click('关注演员')
  await button('取消关注').waitFor()
  await click('返回演员库')
  await page.getByLabel('搜索演员', { exact: true }).waitFor()
  assert.equal(
    await page.getByLabel('搜索演员', { exact: true }).inputValue(),
    '林秋',
  )
  await url('categories?kind=director')
  await page.locator('.facet').filter({ hasText: '周远' }).click()
  await page.getByText('1 部作品', { exact: true }).waitFor()
  await page.goBack()
  await page.getByLabel('搜索分类').waitFor()
  await current('categories')
  await page.getByLabel('搜索分类').fill('不存在')
  await page.getByText('找不到符合条件的导演').waitFor()
  await click('清除搜索')
  await click('收藏周远')
  await button('取消收藏周远').waitFor()
  await page.reload()
  await button('取消收藏周远').waitFor()
  await url('categories?kind=series')
  await click('关注系列')
  await button('取消关注').waitFor()
  await url('discovery')
  await click('刷新新作')
  await page.getByText('DEMO-102', { exact: true }).waitFor()
  await click('忽略')
  await page.getByText('已忽略 · 1', { exact: true }).waitFor()
  await page.reload()
  await click('已忽略 · 1')
  await click('移回待处理')
  await page.getByText('待处理 · 1', { exact: true }).waitFor()
  await click('已入库 · 1')
  await page.getByRole('link', { name: /月台尽头/ }).click()
  await page.locator('.detail').waitFor()
  await click('← 返回')
  await page.getByRole('link', { name: /月台尽头/ }).waitFor()
  await page.getByLabel('每日自动刷新').check()
  await page.waitForFunction(
    () => document.querySelector('.workPage input[type=checkbox]').checked,
  )
  await page.getByRole('link', { name: '管理关注' }).click()
  await page.getByText('林秋（北）', { exact: true }).waitFor()
  assert.equal((await get('discovery/settings')).follows.length, 2)
  await page.goBack()
  await page.getByRole('link', { name: /月台尽头/ }).waitFor()
  assert.equal(await page.getByLabel('每日自动刷新').isChecked(), true)
  await url('manage/settings/tags')
  await click('添加别名')
  await page.getByLabel('来源名称').last().fill('旅途')
  await page.getByLabel('统一名称').last().fill('旅行')
  await click('添加关键词规则')
  await page.getByLabel('自动标签').last().fill('夜车')
  await page.getByLabel('关键词，用逗号分隔').last().fill('夜行列车')
  await click('预览影响')
  await button('确认保存规则').waitFor()
  assert.equal((await get('tag-rules')).aliases['旅途'], undefined)
  await click('确认保存规则')
  await button('预览撤销').waitFor()
  assert.equal((await get('tag-rules')).aliases['旅途'], '旅行')
  await click('预览撤销')
  await click('确认撤销规则')
  await page.getByText('规则已撤销').waitFor()
  assert.equal((await get('tag-rules')).aliases['旅途'], undefined)
  await url('manage/settings/identities')
  await page.getByLabel('来源演员').fill('江宁')
  await page.getByLabel('目标身份').fill('陆遥')
  await click('预览演员变更')
  await button('确认合并').waitFor()
  assert.equal((await get('actor-governance')).aliases['江宁'], undefined)
  await click('确认合并')
  await button('撤销上次变更').waitFor()
  assert.equal((await get('actor-governance')).aliases['江宁'], '陆遥')
  await click('撤销上次变更')
  await click('确认撤销')
  await page.getByText('身份变更已撤销').waitFor()
  assert.equal((await get('actor-governance')).aliases['江宁'], undefined)
  assert.deepEqual(errors, [])
  await page.close()
  results.push({
    width: 390,
    scope:
      '同名演员、作品范围、头像裁剪恢复、评分收藏、分类收藏与空态、关注发现、忽略恢复和已入库返回',
    result: '通过',
  })
}
