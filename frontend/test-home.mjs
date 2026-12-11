import assert from 'node:assert/strict'

export async function testHome(browser, root, results) {
  const page = await browser.newPage({
    viewport: { width: 320, height: 844 },
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(6500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  let count = 0
  const button = (name) => page.getByRole('button', { name, exact: true })
  const saved = async () => {
    await button('更多').click()
    await page.locator('.savedFilters summary').click()
  }
  try {
    await page.addInitScript(() =>
      localStorage.setItem(
        'velvet-saved-filters',
        JSON.stringify([
          { name: '旧版收藏', view: { mode: 'favorite', page: 3 } },
        ]),
      ),
    )
    await page.route(
      '**/api/library/query?mode=recent&collections=off&limit=12',
      async (route) => {
        const items = Array.from({ length: count }, (_, i) => ({
          id: 6 + i,
          title: '待续影片' + i + '很长的标题'.repeat(7),
          position: 20,
          duration: 600,
        }))
        await route.fulfill({ json: { items } })
      },
    )
    for (count of [0, 1, 2, 8]) {
      await page.goto(root + '/app/library')
      await page.locator('.filmCard').first().waitFor()
      if (count) await page.locator('.homeHero').waitFor()
      assert.equal(await page.locator('.homeHero').count(), Number(count > 0))
      assert.equal(
        await page.locator('.alsoWatching').count(),
        Number(count > 1),
      )
      assert.equal(await page.locator('.resumeAll').count(), Number(count > 2))
      assert.ok(
        await page
          .locator('main')
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      )
      assert.ok((await page.locator('.filmCard').first().boundingBox()).y < 700)
    }
    await page.screenshot({ path: 'evidence/continue-320.png' })
    await page.route(
      '**/api/library/query?limit=24',
      async (route) => {
        const response = await route.fetch()
        const data = await response.json()
        Object.assign(data.items[0], {
          resolution_label: '1080p',
          favorite: 1,
          needs_update: 1,
          vr: true,
          domestic: true,
          amateur: true,
          censorship_label: '无码',
          duration: 9200,
          rating: 4,
          version_count: 2,
          date: '2024-10-02',
          actors: '林秋, 江宁',
          studio: '岸线影业',
        })
        await route.fulfill({ response, json: data })
      },
      { times: 1 },
    )
    await page.reload()
    const dense = page.locator('.movieGrid .filmCard').first()
    await dense.locator('.durationMark').waitFor()
    const badges = await dense.locator('.mediaMarks').boundingBox()
    const duration = await dense.locator('.durationMark').boundingBox()
    const review = await dense.locator('.reviewMark').boundingBox()
    assert.ok(badges.y + badges.height <= Math.min(duration.y, review.y))
    assert.ok(review.x + review.width <= duration.x)
    assert.ok((await dense.innerText()).includes('我的评分 4/5'))
    assert.equal(await dense.locator('.favoriteMark').count(), 1)
    await page.locator('.resumeAll').click()
    await page.locator('.resumeCard').first().waitFor()
    assert.equal(await page.locator('.homeHero').count(), 0)
    await page.goto(root + '/app/library?height=1080&offset=24')
    await saved()
    await page.getByLabel('筛选名称').fill('高清')
    await button('保存当前筛选').click()
    await button('旧版收藏').click()
    await page.waitForURL(/library\?mode=favorite$/)
    await page.reload()
    await saved()
    await button('高清').click()
    await page.waitForURL(/library\?height=1080$/)
    await saved()
    await button('移除筛选 高清').click()
    await button('确认移除').click()
    assert.equal(await button('高清').count(), 0)
    await page.keyboard.press('Escape')
    await button('筛选').click()
    const dlg = page.getByRole('dialog', { name: '筛选影片' })
    await dlg.locator('summary').click()
    await dlg.getByLabel('资料缺口').selectOption('actors')
    await dlg.getByLabel('排除标签').fill('海岸')
    await dlg.getByRole('button', { name: /应用筛选/ }).click()
    await page.getByText('排除 · 海岸 ×').click()
    await page.getByText('排除 · 海岸 ×').waitFor({ state: 'detached' })
    assert.equal(new URL(page.url()).searchParams.get('gap'), 'actors')
    assert.equal(new URL(page.url()).searchParams.has('exclude_tag'), false)
    assert.deepEqual(errors, [])
    results.push({
      width: 320,
      scope:
        '首页续看 0/1/2/8 条、长标题、保存与移除筛选、旧收藏、资料缺口与排除标签',
      result: '通过',
    })
  } finally {
    await page.close()
  }
}
