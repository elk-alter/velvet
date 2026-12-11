import assert from 'node:assert/strict'
export async function testLegacy(browser, root, results) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(6500)
  const changes = [],
    errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (r.method() === 'POST') changes.push(new URL(r.url()).pathname)
  })
  async function open(values, target) {
    await page.goto(root + '/?' + new URLSearchParams(values))
    await page.waitForURL((u) => u.pathname === target)
    return new URL(page.url()).searchParams
  }
  const current = async (label) => {
    const links = page.locator('.dock [aria-current="page"]')
    await page
      .locator('.dock [aria-current="page"][aria-label="' + label + '"]')
      .waitFor()
    assert.equal(await links.count(), 1)
    assert.equal(await links.first().getAttribute('aria-label'), label)
  }
  try {
    await open(
      { view: JSON.stringify({ categoryView: { kind: 'series', q: '山海' } }) },
      '/app/categories',
    )
    await page.getByText('山海之间', { exact: true }).first().waitFor()
    await current('分类')
    await page.reload()
    await current('分类')
    await page.getByRole('link', { name: '管理', exact: true }).click()
    await current('管理')
    await page.goBack()
    await current('分类')
    await page.goForward()
    await current('管理')
    const q = await open(
      {
        view: JSON.stringify({
          mode: 'unwatched',
          filters: { q: 'DEMO-006', resolution: '1080', vrFilter: 'nonvr' },
          page: 1,
          pageSize: 48,
        }),
      },
      '/app/library',
    )
    assert.deepEqual(Object.fromEntries(q), {
      q: 'DEMO-006',
      height: '1080',
      vr: 'flat',
      mode: 'unwatched',
    })
    await page.locator('.filmCard').first().waitFor()
    await current('片库')
    const filters = await open(
      {
        view: JSON.stringify({
          tags: ['海岸', '夜景'],
          filters: { tag: '海岸', tagLogic: 'any' },
          page: 3,
          pageSize: 48,
        }),
      },
      '/app/library',
    )
    assert.equal(filters.get('offset'), '96')
    assert.deepEqual(JSON.parse(filters.get('tags')), ['海岸', '夜景'])
    await open({ manage: 'priorities' }, '/app/manage/scrape/sources')
    const dialog = page.getByRole('dialog', { name: '来源顺序与字段择优' })
    await dialog.getByRole('button', { name: '关闭' }).click()
    await page.waitForURL((u) => !u.search)
    await page.reload()
    await page.getByRole('button', { name: '调整来源与字段' }).waitFor()
    assert.equal(await dialog.count(), 0)
    const list = await (
      await page.request.get(root + '/api/organization/jobs?source=Paused')
    ).json()
    const paused = list.items[0]
    await open(
      { manage: 'organization-skip', m_source: paused.id, m_file: '1' },
      '/app/manage/jobs/' + paused.id,
    )
    await page.getByText('已暂停').first().waitFor()
    assert.equal(await page.getByRole('dialog').count(), 0)
    for (const query of [
      { manage: 'organization-draft', m_source: 'old' },
      { manage: 'organization-plan', m_source: 'query' },
      { manage: '__proto__' },
      { view: 'not-json' },
    ]) {
      await page.goto(root + '/?' + new URLSearchParams(query))
      await page.getByText('请重新选择操作范围').waitFor()
    }
    assert.deepEqual(changes, [])
    assert.deepEqual(errors, [])
    results.push({
      scope:
        '旧版书签还原、分类往返、跨页偏移、关闭来源排序、敏感操作仅打开任务与无效参数拦截',
      result: '通过',
    })
  } catch (e) {
    console.log(
      page.url(),
      (await page.locator('body').innerText()).slice(0, 275),
      changes,
      errors,
    )
    throw e
  } finally {
    await page.close()
  }
}
