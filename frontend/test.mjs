import { testDock } from './test-dock.mjs'
import { testShell } from './test-shell.mjs'
import { testGovernance } from './test-governance.mjs'
import { testRoutes } from './test-routes.mjs'
import { testHome } from './test-home.mjs'
import { testLoading } from './test-loading.mjs'
import { testLegacy } from './test-legacy.mjs'
import { testAccess } from './test-access.mjs'
import { testSettings } from './test-settings.mjs'
import { testScrape } from './test-scrape.mjs'
import { testQuality } from './test-quality.mjs'
import { testRecovery } from './test-recovery.mjs'
import { testStorage } from './test-storage.mjs'
import { testMigration } from './test-migration.mjs'
import { testLibraries } from './test-libraries.mjs'
import { testPlayback } from './test-playback.mjs'
import { testSelection } from './test-selection.mjs'
import { testMovie } from './test-movie.mjs'
import { testCatalog } from './test-catalog.mjs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
if (process.argv.includes('--large-retry')) process.env.VELVET_LARGE_RETRY = '1'
const fixture = spawn(
  existsSync('../.venv/Scripts/python.exe')
    ? '../.venv/Scripts/python.exe'
    : 'python',
  [
    '-X',
    'utf8',
    '../scripts/preview_frontend.py',
    '--port',
    '0',
    ...(process.argv.includes('--maintenance') ? ['--maintenance'] : []),
    ...(process.env.VELVET_LARGE_RETRY === '1' ? ['--large-retry'] : []),
  ],
  { stdio: ['pipe', 'pipe', 'inherit'] },
)
const lines = createInterface({ input: fixture.stdout })
const [root] = await Promise.race([
  once(lines, 'line'),
  once(fixture, 'exit').then(([code]) => {
    throw Error('合成服务提前退出 ' + code)
  }),
])
const out = 'evidence'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const results = []
const manifest = JSON.parse(await readFile('dist/manifest.json', 'utf8'))
const assertCandidate = async () => {
  const response = await fetch(root + '/app/library')
  assert.equal(response.status, 200)
  const html = await response.text()
  assert.ok(html.includes('name="velvet-build" content="' + manifest.id + '"'))
  assert.equal(
    createHash('sha256').update(html).digest('hex'),
    manifest.files['index.html'],
    '合成服务返回的首页与锁定的构建不一致',
  )
}
let passed = false
try {
  await assertCandidate()
  if (process.env.VELVET_LARGE_RETRY === '1') {
    await testScrape(browser, root, results)
  } else if (process.argv.includes('--maintenance')) {
    await testSettings(browser, root, results)
  } else {
    await testDock(browser, root, results)
    await testShell(browser, root, results)
    await testRoutes(browser, root, results)
    await testGovernance(browser, root, results)
    await testHome(browser, root, results)
    await testLegacy(browser, root, results)
    await testLoading(browser, root, results)
    await testAccess(browser, root, results)
    await testCatalog(browser, root, results)
    await testMovie(browser, root, results)
    for (const width of [1280, 390, 320]) {
      const viewport = { width, height: width === 1280 ? 800 : 844 }
      const page = await browser.newPage({
        viewport,
        reducedMotion: 'no-preference',
        recordVideo:
          process.env.VELVET_RECORD && width !== 320
            ? { dir: out, size: viewport }
            : undefined,
      })
      page.setDefaultTimeout(7000)
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto(root + '/app/library')
      await page.getByRole('heading', { name: '月台尽头' }).waitFor()
      await page.locator('.filmCard').first().waitFor()
      await page.evaluate(() => document.fonts.ready)
      await page
        .locator('.track canvas')
        .waitFor({ state: 'attached', timeout: 12000 })
      const nav = page.getByRole('navigation', {
        name: '底部导航',
      })
      for (const tone of ['dark', 'light']) {
        await page.getByRole('button', { name: '外观', exact: true }).click()
        await page.getByLabel('明暗模式').selectOption(tone)
        await page.getByRole('button', { name: '完成', exact: true }).click()
        await page.screenshot({
          path: out + '/library-' + width + '-' + tone + '.png',
        })
      }
      const last = page.locator('.filmCard').last()
      await last.scrollIntoViewIfNeeded()
      await last.focus()
      const anchor = await last.getAttribute('id')
      const scroll = await page.locator('main').evaluate((e) => e.scrollTop)
      await last.press('Enter')
      await page.locator('.detail').waitFor()
      if (width > 720) {
        await page.locator('.shellTop .librarySearch input').waitFor()
        assert.equal(await nav.locator('.searchSlot').count(), 0)
      } else {
        await nav.locator('.searchSlot').waitFor()
        assert.equal(await page.locator('.librarySearch').count(), 0)
      }
      assert.equal(
        await nav.locator('[aria-current]').getAttribute('href'),
        '/app/library',
      )
      await page.goBack()
      await page.waitForFunction(
        ({ anchor, scroll }) =>
          document.activeElement.id === anchor &&
          Math.abs(document.querySelector('main').scrollTop - scroll) <= 2,
        { anchor, scroll },
      )
      await page.locator('main').evaluate((e) => {
        e.scrollTop = 0
      })
      const track = nav.locator('.track')
      const lens = await track.locator('canvas').elementHandle()
      const library = await track
        .getByRole('link', { name: '片库' })
        .boundingBox()
      const category = await track
        .getByRole('link', { name: '分类' })
        .boundingBox()
      const y = library.y + library.height / 2
      await page.mouse.move(library.x + library.width / 2, y)
      await page.mouse.down()
      await page.mouse.move(category.x + category.width / 2, y, { steps: 14 })
      await nav.locator('[data-glass-moving]').waitFor()
      assert.equal(new URL(page.url()).pathname, '/app/library')
      await page.mouse.up()
      await track.locator('[aria-current][href="/app/categories"]').waitFor()
      assert.equal(
        await track.locator('[aria-current]').getAttribute('href'),
        '/app/categories',
      )
      await nav.locator('[data-glass-moving]').waitFor({ state: 'detached' })
      await page.goBack()
      await track.locator('[aria-current][href="/app/library"]').waitFor()
      await nav.locator('[data-glass-moving]').waitFor()
      assert.ok(
        await lens.evaluate(
          (el) => el === document.querySelector('.track canvas'),
        ),
      )
      assert.equal(
        await track.locator('[aria-current]').getAttribute('href'),
        '/app/library',
      )
      await page.locator('.filmCard').first().waitFor()
      const field = page.getByRole('combobox', { name: '搜索影片' })
      const search = nav.getByRole('button', { name: '搜索', exact: true })
      const before =
        width === 1280 ? await field.boundingBox() : await search.boundingBox()
      await page.locator('main').evaluate((el) => {
        el.scrollTop = 370
      })
      await page.locator('main[data-scrolled]').waitFor()
      assert.notEqual(
        await page
          .locator('.shellTop')
          .evaluate((el) => getComputedStyle(el).backdropFilter),
        'none',
      )
      if (width === 1280) {
        assert.equal((await field.boundingBox()).y, before.y)
      } else {
        assert.ok(
          before.width >= 44 &&
            before.height >= 44 &&
            before.x + before.width <= width - 15,
        )
        assert.deepEqual(await search.boundingBox(), before)
        await search.click()
        await field.waitFor()
        assert.ok(
          await field.evaluate((input) => document.activeElement === input),
        )
        await page.getByRole('button', { name: '关闭搜索' }).click()
        assert.equal(
          await page.locator('main').evaluate((el) => el.scrollTop),
          370,
        )
        assert.ok(await search.evaluate((el) => document.activeElement === el))
        await search.click()
      }
      const searches = []
      const recordSearch = (req) => {
        const path = new URL(req.url()).pathname
        if (['/api/actors', '/api/categories', '/api/library/suggestions'].includes(path))
          searches.push(path)
      }
      page.on('request', recordSearch)
      await field.fill('林秋')
      await page.getByRole('option').filter({ hasText: '林秋（北）' }).waitFor()
      await page.getByRole('option').filter({ hasText: '林秋（南）' }).waitFor()
      page.off('request', recordSearch)
      assert.deepEqual(searches, ['/api/library/suggestions'])
      await field.press('Escape')
      await field.fill('DEMO-006')
      const match = page.getByRole('option').filter({ hasText: 'DEMO-006' })
      await match.waitFor()
      if (width === 1280) {
        await match.click()
        await page.locator('.detail').waitFor()
        assert.equal(await nav.count(), 1)
        await page.goBack()
        await page.locator('.filmCard').first().waitFor()
      } else {
        await field.press('Enter')
        await page.getByText('1 部作品', { exact: true }).waitFor()
        await page
          .getByRole('dialog', { name: '搜索片库' })
          .waitFor({ state: 'hidden' })
      }
      await page.getByRole('button', { name: '外观', exact: true }).click()
      const material = page.getByLabel('材质')
      assert.equal(await material.inputValue(), 'full')
      await material.selectOption('light')
      await track.locator('i').waitFor()
      const force = page.getByRole('checkbox', { name: '强制全开特效' })
      const warning = page.getByRole('alertdialog')
      await force.click()
      assert.equal(await page.locator('dialog[open]').count(), 1)
      await warning.getByRole('button', { name: '取消' }).click()
      assert.equal(await material.inputValue(), 'light')
      assert.equal(await force.isChecked(), false)
      await force.click()
      await warning.press('Escape')
      assert.equal(await material.inputValue(), 'light')
      await force.click()
      const action = warning.getByRole('button', { name: '确认开启' })
      const bounds = await action.boundingBox()
      assert.ok(Math.abs(bounds.x + bounds.width / 2 - width / 2) < 2)
      assert.ok(
        Math.abs(bounds.y + bounds.height / 2 - viewport.height / 2) < 2,
      )
      assert.equal(
        await action.evaluate(
          (el) => getComputedStyle(el.querySelector('.box-content')).boxSizing,
        ),
        'content-box',
      )
      await action.click()
      await page
        .locator('canvas[data-sweep-band]')
        .waitFor({ state: 'attached' })
      await page
        .locator('.forceAction[data-state=success]')
        .waitFor({ state: 'attached' })
      assert.ok(await page.locator('dialog.forceEffects').isVisible())
      assert.equal(
        await page.locator('.shell').getAttribute('data-crimson'),
        'true',
      )
      await page
        .locator('dialog[open]')
        .waitFor({ state: 'detached', timeout: 11000 })
      assert.equal(await page.locator('canvas[data-sweep-band]').count(), 0)
      assert.equal(
        await page.evaluate(() =>
          localStorage.getItem('velvet.platform.forceEffects'),
        ),
        'yes',
      )
      await page.getByRole('button', { name: '外观', exact: true }).click()
      assert.equal(await force.isChecked(), true)
      assert.equal(
        await page
          .locator('.track [data-glass-highlight]')
          .first()
          .evaluate((el) => getComputedStyle(el).backgroundColor),
        'rgb(134, 17, 42)',
      )
      await page.getByLabel('明暗模式').selectOption('dark')
      assert.equal(
        await page
          .locator('.appearance')
          .getByRole('button', { name: '完成' })
          .evaluate((el) => getComputedStyle(el).backgroundColor),
        'rgb(134, 17, 42)',
      )
      assert.equal(
        await page
          .locator('.shell')
          .evaluate((el) =>
            getComputedStyle(el)
              .getPropertyValue('--control')
              .trim()
              .toLowerCase(),
          ),
        '#471522',
      )
      await force.click()
      assert.equal(await material.inputValue(), 'light')
      await material.selectOption('full')
      await page.getByRole('button', { name: '完成', exact: true }).click()
      await track.locator('canvas').waitFor({ state: 'attached' })
      await nav.getByRole('link', { name: '分类', exact: true }).click()
      await page.locator('.categoryStrip').waitFor()
      await nav
        .locator('[aria-current="page"]')
        .getAttribute('href')
        .then((v) => assert.equal(v, '/app/categories'))
      await page.reload()
      await page
        .getByRole('navigation', { name: '底部导航' })
        .getByRole('link', { name: '分类', exact: true })
        .waitFor()
      const series = page
        .getByLabel('分类方式')
        .getByText('系列', { exact: true })
      await series.click()
      await page.locator('.facet').filter({ hasText: '山海之间' }).waitFor()
      await page
        .getByLabel('分类方式')
        .getByText('厂商', { exact: true })
        .click()
      await page.locator('.facet').first().click()
      await page.getByText('2 部作品', { exact: true }).waitFor()
      const card = page.locator('.filmCard').filter({ hasText: '月台尽头' })
      await card.click()
      await page.getByRole('heading', { name: '月台尽头' }).waitFor()
      await page
        .getByRole('button', { name: '1080p · 1 段', exact: true })
        .click()
      await page.waitForURL(/version=36/)
      await page.locator('.hero .playAction').click()
      await page.waitForFunction(
        () => document.querySelector('video')?.currentTime > 0,
      )
      await page.getByRole('button', { name: '网页小窗', exact: true }).click()
      const playback = await page
        .locator('video')
        .evaluate((v) => ({ src: v.currentSrc, time: v.currentTime }))
      await page.getByRole('button', { name: '← 返回', exact: true }).click()
      await page.locator('.filmCard').filter({ hasText: '夜行列车' }).click()
      await page.getByRole('heading', { name: /夜行列车/ }).waitFor()
      await page.getByRole('button', { name: '还原', exact: true }).click()
      await page.waitForFunction(({ src, time }) => {
        const v = document.querySelector('video')
        return v.currentSrc === src && v.currentTime > time
      }, playback)
      await page.getByRole('button', { name: '关闭', exact: true }).click()
      await page.goBack()
      await page.goBack()
      await page.waitForURL(/categories/)
      await page.locator('.facet').first().waitFor()
      assert.equal(
        await nav.locator('[aria-current="page"]').getAttribute('href'),
        '/app/categories',
      )
      await page.goto(root + '/app/film/6')
      await page.getByRole('heading', { name: '月台尽头' }).waitFor()
      await page.screenshot({ path: out + '/detail-' + width + '.png' })
      await page.locator('.hero .playAction').click()
      await page.waitForFunction(() => {
        const v = document.querySelector('video')
        return v && !v.paused && v.currentTime > 0
      })
      await page.getByRole('button', { name: '网页小窗', exact: true }).click()
      await page.getByRole('button', { name: '隐私', exact: true }).click()
      assert.equal(
        await page
          .locator('.heroArt')
          .evaluate((el) => getComputedStyle(el).visibility),
        'hidden',
      )
      assert.equal(await page.locator('video').count(), 0)
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
      )
      assert.deepEqual(errors, [])
      results.push({
        width,
        scope:
          '玻璃拖动、历史返回、搜索、全效确认与取消、厂商范围、版本切换、小窗跨片连续、返回、隐私',
        result: '通过',
      })
      const video = page.video()
      await page.close()
      if (video) {
        await video.saveAs(out + '/journey-' + width + '.webm')
        await video.delete()
      }
    }
    {
      const p = await browser.newPage({
        viewport: { width: 390, height: 844 },
        reducedMotion: 'reduce',
      })
      p.setDefaultTimeout(7000)
      const click = (name) =>
        p.getByRole('button', { name, exact: true }).click()
      const count = (n) => p.getByText(n + ' 部作品', { exact: true }).waitFor()
      const position = async (id) =>
        (
          await (
            await p.request.get(
              root + '/api/library/detail?id=' + id + '&exact=1',
            )
          ).json()
        ).detail.selected.position
      await p.goto(root + '/app/library')
      await count(35)
      await click('外观')
      await p.getByLabel('材质').selectOption('solid')
      await p.getByRole('checkbox', { name: '强制全开特效' }).click()
      await click('确认开启')
      await p.locator('dialog[open]').waitFor({ state: 'detached' })
      await p.reload()
      await p.locator('.shell[data-crimson=true]').waitFor()
      await click('外观')
      await p.getByRole('checkbox', { name: '强制全开特效' }).click()
      assert.equal(await p.getByLabel('材质').inputValue(), 'solid')
      await click('完成')
      await click('筛选')
      await click('4K+')
      await click('夜景')
      await click('取消')
      await count(35)
      assert.equal(new URL(p.url()).search, '')
      await click('筛选')
      await click('夜景')
      await click('风景')
      await click('应用筛选 · 2')
      await count(1)
      await click('夜景 ×')
      await count(3)
      await click('收藏')
      await count(2)
      assert.deepEqual(
        (
          await p
            .locator('.filmCard')
            .evaluateAll((cards) => cards.map((c) => c.id))
        ).sort(),
        ['film-3', 'film-4'],
      )
      await p.locator('#film-3').click()
      await click('取消收藏')
      await p
        .locator('.detail')
        .getByRole('button', { name: '收藏', exact: true })
        .waitFor()
      await click('← 返回')
      await count(1)
      await click('风景 ×')
      await click('未观看')
      await count(33)
      assert.equal(await p.locator('.hero').count(), 0)
      await p.goto(root + '/app/film/6?version=36')
      await p.locator('.credits a[id^=credit-series-]').first().click()
      await p.locator('.filmCard').first().waitFor()
      await click('未观看')
      await click('← 返回原片')
      await p.waitForURL(/film\/6\?version=36/)
      await p.waitForFunction(() =>
        document.activeElement.id.startsWith('credit-series-'),
      )
      await p.goto(root + '/app/library')
      await click('观看记录')
      const history = p.getByRole('dialog', { name: '观看记录' })
      const row = history
        .locator('article')
        .filter({ hasText: '夜行列车 · 35' })
      const before = await position(35)
      assert.ok(before > 0)
      await row.locator('summary').click()
      await row.getByText('清除该分段进度').click()
      await click('取消')
      assert.equal(await position(35), before)
      await row.locator('summary').click()
      await row.getByText('清除该分段进度').click()
      await click('确认清除')
      await row.waitFor({ state: 'detached' })
      assert.equal(await position(35), 0)
      const other = history
        .locator('article')
        .filter({ hasText: '月台尽头' })
        .first()
      const original = await Promise.all([position(6), position(36)])
      await other.locator('summary').click()
      const changed = p.waitForResponse(
        (r) =>
          r.url().endsWith('/api/playback-history') &&
          r.request().method() === 'POST',
      )
      await other.getByText('仅从历史移除').click()
      assert.ok((await changed).ok())
      assert.deepEqual(await Promise.all([position(6), position(36)]), original)
      await history.getByText('关闭').click()
      await p.close()
      results.push({
        width: 390,
        scope:
          '减弱动效、强制全效刷新与还原、标签交集与取消、收藏与未观看、系列返回版本和焦点、清除与移除历史',
        result: '通过',
      })
    }
    await testSelection(browser, root, results)
    await testPlayback(browser, root, results)
    await testLibraries(browser, root, results)
    await testSettings(browser, root, results)
    await testQuality(browser, root, results)
    await testScrape(browser, root, results)
    await testStorage(browser, root, results)
    await testMigration(browser, root, results)
    await testRecovery(browser, root, results)
  }
  await assertCandidate()
  passed = true
  console.log(JSON.stringify(results))
} finally {
  await writeFile(
    out +
      (process.argv.includes('--maintenance')
        ? '/maintenance-results.json'
        : process.env.VELVET_LARGE_RETRY === '1'
          ? '/large-results.json'
          : '/results.json'),
    JSON.stringify(
      { browser: browser.version(), build: manifest.id, passed, results },
      null,
      2,
    ),
  )
  await browser.close()
  lines.close()
  const stopped = once(fixture, 'exit')
  fixture.stdin.end()
  const [code] = await stopped
  assert.equal(code, 0, '合成服务未正常关闭')
}
