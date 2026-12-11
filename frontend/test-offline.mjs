import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import assert from 'node:assert/strict'

const current = JSON.parse(await readFile('dist/manifest.json', 'utf8')).id
const previous = process.argv[2]
if (!/^[0-9a-f]{16}$/.test(previous) || current === previous)
  throw Error('Pass a distinct previous local build id')
const builds = [previous, current]
const archives = builds.map((id) => 'evidence/velvet-ui-' + id + '.zip')
for (const zip of archives) assert.ok(existsSync(zip), zip + ' missing')
const app = spawn(
  existsSync('../.venv/Scripts/python.exe')
    ? '../.venv/Scripts/python.exe'
    : 'python',
  [
    '-X',
    'utf8',
    '../scripts/preview_frontend.py',
    '--port',
    '0',
    '--bundles',
    ...archives,
  ],
  { stdio: ['pipe', 'pipe', 'inherit'] },
)
const closed = once(app, 'exit')
const lines = createInterface({ input: app.stdout })[Symbol.asyncIterator]()
const next = async () => {
  const msg = await lines.next()
  assert.ok(!msg.done, 'offline fixture stopped')
  return msg.value
}
let browser
try {
  const origin = await next()
  browser = await chromium.launch({ channel: 'msedge', headless: true })
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(8500)
  const errors = [],
    steps = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', async (route) => {
    const u = new URL(route.request().url())
    if (u.origin !== origin) {
      errors.push(u.origin)
      return route.abort()
    }
    return route.continue()
  })
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  const position = async () =>
    (
      await (
        await page.request.get(origin + '/api/library/detail?id=36&exact=1')
      ).json()
    ).detail.selected.position
  await page.goto(origin + '/app/library?mode=favorite')
  await page.locator('.filmCard').first().waitFor()
  await click('外观')
  await page.getByLabel('明暗模式').selectOption('light')
  await click('完成')
  const resultIds = () =>
    page.locator('.filmCard').evaluateAll((cards) => cards.map((c) => c.id))
  const ids = await resultIds()
  await page.goto(origin + '/app/film/6?version=36')
  await page.locator('.hero .playAction').click()
  await page.waitForFunction(
    () => document.querySelector('video')?.readyState >= 2,
  )
  await page.locator('video').evaluate((v) => {
    v.currentTime = 7
    v.pause()
  })
  await page.waitForFunction(
    () => document.querySelector('video')?.currentTime >= 7,
  )
  await click('关闭')
  await page.waitForFunction(
    async () =>
      (await (await fetch('/api/library/detail?id=36&exact=1')).json()).detail
        .selected.position >= 7,
  )
  const saved = await position()
  for (const index of [0, 1, 0]) {
    app.stdin.write(String(index) + '\n')
    assert.equal(await next(), builds[index])
    await page.goto(origin + '/app/library?mode=favorite')
    await page.locator('.filmCard').first().waitFor()
    assert.equal(
      await page.locator('meta[name=velvet-build]').getAttribute('content'),
      builds[index],
    )
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light')
    assert.deepEqual(await resultIds(), ids)
    assert.equal(await position(), saved)
    await page.goto(origin + '/app/manage/settings')
    await page.getByRole('heading', { name: '常规设置' }).waitFor()
    if (index === 1) await page.getByText('前端构建 ' + current).waitFor()
    await page.goto(origin + '/app/film/6?version=36')
    await page.locator('.hero .playAction').click()
    await page.waitForFunction((s) => {
      const v = document.querySelector('video')
      return v && v.readyState >= 2 && v.currentTime >= s - 0.15 && !v.paused
    }, saved)
    await page.locator('video').evaluate((v, s) => {
      v.pause()
      v.currentTime = s
    }, saved)
    await click('关闭')
    steps.push({ build: builds[index], saved, ids, played: true })
  }
  assert.deepEqual(errors, [])
  await writeFile(
    'evidence/offline.json',
    JSON.stringify({ browser: browser.version(), steps, errors }, null, 2),
  )
  console.log('Offline review upgrade + rollback', steps)
} finally {
  await browser?.close()
  app.stdin.end()
  const [code] = await closed
  assert.equal(code, 0)
}
