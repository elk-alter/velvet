import assert from 'node:assert/strict'
export async function testPlayback(browser, root, results) {
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(7000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const click = (name) => p.getByRole('button', { name, exact: true }).click()
  await p.goto(root + '/app/film/6?version=36')
  await p.locator('.hero .playAction').click()
  await p.locator('video').evaluate((v) => {
    v.currentTime = 8
    v.volume = 0.33
    v.playbackRate = 1.5
  })
  await p.locator('.playerTools select').selectOption('srt')
  await p.waitForFunction(() => {
    const t = document.querySelector('video')?.textTracks[0]
    return t?.mode === 'showing' && t.cues?.length === 1
  })
  await click('网页小窗')
  await click('暂停')
  await p.waitForFunction(() => document.querySelector('video').paused)
  const time = await p.locator('video').evaluate((v) => v.currentTime)
  await click('继续')
  await click('还原')
  await p.waitForFunction((t) => {
    const v = document.querySelector('video')
    return (
      v.currentTime > t &&
      v.volume === 0.33 &&
      v.playbackRate === 1.5 &&
      v.textTracks[0].mode === 'showing'
    )
  }, time)
  await click('关闭')
  await p.locator('.hero .playAction').click()
  await p.waitForFunction(
    (t) => document.querySelector('video')?.currentTime >= t,
    time,
  )
  await click('关闭')
  await p.route('**/media/36', (r) => r.abort(), { times: 1 })
  await p.locator('.hero .playAction').click()
  await click('重试播放')
  await p.waitForFunction(() => {
    const v = document.querySelector('video')
    return v && !v.paused && v.readyState >= 2
  })
  await click('网页小窗')
  await click('隐私')
  assert.equal(await p.locator('video').count(), 0)
  assert.deepEqual(errors, [])
  await p.close()
  results.push({
    width: 390,
    scope: 'SRT 字幕、倍速、音量、小窗暂停与继续、重新打开、断源重试与隐私',
    result: '通过',
  })
}
