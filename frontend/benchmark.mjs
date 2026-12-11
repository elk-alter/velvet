import { chromium } from 'playwright-core'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createInterface } from 'node:readline'
import { cpus, release } from 'node:os'
import assert from 'node:assert/strict'

const edge = await chromium.launch({ channel: 'msedge', headless: true })
const report = {
  browser: edge.version(),
  cpu: cpus()[0].model,
  os: release(),
  viewport: { width: 1280, height: 800 },
  files: 50000,
  headless: true,
  build: createHash('sha256')
    .update(await readFile('dist/assets/main.js'))
    .digest('hex'),
  samples: [],
  details: [],
  repeat: [],
  pages: [],
  filters: [],
  repeatFilters: [],
  id: JSON.parse(await readFile('dist/manifest.json', 'utf8')).id,
  summary: {},
}
const key =
  'evidence/benchmark' +
  (process.argv.includes('--smoke') ? '-smoke' : '') +
  '.json'
await mkdir('evidence', { recursive: true })
async function save() {
  await writeFile(key, JSON.stringify(report, null, 2))
}
async function first(page, origin) {
  await page.goto(origin + '/app/library', { waitUntil: 'domcontentloaded' })
  return page.evaluate(async () => {
    const ready = (selector) => {
      const el = document.querySelector(selector)
      return el && el.getBoundingClientRect().width > 0
    }
    const start = performance.now()
    const gaps = []
    let frame = performance.now()
    let actualStage = null,
      progress = null,
      stage = null,
      card = null
    while (performance.now() - start < 90000) {
      await new Promise(requestAnimationFrame)
      if (performance.now() - frame > 90)
        gaps.push([Math.round(frame), Math.round(performance.now() - frame)])
      frame = performance.now()
      if (!progress && ready('.queryProgress progress'))
        progress = Math.round(performance.now())
      if (
        !actualStage &&
        ready('.queryProgress progress') &&
        !document
          .querySelector('.queryProgress')
          .textContent.includes('正在加载片库')
      )
        actualStage = Math.round(performance.now())
      if (!stage && ready('.queryProgress progress[value]'))
        stage = Math.round(performance.now())
      const link = document.querySelector('.filmCard')
      if (
        link &&
        link.href &&
        ready('.filmCard') &&
        ready('.titleRow') &&
        document.querySelector('.count')?.textContent.includes('50000')
      ) {
        card ??= Math.round(performance.now())
        const img = link.querySelector('img')
        if (img?.complete && img.naturalWidth > 0) {
          await new Promise(requestAnimationFrame)
          const list = performance
            .getEntriesByType('resource')
            .find((r) => r.name.includes('/api/library/query?limit='))
          return {
            card,
            gaps,
            progress,
            actualStage,
            firstNumericProgress: stage,
            thumbnail: Math.round(performance.now()),
            queryBytes: list?.decodedBodySize,
            polls: performance
              .getEntriesByType('resource')
              .filter((r) => r.name.endsWith('/query-progress'))
              .map((r) => [Math.round(r.startTime), Math.round(r.duration)]),
            thumbs: performance
              .getEntriesByType('resource')
              .filter((r) => r.name.includes('/thumb/')).length,
            material: document.querySelector('.shell').dataset.material,
          }
        }
      }
      if (document.querySelector('[role=alert]'))
        throw Error(document.querySelector('[role=alert]').innerText)
    }
    throw Error('未显示 50000 条片库 ' + document.body.innerText.slice(0, 240))
  })
}
async function take(page, target, selector, change) {
  await target.evaluate((el) =>
    el.addEventListener(
      'click',
      () => {
        window.clickedAt = performance.now()
      },
      { once: true, capture: true },
    ),
  )
  await target.click()
  return page.evaluate(
    async ({ selector, change }) => {
      const started = window.clickedAt
      let feedback
      while (performance.now() - started < 5000) {
        await new Promise(requestAnimationFrame)
        const found = document.querySelector(selector)
        if (!document.getElementById(change))
          feedback ??= Math.round(performance.now() - started)
        if (
          found &&
          found.getBoundingClientRect().width &&
          !found.disabled &&
          !document.getElementById(change)
        ) {
          const box = found.getBoundingClientRect()
          if (
            !found.contains(
              document.elementFromPoint(
                box.x + box.width / 2,
                box.y + box.height / 2,
              ),
            )
          )
            continue
          return { feedback, ms: Math.round(performance.now() - started) }
        }
      }
      throw Error(
        '操作区不可用 ' +
          selector +
          ' ' +
          document.body.innerText.slice(0, 160),
      )
    },
    { selector, change },
  )
}
async function interactions(page, n) {
  const firstCard = page.locator('a.filmCard').first()
  for (let i = 0; i < n; i++) {
    for (const list of [report.details, report.repeat]) {
      const entry = page.locator('a.filmCard').nth(i % 20),
        id = await entry.getAttribute('id')
      list.push(await take(page, entry, '.detail .playAction', id))
      await page.goBack()
      await page.locator('#' + id).waitFor()
    }
  }
  for (let i = 0; i < n; i++) {
    const id = await firstCard.getAttribute('id')
    const step = await take(
      page,
      page.getByRole('button', { name: '下一页', exact: true }),
      'a.filmCard',
      id,
    )
    assert.equal(
      new URL(page.url()).searchParams.get('offset'),
      String(24 * (i + 1)),
    )
    report.pages.push(step.ms)
  }
  for (let i = 0; i < n; i++) {
    const term = 'DEMO-' + (23200 + i)
    for (const list of [report.filters, report.repeatFilters]) {
      const search = page.locator('.librarySearch input').first()
      await search.fill(term)
      // Time the actual Enter event to a correct, visible card after navigation.
      await page.evaluate(() =>
        window.addEventListener(
          'keydown',
          () => {
            window.searchAt = performance.now()
          },
          { once: true, capture: true },
        ),
      )
      await search.press('Enter')
      const elapsed = await page.evaluate(async (term) => {
        while (performance.now() - window.searchAt < 7500) {
          await new Promise(requestAnimationFrame)
          const cards = document.querySelectorAll('a.filmCard')
          if (
            cards.length === 1 &&
            cards[0].innerText.includes(term) &&
            cards[0].getBoundingClientRect().width > 0
          )
            return Math.round(performance.now() - window.searchAt)
        }
        throw Error(
          'missing search result ' +
            term +
            ' ' +
            location.search +
            ' ' +
            document.body.innerText.slice(0, 350),
        )
      }, term)
      list.push(elapsed)
      await page.goBack()
      await page.locator('a.filmCard').nth(1).waitFor()
    }
  }
}
async function run(long) {
  const proc = spawn(
    existsSync('../.venv/Scripts/python.exe')
      ? '../.venv/Scripts/python.exe'
      : 'python',
    ['-X', 'utf8', '../scripts/benchmark_frontend.py'],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  )
  const finished = once(proc, 'exit')
  const io = createInterface({ input: proc.stdout })[Symbol.asyncIterator]()
  const next = async () => {
    const { value, done } = await io.next()
    if (done) throw Error('合成服务意外退出')
    return JSON.parse(value)
  }
  try {
    for (const stage of ['cold', 'retained']) {
      assert.equal((await next()).ready, stage)
      const p = await edge.newPage({ viewport: report.viewport })
      if (process.argv.includes('--light'))
        await p.addInitScript(() =>
          localStorage.setItem('velvet.platform.material', 'light'),
        )
      if (process.argv.includes('--profile'))
        await p.addInitScript(() => {
          window.slow = []
          new PerformanceObserver((list) => {
            for (const task of list.getEntries())
              window.slow.push([
                'main',
                Math.round(task.startTime),
                Math.round(task.duration),
              ])
          }).observe({ type: 'longtask' })
          for (const [target, keys] of [
            [HTMLCanvasElement.prototype, ['getContext', 'toDataURL']],
            [
              WebGL2RenderingContext.prototype,
              [
                'getProgramParameter',
                'getShaderParameter',
                'compileShader',
                'linkProgram',
                'getUniformLocation',
                'getExtension',
                'drawArrays',
                'getParameter',
                'readPixels',
              ],
            ],
          ]) {
            for (const key of keys) {
              const fn = target[key]
              target[key] = function (...args) {
                const now = performance.now()
                const out = fn.apply(this, args)
                const d = performance.now() - now
                if (d > 15)
                  window.slow.push([key, Math.round(now), Math.round(d)])
                return out
              }
            }
          }
        })
      const stages = []
      p.on('response', async (r) => {
        if (r.url().endsWith('/query-progress'))
          try {
            stages.push(await r.json())
          } catch {}
      })
      try {
        proc.stdin.write('start\n')
        const { origin, startup } = await next()
        const metrics = await first(p, origin)
        if (process.argv.includes('--profile'))
          console.log('slow', await p.evaluate(() => window.slow))
        await p.waitForFunction(
          () => !document.querySelector('[data-preparing-glass]'),
        )
        if (!process.argv.includes('--light'))
          await p.locator('.track canvas').waitFor({ state: 'attached' })
        metrics.settledMaterial = await p
          .locator('.shell')
          .getAttribute('data-material')
        metrics.enhancedAt = await p.evaluate(() =>
          Math.round(performance.now()),
        )
        if (!report.renderer)
          report.renderer = await p.evaluate(() => {
            const gl = new OffscreenCanvas(1, 1).getContext('webgl2')
            const debug = gl?.getExtension('WEBGL_debug_renderer_info')
            return debug
              ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
              : 'unavailable'
          })
        const extra = await (await p.request.get(origin + '/metrics')).json()
        const sample = {
          stage,
          startup,
          stages,
          ...metrics,
          ...extra,
          total: Math.round(startup + metrics.card),
        }
        report.samples.push(sample)
        console.log(sample)
        if (stage === 'retained') {
          sample.warm = (await first(p, origin)).card
          if (!process.argv.includes('--light'))
            await p.locator('.track canvas').waitFor({ state: 'attached' })
          if (long)
            await interactions(p, process.argv.includes('--smoke') ? 2 : 20)
        }
        await save()
      } finally {
        await p.close()
      }
      proc.stdin.write('done\n')
    }
  } finally {
    proc.stdin.end()
    const [code] = await finished
    assert.equal(code, 0)
  }
}
try {
  const smoke = process.argv.includes('--smoke')
  for (let i = smoke ? 1 : 3; i > 0; i--) await run(i === 1)
  const pct = (a, p) =>
    a.slice().sort((x, y) => x - y)[Math.ceil(a.length * p) - 1]
  const summary = report.summary
  for (const stage of ['cold', 'retained']) {
    const samples = report.samples.filter((s) => s.stage === stage)
    summary[stage] = {
      median: pct(
        samples.map((s) => s.total),
        0.5,
      ),
      slowest: Math.max(...samples.map((s) => s.total)),
      cardMedian: pct(
        samples.map((s) => s.card),
        0.5,
      ),
    }
    if (stage === 'retained')
      summary.warmMedian = pct(
        samples.map((s) => s.warm),
        0.5,
      )
  }
  summary.progressMax = Math.max(
    ...report.samples
      .filter((s) => s.card >= 1000)
      .map((s) => s.actualStage ?? Infinity),
    0,
  )
  summary.detailP95 = pct(
    report.details.map((s) => s.ms),
    0.95,
  )
  summary.repeatP95 = pct(
    report.repeat.map((s) => s.ms),
    0.95,
  )
  summary.feedbackP95 = pct(
    report.details.map((s) => s.feedback),
    0.95,
  )
  summary.pageP95 = pct(report.pages, 0.95)
  summary.filterP95 = pct(report.filters, 0.95)
  summary.repeatFilterP95 = pct(report.repeatFilters, 0.95)
  console.log(summary)
  await save()
} finally {
  await edge.close()
}
