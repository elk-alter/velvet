import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
export async function testLibraries(browser, root, results) {
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(9500)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const click = (name) => p.getByRole('button', { name, exact: true }).click()
  const json = async (url) => (await p.request.get(root + url)).json()
  const dirs = (await json('/api/storage/directories')).items
  const folder = dirs.find((d) => d.name === '样片导入').path
  const file = path.join(folder, 'FJ-701.mp4')
  const original = await readFile(file)
  const other = path.join(folder, 'FJ-702.mp4')
  const second = await readFile(other)
  const catalog = () => json('/api/libraries')
  await p.goto(root + '/app/manage/libraries')
  await click('导入影片目录')
  await p.getByLabel('媒体库名称').fill('新增样片')
  await click('选择目录')
  await p.getByLabel('服务端目录').fill(path.dirname(folder))
  await click('打开目录')
  await p.getByRole('alert').first().waitFor()
  assert.equal(
    await p.getByRole('button', { name: '使用此目录' }).isDisabled(),
    true,
  )
  await click('所有位置')
  await p.locator('.folderRow').filter({ hasText: '样片导入' }).click()
  await click('使用此目录')
  await click('关闭')
  await click('放弃修改')
  assert.equal((await catalog()).items.length, 1)
  await click('导入影片目录')
  await p.getByLabel('媒体库名称').fill('新增样片')
  await click('选择目录')
  await p.locator('.folderRow').filter({ hasText: '样片导入' }).click()
  await click('使用此目录')
  const scanStart = Date.now()
  const samples = []
  const collect = async (response) => {
    const url = new URL(response.url()).pathname
    if (url !== '/api/libraries' && url !== '/api/health') return
    const body = await response.json().catch(() => null)
    samples.push({
      ms: Date.now() - scanStart,
      request: response.request().method() + ' ' + url,
      status: response.status(),
      running: body?.scan?.running,
      processed: body?.scan?.processed,
      files: body?.items?.find((item) => item.path === folder)?.file_count,
    })
  }
  p.on('response', collect)
  await click('添加目录并扫描')
  const row = p.locator('article').filter({ hasText: '新增样片' })
  try {
    await row.getByText(/2 个文件/).waitFor({ timeout: 30000 })
  } catch (error) {
    const health = await json('/api/health')
    const saved = (await catalog()).items.find((item) => item.path === folder)
    console.error('Import diagnostics', {
      samples,
      files: saved?.file_count,
      running: health.scan.running,
      processed: health.scan.processed,
      errors: health.scan.errors,
      visible: await row.count(),
      alerts: await p.getByRole('alert').count(),
    })
    throw error
  } finally {
    p.off('response', collect)
  }
  const firstVisibleMs = Date.now() - scanStart
  await p.waitForFunction(
    async () => !(await (await fetch('/api/health')).json()).scan.running,
  )
  await row.getByRole('button', { name: '配置' }).click()
  await p.getByText('高级设置').click()
  await p.getByLabel(/排除规则/).fill('test/*')
  await click('保存配置')
  await p.getByText('媒体库已保存。').waitFor()
  assert.deepEqual(
    (await catalog()).items.find((item) => item.path === folder)
      .exclude_patterns,
    ['test/*'],
  )
  await row.getByRole('link', { name: '查看文件' }).click()
  await p.getByLabel('搜索库内文件').fill('701')
  await p.getByText('共 1 条 · 本页 1–1').waitFor()
  await p.locator('article a').first().click()
  await p.locator('.detail').waitFor()
  await click('← 返回')
  assert.equal(await p.getByLabel('搜索库内文件').inputValue(), '701')
  await click('返回媒体库')
  for (const rule of [true, false]) {
    await click(rule ? '目录合集规则' : '排除目录')
    await click('选择目录')
    await p.locator('.folderRow').filter({ hasText: '样片导入' }).click()
    await click('使用此目录')
    await click('预览范围')
    await p.getByText(/目录内共 .*2 个文件/).waitFor()
    assert.equal((await catalog())[rule ? 'rules' : 'excluded'].length, 0)
    await click(rule ? '应用展示规则' : '确认排除')
    await p.locator('dialog[open]').waitFor({ state: 'detached' })
    assert.equal((await catalog())[rule ? 'rules' : 'excluded'].length, 1)
  }
  await row.getByText(/0 个文件/).waitFor()
  await click('排除目录')
  await click('恢复显示')
  await row.getByText(/2 个文件/).waitFor()
  await row.locator('summary').click()
  await row.getByRole('button', { name: '移除媒体库' }).click()
  await click('关闭')
  assert.equal((await catalog()).items.length, 2)
  await row.getByRole('button', { name: '移除媒体库' }).click()
  await click('确认移除')
  await row.waitFor({ state: 'detached' })
  assert.deepEqual(await readFile(file), original)
  assert.deepEqual(await readFile(other), second)
  assert.deepEqual(errors, [])
  await p.close()
  results.push({
    width: 390,
    importScan: { firstVisibleMs, samples },
    scope:
      '目录边界、取消及导入扫描、排除规则、文件返回、合集预览、排除恢复、移除保留原件',
    result: '通过',
  })
}
