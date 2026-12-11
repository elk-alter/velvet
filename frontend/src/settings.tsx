import { access } from './access'
import { useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { post, request, useResource } from './api'
import type { Health } from './manage'
import { PageTitle, ReturnLink, Sheet, useTask } from './workflow'
import { Button } from './ui'

type ShellSettings = {
  tone: string
  effectiveTone: string
  mode: string
  forced: boolean
  openAppearance: () => void
}
const home = '/app/manage/settings'
function SettingLink({ to, children }: { to: string; children: string }) {
  return (
    <Link className="textLink" to={to} state={{ from: home }}>
      {children}
    </Link>
  )
}

export function Settings() {
  const { tone, effectiveTone, mode, forced, openAppearance } =
    useOutletContext<ShellSettings>()
  const config = useResource<{ interval: number }>('/api/settings')
  const health = useResource<Health>('/api/health')
  const [edit, setEdit] = useState(false)
  const task = useTask()
  const color = effectiveTone === 'dark' ? '深色' : '浅色'
  async function download() {
    const content = await request('/api/diagnostics')
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(content, null, 2)], {
        type: 'application/json',
      }),
    )
    const a = document.createElement('a')
    a.href = url
    a.download = 'velvet-diagnostics.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <section className="sheet workPage">
      <PageTitle title="常规设置" context="管理">
        <ReturnLink fallback="/app/manage">返回管理</ReturnLink>
      </PageTitle>
      <div className="managementGrid">
        <section className="record">
          <h3>外观</h3>
          <p>
            {tone === 'system' ? '跟随系统 · ' : ''}
            {color} ·{' '}
            {mode === 'full'
              ? '完整玻璃'
              : mode === 'solid'
                ? '减少透明效果'
                : '轻量玻璃'}
            {forced ? ' · 暗红控件' : ''}
          </p>
          <Button onPress={openAppearance}>打开外观</Button>
          <p className="hint">立即生效，仅保存在此浏览器。</p>
        </section>
        <section className="record">
          <h3>自动扫描</h3>
          {config.data ? (
            <>
              <p>每 {config.data.interval} 秒检查一次</p>
              <Button onPress={() => setEdit(true)}>修改扫描间隔</Button>
            </>
          ) : (
            config.status
          )}
          <p className="hint">隔离候选仅保存设置，不启动定时扫描。</p>
        </section>
        <section className="record">
          <h3>资料与维护</h3>
          <div className="choices">
            {!access && (
              <SettingLink to={home + '/access'}>隐私与局域网访问</SettingLink>
            )}
            <SettingLink to={home + '/backups'}>备份与恢复</SettingLink>
            <SettingLink to={home + '/tags'}>分类规则</SettingLink>
            <SettingLink to={home + '/identities'}>演员身份</SettingLink>
          </div>
        </section>
        <section className="record">
          <h3>运行状态</h3>
          {health.data ? (
            <>
              <p>
                Velvet {health.data.version} · {health.data.platform}
              </p>
              <p className="hint">
                前端构建{' '}
                {document.querySelector<HTMLMetaElement>(
                  'meta[name="velvet-build"]',
                )?.content || '开发预览'}
              </p>
              <p>
                {health.data.scan.running ? '扫描中' : '服务在线'} ·{' '}
                {health.data.ffmpeg && health.data.ffprobe
                  ? '媒体工具就绪'
                  : '请检查 FFmpeg 和 FFprobe'}
              </p>
            </>
          ) : (
            health.status
          )}
          <div className="choices">
            <SettingLink to="/app/manage/jobs">后台任务</SettingLink>
            <Button isDisabled={task.busy} onPress={() => task.run(download)}>
              导出诊断
            </Button>
          </div>
          {task.error}
        </section>
      </div>
      {edit && config.data && (
        <Interval
          current={config.data.interval}
          close={() => setEdit(false)}
          saved={config.refresh}
        />
      )}
    </section>
  )
}
function Interval({
  current,
  close,
  saved,
}: {
  current: number
  close: () => void
  saved: () => void
}) {
  const [raw, set] = useState(String(current))
  const n = Number(raw),
    dirty = n !== current,
    valid = Number.isInteger(n) && n >= 30 && n <= 86400
  const task = useTask()
  return (
    <Sheet
      title="自动扫描"
      dirty={dirty}
      busy={task.busy}
      close={close}
      footer={
        <Button
          isDisabled={!dirty || !valid || task.busy}
          onPress={() =>
            task.run(async () => {
              await post('/api/settings', { interval: n })
              saved()
              close()
            })
          }
        >
          保存扫描间隔
        </Button>
      }
    >
      <label>
        扫描间隔（秒）
        <input
          type="number"
          value={raw}
          min="30"
          max="86400"
          inputMode="numeric"
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <p role="status">
        {valid
          ? dirty
            ? '有未保存的改动'
            : '已保存'
          : '请输入 30 至 86400 之间的整数。'}
      </p>
      {task.error}
    </Sheet>
  )
}

