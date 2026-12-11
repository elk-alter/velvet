import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const b = await chromium.launch({ channel: 'msedge' })
const firstClick = process.argv.includes('--first-click')
const report = { browser: b.version(), samples: [] }
const test = async (old, n) => {
  const mode = old ? 'installed' : 'new'
  const sub = spawn(
    '../.venv/Scripts/python.exe',
    ['-B', '-X', 'utf8', 'acceptance/paired.py', mode],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  )
  const done = once(sub, 'exit')
  const reader = createInterface({ input: sub.stdout })
  const p = await b.newPage({
    viewport: { width: 1280, height: 800 },
    colorScheme: 'light',
  })
  p.setDefaultTimeout(14000)
  try {
    const [msg] = await Promise.race([once(reader, 'line'), done])
    const { url, source, ui } = JSON.parse(msg)
    const result = { mode, source, ui, search: [], next: [] }
    await p.addInitScript(() => {
      localStorage.setItem('velvet-page-size', '24')
      localStorage.setItem('velvet-appearance', 'glass')
      localStorage.setItem('velvet.platform.tone', 'light')
    })
    p.on('pageerror', (e) => console.log('browser', e.message.slice(0, 120)))
    await p.goto(url + (old ? '/' : '/app/library'), {
      waitUntil: 'domcontentloaded',
    })
    const selector = old ? '#grid .movieCard' : 'a.filmCard'
    const cards = p.locator(selector)
    await p.waitForFunction(
      (sel) =>
        document.querySelectorAll(sel).length === 24 &&
        document.querySelector(sel).getBoundingClientRect().width > 0,
      selector,
      { timeout: 45000 },
    )
    result.ready = await p.evaluate(() => Math.round(performance.now()))
    console.log(mode, result.ready)
    if (firstClick) {
      const next = p
        .getByRole('button', { name: '下一页', exact: true })
        .first()
      const key = old ? 'data-video-id' : 'id'
      const last = await cards.first().getAttribute(key)
      await p.evaluate(() =>
        window.addEventListener(
          'click',
          () => (window.actionStart = performance.now()),
          { capture: true, once: true },
        ),
      )
      await next.click()
      await p.waitForFunction(
        ([sel, key, id]) => {
          const card = document.querySelector(sel)
          return (
            card &&
            card.getAttribute(key) !== id &&
            card.getBoundingClientRect().width > 0
          )
        },
        [selector, key, last],
      )
      result.click = await p.evaluate(() => Math.round(window.actionStart))
      result.firstPageChange = await p.evaluate(() =>
        Math.round(performance.now()),
      )
    } else {
      await p.waitForTimeout(2300)
      const entry = p
        .locator(
          old ? '.cinemaSearch input:visible' : '.librarySearch input:visible',
        )
        .first()
      const next = p
        .getByRole('button', { name: '下一页', exact: true })
        .first()
      const key = old ? 'data-video-id' : 'id'
      for (let i = 0; i < n; i++) {
        const last = await cards.first().getAttribute(key)
        await p.evaluate(() =>
          window.addEventListener(
            'click',
            () => (window.actionStart = performance.now()),
            { capture: true, once: true },
          ),
        )
        await next.click()
        await p.waitForFunction(
          ([sel, key, id]) => {
            const card = document.querySelector(sel)
            return (
              card &&
              card.getAttribute(key) !== id &&
              card.getBoundingClientRect().width > 0
            )
          },
          [selector, key, last],
        )
        result.next.push(
          await p.evaluate(() =>
            Math.round(performance.now() - window.actionStart),
          ),
        )
      }
      for (let i = 0; i < n; i++) {
        if (old && !(await entry.isVisible()))
          await p.locator('.librarySearchButton').click()
        const term = 'DEMO-' + (23200 + i)
        await p.evaluate(() =>
          window.addEventListener(
            'input',
            () => (window.actionStart = performance.now()),
            { capture: true, once: true },
          ),
        )
        await entry.fill(term)
        if (!old) await entry.press('Enter')
        await p.waitForFunction(
          ([sel, q]) => {
            const s = document.querySelectorAll(sel)
            return (
              s.length === 1 &&
              s[0].innerText.includes(q) &&
              s[0].getBoundingClientRect().width > 0
            )
          },
          [selector, term],
        )
        result.search.push(
          await p.evaluate(() =>
            Math.round(performance.now() - window.actionStart),
          ),
        )
        if (old) await entry.fill('')
        else await p.goBack()
        await cards.nth(23).waitFor()
      }
    }
    report.samples.push(result)
    await writeFile(
      'evidence/' +
        (n === 1
          ? 'pair-smoke'
          : firstClick
            ? 'pair-first-click'
            : 'pair-final') +
        '.json',
      JSON.stringify(report, null, 2),
    )
    console.log(mode, 'complete', n)
  } finally {
    await p.close()
    sub.stdin.end()
    await done
  }
}
try {
  for (let i = 0; i < (process.argv.includes('--smoke') ? 1 : 3); i++) {
    for (const old of [i % 2 === 0, i % 2 !== 0])
      await test(old, process.argv.includes('--smoke') ? 1 : 7)
  }
} finally {
  await b.close()
}
