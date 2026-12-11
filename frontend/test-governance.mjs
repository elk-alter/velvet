import assert from 'node:assert/strict'
export async function testGovernance(browser, root, results) {
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(6000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const read = async (path) => (await p.request.get(root + path)).json()
  const click = (name) => p.getByRole('button', { name, exact: true }).click()
  const ready = (name) => p.getByText(name).first().waitFor()
  try {
    const original = await read('/api/tag-rules')
    await p.goto(root + '/app/manage/settings/tags')
    await click('添加关键词规则')
    await p.getByLabel('自动标签', { exact: true }).last().fill('观测样本')
    await p.getByLabel('关键词，用逗号分隔').last().fill('月台尽头')
    await click('预览影响')
    await ready(/新增 · .*观测样本/)
    assert.deepEqual((await read('/api/tag-rules')).rules, original.rules)
    await click('确认保存规则')
    await ready(/已保存规则/)
    assert.ok(
      (await read('/api/tag-rules')).rules.some(
        (rule) => rule.tag === '观测样本',
      ),
    )
    await click('预览撤销')
    await click('确认撤销规则')
    await ready('规则已撤销')
    assert.deepEqual((await read('/api/tag-rules')).rules, original.rules)
    const people = async () =>
      (await read('/api/actors')).actors
        .map((a) => [a.name, a.movie_count])
        .sort()
    const before = await people()
    await p.goto(root + '/app/manage/settings/identities')
    await p.getByLabel('来源演员').fill('佟雨')
    await p.getByPlaceholder('已有演员').fill('夏野')
    await click('预览演员变更')
    await ready('佟雨 → 夏野')
    assert.deepEqual(await people(), before)
    await click('确认合并')
    await ready('演员身份已更新')
    assert.ok(!(await people()).some(([name]) => name === '佟雨'))
    await click('撤销上次变更')
    await click('确认撤销')
    await ready('身份变更已撤销')
    assert.deepEqual(await people(), before)
    let busy = false,
      hasLibrary = false
    await p.route('**/api/library/query?*', (r) =>
      r.fulfill({ json: { items: [], total: 0, movies: 0 } }),
    )
    await p.route('**/api/health', (r) =>
      r.fulfill({
        json: { scan: { running: busy, message: '合成目录扫描中' } },
      }),
    )
    await p.route('**/api/libraries', (r) =>
      r.fulfill({ json: { items: hasLibrary ? [{ name: '合成片库' }] : [] } }),
    )
    await p.goto(root + '/app/library')
    await ready('导入第一批影片')
    await ready('扫描并索引目录及子目录，不移动源文件。')
    hasLibrary = true
    busy = true
    await p.reload()
    await ready('合成目录扫描中')
    busy = false
    await p.reload()
    await ready('没有可展示的影片')
    assert.deepEqual(errors, [])
    results.push({
      width: 390,
      scope: '分类规则预览保存及撤销、演员合并及撤销、模拟初次使用和扫描三态',
      result: '通过',
    })
  } catch (e) {
    console.log((await p.locator('body').innerText()).slice(-450))
    throw e
  } finally {
    await p.close()
  }
}
