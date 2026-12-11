import { chromium } from 'playwright-core'
import { writeFile, readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const id = JSON.parse(await readFile('dist/manifest.json', 'utf8')).id
const browser = await chromium.launch({ channel: 'msedge' })
const root = 'http://127.0.0.1:11252/app/'
const results = []
try {
  for (const width of [390, 1280])
    for (const tone of ['light', 'dark'])
      for (const reduce of [false, true]) {
        const viewport = { width, height: width === 390 ? 844 : 800 }
        const label = [id, width, tone, reduce ? 'reduced' : 'normal'].join('-')
        const p = await browser.newPage({
          viewport,
          recordVideo: { dir: 'evidence', size: viewport },
          reducedMotion: reduce ? 'reduce' : 'no-preference',
        })
        p.setDefaultTimeout(12000)
        const errors = []
        p.on('pageerror', (e) => errors.push(e.message))
        await p.addInitScript(
          (t) => localStorage.setItem('velvet.platform.tone', t),
          tone,
        )
        const pause = (n) => p.waitForTimeout(n)
        const main = p.locator('main')
        const wait = async (sel) => {
          await p.locator(sel).first().waitFor()
          await pause(260)
        }
        const button = (name) =>
          p.getByRole('button', { name, exact: true }).click()
        const home = () => wait('.homeHero')
        const nav = async (name, sel) => {
          await p.locator('.dock').getByRole('link', { name }).click()
          await wait(sel)
        }
        const delay = async (pattern, ms) =>
          p.route(
            pattern,
            async (r) => {
              await new Promise((ok) => setTimeout(ok, ms))
              await r.continue().catch(() => {})
            },
            { times: 1 },
          )
        await p.goto(root + 'library')
        assert.equal(
          await p.locator('meta[name=velvet-build]').getAttribute('content'),
          id,
        )
        await home()
        await p
          .locator('.serviceStamp')
          .getByText('在线', { exact: true })
          .waitFor()
        await p.evaluate(() => {
          const qs = (s) => document.querySelector(s)
          const bars = ['.shellTop', '.dock', '.serviceStamp'].map(qs)
          const box = (b) => {
            const r = b.getBoundingClientRect()
            return [r.x, r.y, r.width, r.height]
          }
          const original = bars.map(box)
          const stats = (window.capture = {
            frames: 0,
            empty: 0,
            shift: 0,
            invalidStamp: 0,
            pages: [],
            issues: [],
            original,
          })
          const sample = () => {
            const main = qs('main'),
              heading = qs('main h1')
            const route = location.pathname + location.search
            if (stats.pages.at(-1) !== route) stats.pages.push(route)
            const empty =
              !main ||
              !heading?.getClientRects().length ||
              !!main.querySelector('.queryProgress') ||
              main.innerText.includes('正在打开页面') ||
              !Array.from(main.children).some(
                (el) =>
                  el.getClientRects().length &&
                  el.getBoundingClientRect().bottom >
                    main.getBoundingClientRect().top &&
                  Number(getComputedStyle(el).opacity) > 0,
              )
            const shift = bars.some(
              (b, i) =>
                !b.isConnected ||
                getComputedStyle(b).visibility === 'hidden' ||
                Number(getComputedStyle(b).opacity) === 0 ||
                box(b).some((v, k) => Math.abs(v - original[i][k]) > 1),
            )
            const invalid = !['©', 'Velvet', 'GPL-3.0', '在线'].every((s) =>
              bars[2].innerText.includes(s),
            )
            if ((empty || shift || invalid) && stats.issues.length < 4)
              stats.issues.push({
                route,
                empty,
                shift,
                invalid,
                boxes: bars.map(box),
                time: performance.now(),
              })
            stats.frames++
            stats.empty += Number(empty)
            stats.shift += Number(shift)
            stats.invalidStamp += Number(invalid)
            requestAnimationFrame(sample)
          }
          requestAnimationFrame(sample)
        })
        await delay('**/api/library/detail?*', 420)
        await p.locator('.homeHero .actions a').first().click()
        await wait('.detail')
        if (width === 390) {
          const y = await main.evaluate((el) => {
            el.scrollTop = 191
            return el.scrollTop
          })
          assert.ok(y > 0)
          await p.locator('.searchSlot').click()
          await p.locator('.searchOverlay input:focus').waitFor()
          await p.locator('.searchOverlay input').fill('DEMO-006')
          await pause(350)
          await button('关闭搜索')
          await p.locator('.searchSlot:focus').waitFor()
          assert.equal(await main.evaluate((el) => el.scrollTop), y)
        }
        await p.goBack()
        await home()
        for (const [name, sel, api] of [
          ['分类', '.facet', 'categories'],
          ['演员', '.personCard', 'actors'],
          ['管理', '.managementGrid', 'health'],
        ]) {
          await delay('**/api/' + api, 430)
          await nav(name, sel)
          await nav('片库', '.homeHero')
        }
        await delay('**/api/library/query?*mode=favorite*', 900)
        const pending = p.waitForRequest('**/api/library/query?*mode=favorite*')
        await button('收藏')
        await pending
        await pause(80)
        await button('未观看')
        await p.waitForURL('**/library?mode=unwatched')
        const cards = () =>
          p
            .locator('.filmCard')
            .evaluateAll((items) => items.map((el) => el.id))
        const expect = await cards()
        await pause(1050)
        assert.ok(expect.length > 2)
        assert.deepEqual(await cards(), expect)
        assert.ok(p.url().endsWith('mode=unwatched'))
        await button('重置全部')
        await home()
        const stats = await p.evaluate(() => window.capture)
        const video = p.video()
        await p.close()
        await video.saveAs('evidence/' + label + '.webm')
        await video.delete()
        results.push({
          label,
          ...stats,
          errors,
          searchRestore: width === 390,
          latest: expect.length,
        })
        console.log(
          label,
          stats.frames,
          stats.empty,
          stats.shift,
          stats.invalidStamp,
          errors.length,
        )
        await writeFile(
          'evidence/transitions-' + id + '.json',
          JSON.stringify(results, null, 2),
        )
      }
  assert.equal(results.length, 8)
  for (const run of results) {
    assert.ok(run.frames > 0, run.label)
    assert.deepEqual(
      [run.empty, run.shift, run.invalidStamp, run.errors.length],
      [0, 0, 0, 0],
      run.label,
    )
  }
} finally {
  await browser.close()
}
