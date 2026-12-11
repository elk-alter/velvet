import assert from 'node:assert/strict'
import { readFile, access } from 'node:fs/promises'
import path from 'node:path'
export async function testStorage(browser, root, results) {
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(8000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const get = async (url) => (await p.request.get(root + url)).json()
  const button = (name, el = p) => el.getByRole('button', { name, exact: true })
  const click = async (name, el) => button(name, el).click()
  const link = (name, el = p) => el.getByRole('link', { name, exact: true })
  const txt = (name) => p.getByText(name).first().waitFor()
  const folder = async (name) =>
    p.locator('.folderRow').filter({ hasText: name }).click()
  const done = () =>
    p.getByRole('heading', { name: '已完成', level: 2 }).waitFor()
  const noOverflow = async () =>
    assert.equal(
      await p
        .locator('main,dialog[open] .dialogBody')
        .evaluateAll((ns) => ns.some((n) => n.scrollWidth > n.clientWidth + 1)),
      false,
    )
  try {
    const config = await get('/fixture')
    const dirs = (await get('/api/storage/directories')).items
    const src = dirs.find((d) => d.name === 'Batch').path,
      dest = dirs.find((d) => d.name === 'Test output').path
    const original = await readFile(path.join(src, 'DEMO-701.mp4'))
    const conflict = path.join(dest, 'DEMO-701', 'DEMO-701.mp4')
    const headers = { Origin: root, 'X-Velvet-Token': config.token }
    for (const [api, data] of [
      ['register', { path: dest, alias: 'invalid' }],
      ['query-plan', { target: src }],
      ['register-preview', { path: path.dirname(src) }],
    ]) {
      const r = await p.request.post(root + '/api/storage/' + api, {
        headers,
        data,
      })
      assert.equal(r.status(), 400)
    }
    await p.goto(root + '/app/manage/storage')
    await click('添加盘点目录')
    await folder('Batch')
    await click('使用此目录')
    await click('登记位置')
    const batchCard = p
      .locator('.diskGrid article')
      .filter({ hasText: '选中 Batch' })
    await click('重连位置', batchCard)
    await folder('样片导入')
    await click('使用此目录')
    await txt('目录身份不匹配')
    assert.equal(await button('确认重连').count(), 0)
    await click('关闭', p.getByRole('dialog'))
    await click('重连位置', batchCard)
    await folder('Batch')
    await click('使用此目录')
    assert.equal(await button('确认重连').isDisabled(), true)
    await p.getByLabel('我已核对身份').check()
    await click('确认重连')
    await p.getByLabel('选中 Batch').check()
    await click('盘点选中位置（1）')
    await txt('Batch · 已完成 · 12 个文件')
    await noOverflow()
    await p.screenshot({ path: 'evidence/storage-390.png' })
    await link('查看选中位置').click()
    await txt(/共 12 个文件/)
    await p.locator('main article input[type=checkbox]').first().check()
    await click('下一页')
    await txt(/DEMO-712/)
    await p.locator('main article input[type=checkbox]').last().check()
    await txt('已选 2 个')
    await link('查看文件详情', p.locator('main article').last()).click()
    await txt('文件属性相符')
    await click('重新核对属性')
    await txt('上次核对')
    await noOverflow()
    await click('返回硬盘文件')
    await txt('已选 2 个')
    await txt(/DEMO-712/)
    await click('全部匹配')
    await txt('已选 12 个')
    await p.getByLabel('查找硬盘文件').fill('DEMO-70')
    await click('查询文件')
    await txt('旧选择已清空')
    await txt(/共 9 个文件/)
    assert.equal(await link('制定整理计划').count(), 0)
    await p.getByLabel('查找硬盘文件').fill('')
    await click('查询文件')
    await txt(/共 12 个文件/)
    await click('全部匹配')
    await link('制定整理计划').click()
    await txt('已选 12 个文件')
    await click('选择目标目录')
    await folder('Test output')
    await click('使用此目录')
    await click('生成只读预览')
    await txt('1 个受阻')
    assert.equal(await button('核对执行清单').isDisabled(), true)
    await click('只看冲突')
    await txt('DEMO-701.mp4')
    await noOverflow()
    await p.screenshot({ path: 'evidence/storage-conflict-390.png' })
    await p.getByText('修改目标相对路径').first().click()
    await p
      .getByLabel('目标相对路径 DEMO-701.mp4')
      .fill('DEMO-701/alternate.mp4')
    await click('重新生成预览并全选')
    await txt('0 个受阻')
    await txt('alternate.mp4')
    await click('下一页')
    await txt('DEMO-712.mp4')
    await click('上一页')
    await txt('alternate.mp4')
    await click('核对执行清单')
    await txt('核对待执行清单')
    await txt('12 个视频 · 0 个附件')
    const confirm = button('确认复制 12 个视频')
    assert.ok(await confirm.isDisabled())
    await assert.rejects(access(path.join(dest, 'DEMO-701', 'alternate.mp4')))
    await p.getByLabel('已核对').check()
    await confirm.click()
    await done()
    const job = p.url().split('/').pop()
    assert.deepEqual(await readFile(path.join(src, 'DEMO-701.mp4')), original)
    assert.deepEqual(
      await readFile(path.join(dest, 'DEMO-701', 'alternate.mp4')),
      original,
    )
    assert.equal((await readFile(conflict)).toString(), 'occupied')
    await click('已批准清单')
    await txt('已批准清单（只读）')
    assert.equal(await button('确认复制 12 个视频').count(), 0)
    await click('返回任务')
    await click('检查复制暂存')
    await txt('没有可安全清理的暂存文件')
    await click('返回任务')
    await link('返回整理任务').click()
    await p.getByLabel('来源路径').fill('Batch')
    await click('查询任务')
    await p.getByLabel('任务类型').selectOption('copy')
    await p.waitForURL(
      (url) =>
        url.searchParams.get('source') === 'Batch' &&
        url.searchParams.get('operation') === 'copy',
    )
    await link('查看任务').waitFor()
    assert.equal(await link('查看任务').count(), 1)
    assert.equal(await link('查看任务').getAttribute('id'), 'job-' + job)
    await link('查看任务').click()
    await p.waitForURL((url) => url.pathname.endsWith('/' + job))
    await p.goto(root + '/app/manage/storage/compare')
    await txt('历史指纹相同')
    await button('优先保留').first().click()
    await button('取消优先保留').first().waitFor()
    await p.goto(root + '/app/film/6')
    await p.getByText('文件与诊断').click()
    await link('查看全部物理位置').click()
    await txt('默认位置')
    await click('在硬盘文件中查看')
    await txt('本次仅核对文件属性')
    await click('返回物理位置')
    await click('返回影片详情')
    await p.waitForURL(/film\/6/)
    assert.deepEqual(errors, [])
    results.push({
      scope:
        '硬盘盘点、两页选择与失效、跨盘对比、冲突更名、12 份复制与原件核对、只读清单、位置往返',
      result: '通过',
    })
  } catch (e) {
    console.log((await p.locator('body').innerText()).slice(-650), errors)
    throw e
  } finally {
    await p.close()
  }
}
