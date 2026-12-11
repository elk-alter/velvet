import assert from 'node:assert/strict'
export async function testAccess(browser, root, results) {
  const host = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  })
  const view = await browser.newPage({
    viewport: { width: 320, height: 780 },
    reducedMotion: 'reduce',
    ignoreHTTPSErrors: true,
  })
  const owner = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    ignoreHTTPSErrors: true,
    reducedMotion: 'reduce',
  })
  const errors = [],
    calls = []
  for (const p of [host, view, owner]) {
    p.setDefaultTimeout(7600)
    p.on('pageerror', (e) => errors.push(e.message))
  }
  view.on('request', (r) => {
    if (r.method() === 'POST') calls.push(new URL(r.url()).pathname)
  })
  const button = (name, p = view) =>
    p.getByRole('button', { name, exact: true }).first()
  const click = (name, p) => button(name, p).click()
  const fill = (name, text, p = host) =>
    p.getByLabel(name, { exact: true }).fill(text)
  const text = (name, p = view) => p.getByText(name).first().waitFor()
  const setup = async () =>
    (await host.request.get(root + '/api/lan/setup')).json()
  const login = async (p, user, pw) => {
    await fill('账号', user, p)
    await fill('密码', pw, p)
    await click('登录', p)
  }
  const layout = async (p) =>
    assert.ok(
      await p.evaluate(() => {
        const m = document.querySelector('main')
        return (
          m.scrollWidth <= m.clientWidth + 1 &&
          document.documentElement.scrollWidth <= innerWidth + 1
        )
      }),
    )
  try {
    await host.goto(root + '/app/manage/settings/access')
    await text('主机访问 · 未启用', host)
    const cfg = await setup()
    assert.equal(cfg.isolated, true)
    assert.equal(cfg.dependencies, true)
    await fill('管理员账号', 'test-owner')
    await fill('管理员密码', '654321')
    await host.getByLabel('启用只读分享').check()
    await fill('观看账号', 'test-guest')
    await fill('观看密码', 'viewer-test-only')
    assert.ok(await button('启用 HTTPS 访问', host).isDisabled())
    await host.locator('fieldset').last().getByRole('checkbox').nth(1).check()
    await click('启用 HTTPS 访问', host)
    await text('主机访问 · 已启用', host)
    const state = await setup()
    const url = state.address
    assert.match(url, /^https:\/\/127\.0\.0\.2:\d+$/)
    assert.equal(state.viewer_enabled, true)
    await view.goto(url)
    await text('登录片库')
    assert.equal(await view.getByRole('checkbox').isChecked(), false)
    await login(view, 'test-guest', 'incorrect')
    await text('无法登录')
    assert.equal(
      await view.getByLabel('密码', { exact: true }).inputValue(),
      '',
    )
    await view.getByRole('checkbox').check()
    await login(view, 'test-guest', 'viewer-test-only')
    await view.waitForURL(url + '/app/shared')
    await view.locator('.filmCard').first().waitFor()
    assert.equal(
      (await view.context().cookies(url)).some(
        (c) =>
          c.httpOnly && c.secure && c.expires > Date.now() / 1000 + 28 * 86400,
      ),
      true,
    )
    assert.equal(await view.getByText('管理', { exact: true }).count(), 0)
    for (const path of [
      'fixture',
      'api/settings',
      'api/diagnostics',
      'api/lan/setup',
      'api/backups',
      'api/organization/jobs',
    ]) {
      assert.equal(
        (await view.request.get(url + '/' + path)).status(),
        404,
        path,
      )
    }
    assert.equal(
      (
        await view.request.post(url + '/api/settings', {
          headers: { Origin: url },
          data: { interval: 60 },
        })
      ).status(),
      403,
    )
    await view.goto(url + '/app/manage')
    await view.waitForURL(url + '/app/shared')
    await view.locator('.filmCard').first().waitFor()
    await layout(view)
    await click('隐私')
    assert.equal(await view.locator('main .cover img').count(), 0)
    await click('退出隐私')
    await view.screenshot({ path: 'evidence/shared-320.png' })
    await view.setViewportSize({ width: 390, height: 844 })
    await fill('搜索共享片库', 'DEMO-006', view)
    await click('搜索')
    await text('1 部作品')
    await view.getByRole('link', { name: '查看作品详情 月台尽头' }).click()
    await view.getByRole('button', { name: /版本 2/ }).click()
    const selected = new URL(view.url()).searchParams.get('file')
    assert.ok(selected)
    await layout(view)
    await click('隐私')
    for (const name of ['浏览器播放', '用手机播放器打开']) {
      assert.equal(
        await view.getByRole('button', { name, exact: true }).isDisabled(),
        true,
      )
    }
    assert.equal(
      await view.getByRole('link', { name: '头显观影' }).getAttribute('href'),
      null,
    )
    await click('退出隐私')
    await click('用手机播放器打开')
    await click('生成临时播放地址')
    const link = await view
      .getByRole('link', { name: 'nPlayer' })
      .getAttribute('href')
    assert.ok(link.startsWith('nplayer-' + url + '/stream/' + selected + '.'))
    const ticket = link.slice(8)
    const stream = await view.request.get(ticket, {
      headers: { Range: 'bytes=0-9' },
    })
    assert.equal(stream.status(), 206)
    await click('关闭')
    await view.screenshot({ path: 'evidence/shared-detail-390.png' })
    await click('浏览器播放')
    await view.waitForFunction(
      () => document.querySelector('video')?.currentTime > 0,
    )
    assert.equal(
      await view.locator('video').getAttribute('src'),
      '/media/' + selected,
    )
    await click('网页小窗')
    const time = await view.locator('video').evaluate((v) => v.currentTime)
    await click('返回共享片库')
    await text('1 部作品')
    assert.equal(await view.getByLabel('搜索共享片库').inputValue(), 'DEMO-006')
    await click('清空')
    await view
      .getByRole('link', { name: /查看作品详情/ })
      .nth(1)
      .click()
    await click('还原')
    await view.waitForFunction(
      (t) => document.querySelector('video')?.currentTime > t,
      time,
    )
    assert.equal(
      await view.locator('video').getAttribute('src'),
      '/media/' + selected,
    )
    await click('关闭')
    // OpenXR may report either capability even in the same Edge profile.
    // Exercise the actual runtime before separately isolating fallback states.
    await view.getByRole('link', { name: '头显观影' }).click()
    await text(/当前浏览器没有开放沉浸播放|沉浸播放检测超时|请选择片源格式/)
    const nativeStatus = await view.locator('#status').textContent()
    assert.equal(
      await button('进入 VR').isEnabled(),
      nativeStatus.includes('请选择片源格式'),
    )
    await view.addInitScript(() => {
      if (location.pathname === '/app/headset')
        Object.defineProperty(navigator, 'xr', {
          configurable: true,
          value: {
            isSessionSupported: () =>
              sessionStorage.getItem('test-xr') === 'timeout'
                ? new Promise(() => {})
                : Promise.resolve(sessionStorage.getItem('test-xr') === 'yes'),
          },
        })
    })
    for (const state of ['yes', 'timeout', 'no']) {
      await view.evaluate(
        (value) => sessionStorage.setItem('test-xr', value),
        state,
      )
      await view.reload()
      await text(
        state === 'yes'
          ? /请选择片源格式/
          : state === 'timeout'
            ? /沉浸播放检测超时/
            : /当前浏览器没有开放沉浸播放/,
      )
      assert.equal(await button('进入 VR').isEnabled(), state === 'yes')
    }
    await view.locator('#format').selectOption('13')
    assert.equal(await view.locator('#format option').count(), 7)
    await click('全屏播放')
    await view.waitForFunction(() => !!document.fullscreenElement)
    await view.evaluate(() => document.exitFullscreen())
    await view.locator('#back').click()
    await click('浏览器播放')
    await click('网页小窗')
    await click('退出登录')
    await text('登录片库')
    assert.equal(await view.locator('video').count(), 0)
    assert.equal(
      (await view.request.get(url + '/api/viewer/catalog')).status(),
      401,
    )
    assert.ok(!(await view.request.get(ticket)).ok())
    assert.ok(!calls.includes('/api/progress'))
    await owner.goto(url)
    await login(owner, 'test-owner', '654321')
    await owner.waitForURL(url + '/app/library')
    await owner.getByRole('link', { name: '管理', exact: true }).waitFor()
    assert.equal((await owner.request.get(url + '/fixture')).status(), 404)
    const session = await owner.request.get(url + '/api/lan/whoami')
    assert.equal((await session.json()).role, 'owner')
    assert.ok((await owner.request.get(url + '/api/context')).ok())
    await login(view, 'test-guest', 'viewer-test-only')
    await view.locator('.filmCard').first().click()
    await click('浏览器播放')
    await click('网页小窗')
    await click('关闭访问', host)
    await click('确认关闭访问', host)
    await text('主机访问 · 未启用', host)
    await text('主机连接已断开')
    assert.equal(await view.locator('video').count(), 0)
    assert.equal((await setup()).running, false)
    assert.deepEqual(errors, [])
    results.push({
      scope:
        '回环 HTTPS、两种角色、失败清密、登录记忆、权限拒绝、只读选版与小窗、临时串流、头显全屏回退、退出与撤销',
      result: '通过',
    })
  } catch (e) {
    for (const p of [host, view, owner])
      console.log(
        new URL(p.url()).pathname,
        (await p.locator('body').innerText()).slice(0, 290),
      )
    console.log(errors)
    throw e
  } finally {
    await Promise.all([view.close(), host.close(), owner.close()])
  }
}
