import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'

export const routeCases = [
  'library',
  'library?mode=favorite',
  'library?mode=unwatched',
  'library?source=pending',
  'library?quality=incomplete',
  'library?mode=recent',
  'actors',
  ...['studio', 'tags', 'series', 'director', 'user_tags', 'technical'].map(
    (k) => 'categories?kind=' + k,
  ),
  'discovery',
  'discovery/follows',
  'film/6',
  'manage',
  ...[
    'libraries',
    'quality',
    'quality/duplicates',
    'jobs',
    'scrape',
    'scrape/sources',
    'scrape/credentials',
    'scrape/transport',
    'scrape/network',
    'storage',
    'storage/tasks',
    'archive',
    'archive/plan',
    'settings',
    'settings/access',
    'settings/backups',
    'settings/tags',
    'settings/identities',
  ].map((s) => 'manage/' + s),
]

// Visit every non-transactional entry without creating a plan or replaying a POST.
export async function testRoutes(browser, root, results) {
  const manifest = JSON.parse(await readFile('dist/manifest.json', 'utf8'))
  const cases = routeCases
  const issues = [],
    log = []
  for (const width of [320, 1280]) {
    const p = await browser.newPage({
      viewport: { width, height: width === 320 ? 844 : 800 },
      reducedMotion: 'reduce',
    })
    p.setDefaultTimeout(6000)
    p.on('pageerror', (e) => issues.push(e.message))
    const retryState = async () => {
      const { jobs, batches, total } = await (
        await p.request.get(root + '/api/amane-jobs?limit=100')
      ).json()
      return {
        jobs: jobs.map(({ id, status }) => [id, status]),
        batches,
        total,
      }
    }
    const before = await retryState()
    p.on('request', (r) => {
      if (['GET', 'HEAD'].includes(r.method())) return
      // The failed-jobs tab counts eligible retries via a read-only POST.
      if (
        r.method() === 'POST' &&
        r.url() === root + '/api/amane-retry-filter-preview' &&
        new URL(p.url()).pathname === '/app/manage/scrape' &&
        r.postData() === JSON.stringify({ reason: '', explain: true })
      )
        return
      issues.push('unexpected write ' + new URL(r.url()).pathname)
    })
    try {
      for (const path of cases) {
        await p.goto(root + '/app/' + path)
        await p.locator('main h1').first().waitFor()
        await p.evaluate(async () => {
          await document.fonts.ready
          await new Promise(requestAnimationFrame)
          await new Promise(requestAnimationFrame)
        })
        const actual = await p.evaluate(() => {
          const main = document.querySelector('main')
          return {
            name: main.querySelector('h1').textContent,
            build: document.querySelector('meta[name=velvet-build]')?.content,
            overflow: Math.max(
              main.scrollWidth - main.clientWidth,
              document.documentElement.scrollWidth - innerWidth,
            ),
            active: [...document.querySelectorAll('.dock [aria-current]')].map(
              (a) => a.getAttribute('href'),
            ),
            alerts: [...main.querySelectorAll('[role=alert]')].map(
              (a) => a.textContent,
            ),
          }
        })
        log.push({ width, path, ...actual })
        const section = path.split(/[/?]/)[0]
        const expected = [
          '/app/' +
            (['film', 'discovery'].includes(section) ? 'library' : section),
        ]
        if (
          actual.build !== manifest.id ||
          actual.name === '页面不存在' ||
          actual.overflow > 1 ||
          JSON.stringify(expected) !== JSON.stringify(actual.active) ||
          actual.alerts.length
        )
          issues.push(log.at(-1))
      }
      assert.deepEqual(
        await retryState(),
        before,
        '浏览没有提交重试或修改任务状态',
      )
    } catch (e) {
      console.log(p.url(), (await p.locator('main').innerText()).slice(0, 170))
      throw e
    } finally {
      await p.close()
      await writeFile(
        'evidence/routes.json',
        JSON.stringify({ log, issues }, null, 2),
      )
    }
  }
  assert.deepEqual(issues, [])
  results.push({
    scope:
      cases.length +
      ' 个路由与条件直达，320/1280 唯一当前项、无横向溢出、无写请求',
    result: '通过',
  })
}
