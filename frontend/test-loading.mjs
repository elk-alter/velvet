import assert from 'node:assert/strict'
export async function testLoading(browser, root, results) {
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(7000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const click = (name) =>
    p.getByRole('button', { name, exact: true }).first().click()
  let attempts = 0,
    resumes = 0,
    checks = 0,
    fail = true
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  await p.route('**/api/library/query-progress', async (route) => {
    checks++
    await route.fulfill({
      json: { stage: 'indexing', processed: 124, total: 50000 },
    })
  })
  await p.route('**/api/library/query?*', async (route) => {
    if (new URL(route.request().url()).searchParams.get('mode') === 'recent') {
      resumes++
      await route.continue()
      return
    }
    attempts++
    if (fail) {
      await gate
      await route
        .fulfill({ status: 503, json: { error: '测试片库繁忙' } })
        .catch(() => {})
    } else await route.continue()
  })
  try {
    await p.goto(root + '/app/library', { waitUntil: 'domcontentloaded' })
    await p.getByText('正在建立索引 · 124 / 50000').waitFor()
    const progress = p.getByRole('progressbar', { name: '正在建立索引' })
    assert.equal(await progress.getAttribute('value'), '124')
    assert.ok(
      await progress.evaluate((el) => el.getBoundingClientRect().width > 0),
    )
    await p.reload({ waitUntil: 'domcontentloaded' })
    await progress.waitFor()
    await p.getByText('继续观看', { exact: true }).first().waitFor()
    await p.screenshot({ path: 'evidence/progress-390.png' })
    release()
    await p.getByText('测试片库繁忙').waitFor()
    assert.equal(await p.getByText('导入第一批影片').count(), 0)
    assert.equal(await p.getByRole('button', { name: '下一页' }).count(), 0)
    assert.ok(checks >= 2)
    const before = attempts,
      prevResumes = resumes
    fail = false
    await click('重试')
    await p.locator('.filmCard').first().waitFor()
    assert.equal(attempts, before + 1)
    assert.equal(resumes, prevResumes)
    await p.goto(root + '/app/library?q=ZZZ-no-match&height=2160')
    await p.getByText('没有符合条件的作品').waitFor()
    await click('清除搜索词')
    await p.locator('.filmCard').first().waitFor()
    assert.equal(new URL(p.url()).search, '?height=2160')
    await click('重置全部')
    await p.waitForURL(root + '/app/library')
    await p.getByRole('button', { name: '下一页' }).waitFor()
    assert.equal(new URL(p.url()).search, '')
    await p.goto(root + '/app/library?height=4320')
    await click('修改筛选')
    await p.getByRole('heading', { name: '筛选影片' }).waitFor()
    await click('取消')
    assert.equal(new URL(p.url()).search, '?height=4320')
    assert.deepEqual(errors, [])
    results.push({
      scope: '加载阶段、刷新、错误与单区重试、清词保留画质、重置与修改空结果',
      result: '通过',
    })
  } finally {
    release()
    await p.close()
  }
}
