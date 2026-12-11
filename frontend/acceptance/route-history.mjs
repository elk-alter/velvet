import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { routeCases } from '../test-routes.mjs'

const origin = 'http://127.0.0.1:11252'
const build = JSON.parse(await readFile('dist/manifest.json', 'utf8')).id
const browser = await chromium.launch({ channel: 'msedge' })
const log = [], issues = []
try {
  for (const width of [320, 1280]) {
    const p = await browser.newPage({
      viewport: { width, height: width === 320 ? 844 : 800 },
      reducedMotion: 'reduce',
    })
    p.setDefaultTimeout(8500)
    p.on('pageerror', (e) => issues.push(e.message))
    // Only allow the failed-jobs tab to preview its eligible count.
    await p.route('**/*', (r) => {
      const req = r.request()
      const url = new URL(req.url())
      if (url.origin === origin && (['GET','HEAD'].includes(req.method()) ||
        (req.method() === 'POST' && url.pathname === '/api/amane-retry-filter-preview' &&
        req.postData() === JSON.stringify({ reason: '', explain: true })))) return r.continue()
      issues.push([req.method(), url.pathname])
      return r.abort()
    })
    const check = async (path, current, focused) => {
      await p.waitForURL(origin + '/app/' + path)
      await p.locator('.dock a[aria-current="page"][href="/app/' + current + '"]').waitFor()
      // The optional continue-watching hero has its own h1 above the library.
      const heading = path.startsWith('library') ? 'main .sheet .titleRow h1' : 'main h1'
      await p.locator(heading).first().waitFor()
      const state = await p.evaluate(async (selector) => {
        await new Promise(requestAnimationFrame)
        await new Promise(requestAnimationFrame)
        return {
          build: document.querySelector('meta[name=velvet-build]').content,
          title: document.querySelector(selector).textContent,
          active: [...document.querySelectorAll('.dock [aria-current]')].map((a) => a.pathname),
          focus: document.activeElement.pathname,
          index: history.state.idx,
          top: scrollY,
        }
      }, heading)
      assert.equal(state.build, build)
      assert.notEqual(state.title, '页面不存在')
      assert.deepEqual(state.active, ['/app/' + current])
      if (focused) assert.equal(state.focus, '/app/' + current)
      assert.equal(state.top, 0)
      return state
    }
    for (const path of routeCases) {
      const base = path.split(/[/?]/)[0]
      const from = ['discovery','film'].includes(base) ? 'library' : base
      const to = from === 'actors' ? 'categories' : 'actors'
      const item = { width, path, to }
      log.push(item)
      await p.goto(origin + '/app/' + path)
      item.direct = await check(path, from, false)
      await p.reload()
      item.refresh = await check(path, from, false)
      assert.equal(item.refresh.title, item.direct.title)
      await p.locator('.dock a[href="/app/' + to + '"]').focus()
      await p.keyboard.press('Enter')
      item.enter = await check(to, to, true)
      assert.equal(item.enter.index, item.refresh.index + 1)
      await p.goBack()
      item.back = await check(path, from, true)
      assert.equal(item.back.index, item.refresh.index)
      assert.equal(item.back.title, item.direct.title)
      await p.goForward()
      item.forward = await check(to, to, true)
      assert.equal(item.forward.index, item.enter.index)
    }
    await p.close()
  }
  assert.deepEqual(issues, [])
  assert.equal(log.length, 2 * routeCases.length)
  console.log(build, log.length, 'round trips passed')
} finally {
  await writeFile('evidence/route-history.json', JSON.stringify({ build, log, issues }, null, 2))
  await browser.close()
}
