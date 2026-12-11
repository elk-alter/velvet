import assert from 'node:assert/strict'
export async function testSettings(browser, root, results) {
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    colorScheme: 'light',
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(6000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const get = async (url) => (await p.request.get(root + '/api/' + url)).json()
  const button = (name, scope = p) =>
    scope.getByRole('button', { name, exact: true }).first()
  const click = (name, scope) => button(name, scope).click()
  const text = (t) => p.getByText(t).first().waitFor()
  const dialog = p.getByRole('dialog')
  const interval = async (n, save) => {
    await click('修改扫描间隔')
    await p.getByLabel('扫描间隔（秒）').fill(String(n))
    if (save) await click('保存扫描间隔')
    else {
      await click('关闭', dialog)
      await click('放弃修改')
    }
    await dialog.waitFor({ state: 'hidden' })
  }
  const maintenance = process.argv.includes('--maintenance')
  try {
    await p.goto(root + '/app/manage/settings')
    const before = await get('settings')
    assert.deepEqual(Object.keys(before), ['interval'])
    await click('打开外观')
    await p.getByLabel('明暗模式').selectOption('system')
    await click('完成', dialog)
    await text('跟随系统 · 浅色')
    await p.emulateMedia({ colorScheme: 'dark' })
    await text('跟随系统 · 深色')
    await interval(65, false)
    assert.deepEqual(await get('settings'), before)
    await interval(65, true)
    await text('每 65 秒')
    await p.reload()
    await text('每 65 秒')
    const [file] = await Promise.all([
      p.waitForEvent('download'),
      click('导出诊断'),
    ])
    assert.equal(file.suggestedFilename(), 'velvet-diagnostics.json')
    const backups = async () =>
      p.getByRole('link', { name: '备份与恢复' }).click()
    await backups()
    await click('创建在线备份')
    await text('已创建')
    const name = (await get('backups')).backups[0].name
    await click('校验')
    await text('备份校验通过')
    await click('预览清理范围')
    await text('没有符合条件的文件')
    await p.screenshot({ path: 'evidence/backup-390.png' })
    if (maintenance) {
      await click('返回常规设置')
      await interval(71, true)
      await text('每 71 秒')
      await backups()
    }
    await click('检查恢复范围')
    await click('执行预检')
    if (!maintenance) {
      await text('仍有刮削任务')
      assert.equal(await button('确认覆盖应用数据').count(), 0)
      await click('取消')
    } else {
      await text('输入完整备份名确认')
      assert.ok(await button('确认覆盖应用数据').isDisabled())
      await click('取消')
      assert.equal((await get('settings')).interval, 71)
      assert.equal((await get('backups')).backups.length, 1)
      await click('检查恢复范围')
      await click('执行预检')
      await p.getByLabel('输入完整备份名确认').fill(name)
      await click('确认覆盖应用数据')
      await text('应用数据已恢复')
      assert.equal((await get('settings')).interval, 65)
      assert.ok(
        (await get('backups')).backups.some((b) =>
          b.name.includes('before-restore'),
        ),
      )
    }
    assert.deepEqual(errors, [])
    results.push({
      scope:
        '设置保存与取消、系统明暗、诊断导出、在线备份及校验、清理预览、' +
        (maintenance ? '恢复预检取消与回退备份' : '活动任务拦截恢复'),
      result: '通过',
    })
  } catch (e) {
    console.log(errors, (await p.locator('body').innerText()).slice(-500))
    throw e
  } finally {
    await p.close()
  }
}
