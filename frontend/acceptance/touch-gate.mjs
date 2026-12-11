import { chromium } from 'playwright-core'
import { writeFile, readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ channel: 'msedge' })
try {
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  })
  p.setDefaultTimeout(8000)
  await p.goto('http://127.0.0.1:11252/app/library')
  const build = await p
    .locator('meta[name=velvet-build]')
    .getAttribute('content')
  assert.equal(
    build,
    JSON.parse(await readFile('dist/manifest.json', 'utf8')).id,
  )
  await p.locator('.filmCard').first().waitFor()
  await p.locator('.dock canvas').first().waitFor({ state: 'attached' })
  await p.waitForTimeout(400)
  const track = p.locator('.dock .track')
  const centers = await track.locator('a').evaluateAll((items) =>
    items.map((el) => {
      const r = el.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    }),
  )
  const dev = await p.context().newCDPSession(p)
  const touch = (type, points) =>
    dev.send('Input.dispatchTouchEvent', { type, touchPoints: points })
  const results = []
  const log = async (name) => {
    await p.waitForTimeout(480)
    const x = await p.evaluate(() => ({
      url: location.pathname,
      current: document.querySelector('.dock [aria-current]').pathname,
      focus: document.activeElement.pathname,
      top: document.querySelector('main').scrollTop,
      window: scrollY,
      index: history.state.idx,
      length: history.length,
    }))
    results.push({ name, ...x })
    console.log(name, x)
    assert.equal(x.window, 0)
    assert.equal(x.current, x.url)
    return x
  }
  await track.locator('a').first().focus()
  await p.locator('main').evaluate((m) => (m.scrollTop = 218))
  const old = await log('start')
  await touch('touchStart', [centers[0]])
  for (let i = 1; i <= 14; i++) {
    await touch('touchMove', [
      {
        x: centers[0].x + ((centers[3].x - centers[0].x) * i) / 14,
        y: centers[0].y,
      },
    ])
    await p.waitForTimeout(15)
  }
  await touch('touchEnd', [])
  await p.waitForURL('**/app/manage')
  const dragged = await log('touch drag')
  assert.equal(dragged.index, old.index + 1)
  assert.equal(dragged.focus, dragged.url)
  await p.goBack()
  const restored = await log('back')
  assert.equal(restored.top, old.top)
  assert.equal(restored.focus, old.focus)
  await p.keyboard.press('Tab')
  assert.equal((await log('Tab')).focus, '/app/actors')
  await p.keyboard.press('Enter')
  await p.waitForURL('**/app/actors')
  const actors = await log('Enter')
  assert.equal(actors.index, old.index + 1)
  assert.equal(actors.focus, actors.url)
  await writeFile(
    'evidence/touch-gate.json',
    JSON.stringify({ build, results }, null, 2),
  )
} finally {
  await browser.close()
}
