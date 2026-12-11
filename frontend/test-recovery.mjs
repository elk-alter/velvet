import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
export async function testRecovery(browser, root, results) {
  const p = await browser.newPage({
    viewport: { width: 320, height: 720 },
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(8000)
  const get = async (u) =>
    (await p.request.get(root + '/api/organization/' + u)).json()
  const click = (name) => p.getByRole('button', { name, exact: true }).click()
  const agree = () => p.getByRole('checkbox', { name: '已核对' }).check()
  const text = (s) => p.getByText(s).first().waitFor()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  try {
    const list = async (s) => (await get('jobs?source=' + s)).items[0]
    const paused = await list('Paused'),
      fragments = await list('Fragments')
    assert.ok(paused.paused)
    const before = await get('job?id=' + paused.id)
    assert.equal(before.items.length, 3)
    const files = await Promise.all(before.items.map((i) => readFile(i.source)))
    await p.goto(
      root + '/app/manage/storage/tasks?scope=recovery&source=Paused',
    )
    await text('已暂停')
    await p.getByRole('link', { name: '查看任务' }).click()
    const first = p
      .locator('article')
      .filter({ hasText: 'CHECK-101.mp4' })
      .first()
    const open = () =>
      first.getByRole('button', { name: '核对跳过范围' }).click()
    await open()
    await text('1 个视频，1 个附件')
    assert.ok(
      await p.getByRole('button', { name: '跳过这组 2 项' }).isDisabled(),
    )
    await click('返回任务')
    assert.equal((await get('job?id=' + paused.id)).progress.skipped, 0)
    await open()
    await agree()
    await p.screenshot({ path: 'evidence/storage-skip-320.png' })
    await click('跳过这组 2 项')
    await text('已跳过 2 项')
    await click('继续执行')
    await p.getByRole('heading', { name: '已取消', level: 2 }).waitFor()
    const after = await get('job?id=' + paused.id)
    assert.equal(after.progress.skipped, 2)
    assert.equal(after.progress.processed, 1)
    for (const [n, i] of before.items.entries()) {
      assert.deepEqual(await readFile(i.source), files[n])
      if (i.source.endsWith('CHECK-102.mp4'))
        assert.deepEqual(await readFile(i.destination), files[n])
      else await assert.rejects(access(i.destination))
    }
    const fragment = (await get('job?id=' + fragments.id)).items[0],
      temp = fragment.step.details.temporary
    const original = await readFile(fragment.source)
    await access(temp)
    await p.goto(root + '/app/manage/jobs/' + fragments.id)
    await click('检查复制暂存')
    await text('已确认归属 1 项')
    await agree()
    await click('清理 1 个暂存文件')
    await text('已清理 1 个暂存文件')
    await assert.rejects(access(temp))
    assert.deepEqual(await readFile(fragment.source), original)
    await click('继续执行')
    await p.getByRole('heading', { name: '已完成', level: 2 }).waitFor()
    assert.deepEqual(await readFile(fragment.destination), original)
    const moved = await list('Relocated')
    await p.goto(root + '/app/manage/jobs/' + moved.id)
    await click('重连任务位置')
    await p.getByLabel(/Reconnected/).check()
    await click('核对位置变化')
    await agree()
    await click('确认重连任务')
    await text('任务位置已核对')
    await click('继续执行')
    await p.getByRole('heading', { name: '已完成', level: 2 }).waitFor()
    const relocated = (await get('job?id=' + moved.id)).items[0]
    assert.deepEqual(
      await readFile(relocated.destination),
      await readFile(relocated.source.replace('Relocated', 'Reconnected')),
    )
    assert.deepEqual(errors, [])
    results.push({
      scope:
        '暂停任务、取消跳过、按组跳过视频及字幕、续跑剩余文件、清理已核对暂存并从原件恢复复制、目录重命名后重连并续跑',
      result: '通过',
    })
  } catch (e) {
    console.log((await p.locator('body').innerText()).slice(-700), errors)
    throw e
  } finally {
    await p.close()
  }
}