type Snapshot = {
  backups: { name: string; size: number }[]
  latest_verification: { name: string; valid: boolean } | null
  auto_error: string
  backup_bytes: number
  cache_bytes: number
  free_bytes: number
  can_cleanup: boolean
}
type Plan = {
  count: number
  bytes: number
  digest: string
  examples: string[]
  snapshots: number
  keep: number
  limit_mb: number
}
type Audit = {
  ready: boolean
  id: string
  digest: string
  verified_count: number
  problem_count: number
  retained_count: number
  retained_files: { path: string }[]
  problems: unknown[]
}
function size(n: number) {
  return n < 1048576
    ? Math.ceil(n / 1024) + ' KiB'
    : (n / 1048576).toFixed(1) + ' MiB'
}
export function Backups() {
  const list = useResource<Snapshot>('/api/backups'),
    data = list.data
  const [notice, setNotice] = useState(''),
    [selected, select] = useState(''),
    [plan, setPlan] = useState<Plan>()
  const [keep, setKeep] = useState('7'),
    [cap, setCap] = useState('2048')
  const task = useTask()
  const valid =
    Number.isInteger(+keep) &&
    +keep >= 1 &&
    +keep <= 365 &&
    cap !== '' &&
    Number.isInteger(+cap) &&
    +cap >= 0 &&
    +cap <= 1000000
  async function create() {
    setNotice('')
    const r = await post<{ name: string }>('/api/backup', {})
    setNotice('已创建 ' + r.name)
    list.refresh()
  }
  async function preview() {
    setNotice('')
    const scope = { keep: +keep, limit_mb: +cap }
    const p = await post<Plan>('/api/backup-cleanup-preview', scope)
    if (!p.count) setNotice('没有符合条件的文件')
    else setPlan({ ...p, ...scope })
  }
  function done(text: string) {
    setNotice(text)
    list.refresh()
    setPlan(undefined)
    select('')
  }
  return (
    <section className="sheet workPage">
      <PageTitle title="备份与恢复" context="常规设置">
        <ReturnLink fallback={home}>返回常规设置</ReturnLink>
      </PageTitle>
      <p role="status" className="feedback">
        {notice}
      </p>
      {task.error}
      {!data ? (
        list.status
      ) : (
        <>
          <div className="managementGrid">
            <section className="record">
              <h3>检查与恢复应用数据</h3>
              <p>
                在线备份覆盖主片库、偏好和配置。恢复不会移动原视频。完整备份与独立刮削库请在主机离线维护。
              </p>
              <SettingLink to="/app/manage/storage/tasks">
                查找文件整理任务与撤销
              </SettingLink>
            </section>
            <section className="record">
              <h3>备份状态</h3>
              <p>
                {data.backups.length} 份在线备份 · {size(data.backup_bytes)}
              </p>
              <p className="hint">
                图片缓存 {size(data.cache_bytes)} · 可用 {size(data.free_bytes)}
              </p>
              <p>
                {data.auto_error
                  ? '上次自动备份失败，请检查主机空间'
                  : '主机自动备份周期 · 每天'}
              </p>
              <p className="hint">
                {data.latest_verification
                  ? data.latest_verification.name +
                    (data.latest_verification.valid ? ' 校验通过' : ' 校验失败')
                  : '尚无校验记录'}
              </p>
              <Button isDisabled={task.busy} onPress={() => task.run(create)}>
                创建在线备份
              </Button>
            </section>
            <section className="record">
              <h3>预览容量清理</h3>
              <p className="hint">
                仅处理旧自动备份和可重新生成的截图。保留手动备份、最近通过校验的备份、海报、剧照和视频。
              </p>
              {data.can_cleanup ? (
                <>
                  <div className="choices">
                    <label>
                      保留自动备份数
                      <input
                        type="number"
                        min={1}
                        max={365}
                        value={keep}
                        disabled={task.busy}
                        onChange={(e) => setKeep(e.target.value)}
                      />
                    </label>
                    <label>
                      截图容量上限（MiB）
                      <input
                        type="number"
                        min={0}
                        max={1000000}
                        disabled={task.busy}
                        value={cap}
                        onChange={(e) => setCap(e.target.value)}
                      />
                    </label>
                  </div>
                  <Button
                    isDisabled={task.busy || !valid}
                    onPress={() => task.run(preview)}
                  >
                    预览清理范围
                  </Button>
                </>
              ) : (
                <p>此主机不支持在线清理。</p>
              )}
            </section>
          </div>
          <h2>已有在线备份</h2>
          {!data.backups.length && <p>暂无备份，可先创建一份。</p>}
          {data.backups.map((b) => (
            <article className="record" key={b.name}>
              <strong>{b.name}</strong> · {size(b.size)}
              <div className="choices">
                <Button
                  isDisabled={task.busy}
                  onPress={() =>
                    task.run(async () => {
                      setNotice('')
                      await post('/api/backup-validate', { name: b.name })
                      done('备份校验通过')
                    })
                  }
                >
                  校验
                </Button>
                <Button
                  isDisabled={task.busy}
                  onPress={() => {
                    setNotice('')
                    select(b.name)
                  }}
                >
                  检查恢复范围
                </Button>
              </div>
            </article>
          ))}
        </>
      )}
      {selected && (
        <Restore name={selected} close={() => select('')} done={done} />
      )}
      {plan && (
        <Sheet
          title="核对清理范围"
          busy={task.busy}
          close={() => setPlan(undefined)}
          footer={
            <Button
              isDisabled={task.busy}
              onPress={() =>
                task.run(async () => {
                  const { keep, limit_mb, digest } = plan
                  const r = await post<{ removed: number; skipped: number }>(
                    '/api/backup-cleanup',
                    { keep, limit_mb, digest },
                  )
                  done(
                    '已清理 ' + r.removed + ' 项 · 跳过 ' + r.skipped + ' 项',
                  )
                })
              }
            >
              确认清理本批文件
            </Button>
          }
        >
          <p>
            {plan.snapshots} 份自动备份 · {plan.count - plan.snapshots} 张截图 ·
            可释放 {size(plan.bytes)}
          </p>
          {plan.examples.map((name) => (
            <p key={name}>{name}</p>
          ))}
          {task.error}
        </Sheet>
      )}
    </section>
  )
}
function Restore({
  name,
  close,
  done,
}: {
  name: string
  close: () => void
  done: (s: string) => void
}) {
  const [report, set] = useState<Audit>(),
    [check, confirm] = useState('')
  const task = useTask()
  async function restore() {
    if (!report?.ready || name !== check) return
    const { id, digest } = report
    const r = await post<{ rollback: string }>('/api/restore', {
      name,
      confirm: check,
      reconciliation: { id, digest },
    })
    done('应用数据已恢复 · 回退备份 ' + r.rollback)
  }
  return (
    <Sheet
      title="检查恢复范围"
      close={close}
      busy={task.busy}
      footer={
        <div className="choices">
          <Button isDisabled={task.busy} onPress={close}>
            取消
          </Button>
          {report?.ready ? (
            <Button
              isDisabled={task.busy || check !== name}
              onPress={() => task.run(restore)}
            >
              确认覆盖应用数据
            </Button>
          ) : (
            <Button
              isDisabled={task.busy}
              onPress={() =>
                task.run(async () =>
                  set(await post<Audit>('/api/restore-preview', { name })),
                )
              }
            >
              执行预检
            </Button>
          )}
        </div>
      }
    >
      <p>{name}</p>
      <p>
        将覆盖主片库、偏好和配置。保留原始媒体文件，恢复前会另建回退备份。请先等待扫描、整理与刮削任务结束。
      </p>
      {report && (
        <>
          <p>
            已核对 {report.verified_count} 个文件 · 保留 {report.retained_count}{' '}
            个文件 · {report.problem_count} 个问题
          </p>
          {report.retained_files.map((f) => (
            <p key={f.path}>{f.path}</p>
          ))}
          {report.ready ? (
            <label>
              输入完整备份名确认
              <input
                value={check}
                autoComplete="off"
                onChange={(e) => confirm(e.target.value)}
              />
            </label>
          ) : (
            <>
              <p>存在冲突，暂时不能恢复。</p>
              {report.problems.map((p, i) => (
                <p key={i}>{JSON.stringify(p)}</p>
              ))}
            </>
          )}
        </>
      )}
      {task.error}
    </Sheet>
  )
}
