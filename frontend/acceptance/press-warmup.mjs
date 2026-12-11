import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { readFile, writeFile } from 'node:fs/promises'

const browser = await chromium.launch({ channel: 'msedge' })
const build = JSON.parse(await readFile('dist/manifest.json', 'utf8')).id
try {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  p.setDefaultTimeout(11000)
  let release
  const gate = new Promise((r) => { release = r })
  // Hold only the GPU warmup worker, leaving the real player and input path intact.
  await p.context().route('**/assets/warm-glass.js', async (r) => {
    await gate
    await r.continue()
  })
  await p.goto('http://127.0.0.1:11252/app/film/6?version=36')
  assert.equal(await p.locator('meta[name=velvet-build]').getAttribute('content'), build)
  const start = p.locator('.hero .playAction')
  await start.waitFor()
  await start.evaluate((el) => {
    window.originalStart = el
    window.presses = []
    for (const e of ['pointerdown', 'pointerup', 'click', 'pointercancel']) {
      document.addEventListener(e, (ev) => window.presses.push({ type: e, onStart: !!ev.target.closest('.playAction') }), true)
    }
  })
  const box = await start.boundingBox()
  const cdp = await p.context().newCDPSession(p)
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
  })
  release()
  await p.locator('.track[data-glass-host]').waitFor()
  await p.waitForTimeout(360)
  const stable = await start.evaluate((el) => el === window.originalStart)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await p.waitForTimeout(800)
  const record = await p.evaluate(() => ({
    events: window.presses,
    count: document.querySelectorAll('video').length,
    playing: document.querySelector('video')?.currentTime > 0,
  }))
  await writeFile('evidence/press-' + build + '.json', JSON.stringify({ build, stable, ...record }, null, 2))
  console.log(build, stable, record)
  assert.ok(stable && record.count === 1 && record.playing)
} finally {
  await browser.close()
}
