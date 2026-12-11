import assert from 'node:assert/strict'
import { readFile, access } from 'node:fs/promises'
import path from 'node:path'
export async function testMigration(browser, root, results) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  await page.goto(root + '/app/manage')
  await page.getByRole('link', { name: /硬盘与归档/ }).click()
  page.setDefaultTimeout(8000)
  await page.getByRole('link', { name: '整理文件', exact: true }).click()
  await page.getByLabel('整理方式').selectOption('migrate')
  await page.getByLabel('来源目录').selectOption({ label: 'Incoming' })
  await page.getByRole('button', { name: '选择目标目录' }).click()
  await page
    .locator('.folderRow')
    .filter({ hasText: 'Synthetic library' })
    .click()
  await page.locator('.folderRow').filter({ hasText: 'Organized' }).click()
  await page.getByRole('button', { name: '使用此目录' }).click()
  await page.getByRole('link', { name: '高级整理计划' }).click()
  // The previous form stays mounted until the new route is ready.
  await page.getByRole('button', { name: '返回归档与整理' }).waitFor()
  assert.equal(await page.getByLabel('整理方式').inputValue(), 'move')
  await page.getByText('目标 · Organized').waitFor()
  await page.getByRole('button', { name: '返回归档与整理' }).click()
  await page.getByRole('link', { name: '高级整理计划' }).waitFor()
  assert.equal(await page.getByLabel('整理方式').inputValue(), 'migrate')
  await page.getByRole('button', { name: '预览本批' }).click()
  await page.getByRole('button', { name: '核对本批迁移清单' }).click()
  const submit = page.getByRole('button', { name: '确认迁移 1 个视频' })
  await submit.waitFor()
  assert.ok(await submit.isDisabled())
  await page.screenshot({ path: 'evidence/archive-review-390.png' })
  await page.getByRole('checkbox').check()
  const config = await (await page.request.get(root + '/fixture')).json()
  const sourceFile = path.join(config.source, 'DEMO-123.mp4')
  const targetFile = path.join(config.target, 'DEMO-123', 'DEMO-123.mp4')
  const original = await readFile(sourceFile)
  const approval = page.waitForRequest((r) =>
    r.url().endsWith('/api/organization/auto-archive/migration-approve'),
  )
  await submit.click()
  const approved = await approval
  await page.waitForURL(/manage\/jobs\//)
  await page.getByRole('heading', { name: '已完成', level: 2 }).waitFor()
  const initial = page.url()
  await assert.rejects(access(sourceFile))
  assert.deepEqual(await readFile(targetFile), original)
  const repeat = await page.request.post(
    root + '/api/organization/auto-archive/migration-approve',
    {
      headers: { Origin: root, 'X-Velvet-Token': config.token },
      data: approved.postDataJSON(),
    },
  )
  assert.equal((await repeat.json()).job, initial.split('/').pop())
  await page.getByRole('button', { name: '预览撤销' }).click()
  await page.getByRole('checkbox', { name: '已核对' }).check()
  await page.getByRole('button', { name: '确认撤销' }).click()
  await page.waitForURL(
    (u) => u.href !== initial && u.pathname.includes('/manage/jobs/'),
  )
  await page.getByRole('heading', { name: '已完成', level: 2 }).waitFor()
  assert.deepEqual(await readFile(sourceFile), original)
  await assert.rejects(access(targetFile))
  results.push({
    scope: '合成文件预览、明确确认、同盘迁移、查看任务、预览及执行撤销',
    result: '通过',
  })
  await page.close()
}
