import assert from 'node:assert/strict'
export async function testScrape(browser, root, results) {
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(8500)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const button = (name, el = p) => el.getByRole('button', { name, exact: true })
  const click = (name, el) => button(name, el).first().click()
  const link = (name, el = p) =>
    el.getByRole('link', { name, exact: true }).first().click()
  const text = (s) => p.getByText(s).first().waitFor()
  const api = async (url) => (await p.request.get(root + '/api/' + url)).json()
  const base = root + '/app/manage/scrape'
  const wide = process.env.VELVET_LARGE_RETRY === '1'
  const expected = wide ? 52 : 30
  const full = '重试当前筛选内可重试项（' + expected + '）'
  try {
    await p.goto(base)
    await button(full).waitFor()
    await click('预览本页')
    await text('仅本页 15 项')
    await click('取消')
    await p.locator('main article input').first().check()
    await click('下一页')
    await p.locator('main article input').first().check()
    await click('预览已选 2 项')
    await text('2 项可重试')
    await click('取消')
    assert.equal((await api('amane-jobs')).batches.length, 0)
    await p.getByLabel('失败原因').selectOption('retryable')
    await text('已清空旧选择')
    await link('网络检测', p.locator('main article').first())
    await click('检测已启用来源')
    await text('连接正常，匹配情况未知')
    await text('连接失败 需登录')
    await click('返回刮削任务')
    assert.equal(await p.getByLabel('失败原因').inputValue(), 'retryable')
    await p.getByLabel('失败原因').selectOption('')
    await click(full)
    await text('1 项已在队列 · 4 项需人工处理')
    if (wide) await text('首批 50 项，剩余 2 项')
    await p.screenshot({ path: 'evidence/retry-' + expected + '-390.png' })
    await click('确认重试 ' + expected + ' 项')
    await text('本批已完成')
    const q = await api('amane-jobs?status=queued&limit=100')
    assert.equal(q.batches[0].submitted, expected)
    assert.equal(q.batches[0].uncertain, 0)
    assert.equal(new Set(q.jobs.map((j) => j.code)).size, expected)
    await link('来源管理')
    await click('调整来源与字段')
    const dialog = p.getByRole('dialog')
    const previous = await api('source-catalog')
    await click('下移', dialog)
    await p.getByLabel('排序范围').selectOption('actors')
    await p.getByLabel('添加来源').selectOption('javdb')
    await click('保存全部顺序')
    await text('来源顺序已保存')
    const changed = await api('source-catalog')
    assert.equal(changed.order[0], previous.order[1])
    assert.deepEqual(changed.priorities.actors, ['javdb'])
    await click('预览推荐来源')
    await click('关闭', dialog)
    assert.equal((await api('source-catalog')).strategy, 'custom')
    await p.getByLabel('查找来源').fill('javdb')
    await link('站点凭据')
    await p.getByLabel('测试 Cookie').fill('test=local-only')
    await click('保存连接设置')
    await text('已配置')
    assert.equal(await p.getByLabel('测试 Cookie').inputValue(), '')
    assert.ok(
      !JSON.stringify(await api('scrape-sites')).includes('test=local-only'),
    )
    await click('清除 Cookie')
    await click('取消', dialog)
    await click('清除 Cookie')
    await click('确认清除')
    await text('凭据已清除')
    await click('返回来源管理')
    await link('执行与网络')
    await p.getByLabel('网络方式').selectOption('custom')
    await p.getByLabel('代理地址').fill('http://127.0.0.1:1')
    await click('保存网络设置')
    await text('当前生效 · 自定义代理')
    await p.getByLabel('网络方式').selectOption('system')
    await click('保存网络设置')
    await text('当前生效 · 系统网络')
    await p.goto(root + '/app/library?q=DEMO-001')
    await click('更多')
    await link('按筛选修复资料')
    await text('DEMO-001')
    await click('预览修复范围')
    await text('1 部作品 · 1 个文件 · 1 条任务')
    await click('确认仅补演员')
    await text('已处理 1 项 · 剩余 0 项')
    await text('合成来源')
    await click('关闭', dialog)
    await p.goto(root + '/app/library?q=DEMO-002')
    await click('更多')
    await link('按筛选修复资料')
    await click('预览修复范围')
    await text('跳过锁定字段 1 项')
    assert.ok(await button('确认仅补演员').isDisabled())
    assert.deepEqual(errors, [])
    results.push({
      scope:
        expected +
        ' 项合成重试、选择取消、来源排序、凭据不回显、代理与模拟诊断、按片修复和字段锁',
      result: '通过',
    })
  } catch (e) {
    console.log(errors, (await p.locator('body').innerText()).slice(0, 600))
    throw e
  } finally {
    await p.close()
  }
}
