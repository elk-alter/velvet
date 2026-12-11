import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
export async function testQuality(browser, root, results) {
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(10000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const click = (name, el = p) =>
    el.getByRole('button', { name, exact: true }).first().click()
  const json = async (url) => (await p.request.get(root + '/api/' + url)).json()
  const txt = (t) => p.getByText(t).first().waitFor()
  try {
    await p.goto(root + '/app/manage/quality')
    await txt('合成审阅样本')
    const item = p.locator('main article').filter({ hasText: '合成审阅样本' })
    assert.ok((await item.boundingBox()).y < 550)
    await p.screenshot({ path: 'evidence/quality-390.png' })
    await item.getByRole('checkbox').check()
    await txt('对 1 项操作')
    await p.getByLabel('审阅范围').selectOption('all')
    await txt('已清空原选择')
    assert.equal(await p.getByText('对 1 项操作').count(), 0)
    await p.getByText('筛选（0）', { exact: true }).click()
    await p.getByLabel('查找待处理文件').fill('DEMO-006')
    await click('查找')
    await txt('2 个文件')
    await item.getByRole('checkbox').check()
    await click('对 1 项操作')
    await click('标记明显水印')
    await txt('已更新 1 个文件的标记')
    const rows = await json('file-review?view=all&search=DEMO-006')
    assert.deepEqual(
      rows.items
        .filter((i) => i.issues.some((q) => q.code === 'watermark'))
        .map((i) => i.id),
      [6],
    )
    await click('检查与标记', item)
    const check = p.waitForRequest((r) =>
      r.url().endsWith('/api/file-review/check'),
    )
    await click('提交检查')
    assert.deepEqual((await check).postDataJSON(), { ids: [6], mode: 'quick' })
    await txt('仅容器和轨道探测通过')
    await click('检查与标记', item)
    await click('忽略问题')
    await txt('已更新 1 个文件的状态')
    await p.getByLabel('审阅范围').selectOption('ignored')
    await txt('1 个文件')
    await click('检查与标记', item)
    await click('恢复待处理')
    await txt('当前范围没有匹配文件')
    await p.goto(root + '/app/manage/quality/duplicates')
    await p
      .getByRole('heading', { name: /多版本|疑似重复/ })
      .first()
      .waitFor()
    const candidate = (await json('duplicates')).groups.find((g) =>
      g.videos.some((i) => i.id === 6),
    )
    assert.ok(candidate && candidate.kind !== 'exact')
    const originals = await Promise.all(
      candidate.videos.map((i) => readFile(i.path)),
    )
    await click('优先保留此份')
    await txt('取消保留偏好')
    await p.reload()
    await txt('取消保留偏好')
    await click('取消保留偏好')
    await p
      .getByRole('button', { name: '取消保留偏好' })
      .waitFor({ state: 'detached' })
    await click('校验相同大小文件')
    await txt('内容相同 · SHA-256')
    const after = (await json('duplicates')).groups
    assert.ok(after.some((g) => g.kind === 'exact' && g.videos.length >= 2))
    assert.deepEqual(
      await Promise.all(candidate.videos.map((i) => readFile(i.path))),
      originals,
    )
    assert.equal(
      await p.locator('main').evaluate((n) => n.scrollWidth - n.clientWidth),
      0,
    )
    assert.deepEqual(errors, [])
    results.push({
      scope:
        '质量筛选清空旧选区、单条标记、快速探测、忽略恢复、重复偏好撤回、SHA-256 与原文件核对',
      result: '通过',
    })
  } catch (e) {
    console.log(errors, (await p.locator('body').innerText()).slice(0, 580))
    throw e
  } finally {
    await p.close()
  }
}
