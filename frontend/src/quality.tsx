import { useState, useEffect } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Button } from './ui'
import { post, useResource } from './api'
import {
  Sheet,
  Pager,
  ReturnLink,
  PageTitle,
  useTask,
  useCriteria,
} from './workflow'
import { PathInfo, bytes } from './storage'
import { states, when } from './manage'
const quality = '/app/manage/quality',
  duplicates = quality + '/duplicates',
  api = '/api/file-review/'
type FileInfo = {
  id: number
  title: string
  code: string
  path: string
  duration: number
  width: number
  height: number
  codec: string
  size: number
}
function Specs({ file: f }: { file: FileInfo }) {
  return (
    <p className="hint">
      {[
        f.code,
        f.width && f.height ? f.width + ' × ' + f.height : '画质未知',
        f.codec,
        f.duration > 0
          ? Math.floor(f.duration / 60) +
            ' 分 ' +
            Math.round(f.duration % 60) +
            ' 秒'
          : '时长未知',
        bytes(f.size),
      ]
        .filter(Boolean)
        .join(' · ')}
    </p>
  )
}
function OpenFilm({ id }: { id: number }) {
  const loc = useLocation()
  return (
    <Link
      className="textLink"
      to={'/app/film/' + id}
      state={{ from: loc.pathname + loc.search }}
    >
      打开影片
    </Link>
  )
}
type Issue = { code: string; label: string; source: string }
type Review = FileInfo & {
  missing: number
  issues: Issue[]
  status: string
  decision: string
  result: string
  note: string
  detail: string
  updated: number
  automatic_findings: (Issue & { id: string; review: string })[]
  auto_generation: string
  auto_error?: string
}
type Page = {
  items: Review[]
  total: number
  limit: number
  offset: number
  target: number
  queued: number
  running: boolean
  automatic: { available: boolean; enabled: boolean }
}
const flags: Record<string, string> = {
  watermark: '明显水印',
  damaged: '损坏',
  replace: '需要更新',
}
const issues: Record<string, string> = {
  ...flags,
  below_target: '低于目标画质',
  higher_local: '有更清晰版本',
  decode_error: '解码异常',
  suspected_watermark: '疑似水印',
  suspected_black: '疑似黑屏',
  suspected_freeze: '疑似冻结',
}
const labels: Record<string, string> = {
  ...states,
  unchecked: '尚未检查',
  stale: '文件已变化，需重新检查',
  open: '待处理',
  accepted: '已接受现状',
  ignored: '已忽略',
  confirmed: '已确认',
  dismissed: '已排除',
  pending: '待复核',
  changed: '需重新扫描',
  passed: '检查通过',
  unavailable: '暂不可用',
  decode_error: '解码异常',
  unsupported: '无法解码',
  probe_error: '探测失败',
  timeout: '检查超时',
}
const modes: Record<string, string> = {
  quick: '快速探测',
  sample: '抽样解码',
  full: '全片解码',
  auto: '画面与 OCR 识别',
}
function ReviewAction({
  items,
  available,
  close,
  done,
}: {
  items: Review[]
  available: boolean
  close: () => void
  done: (msg: string) => void
}) {
  const task = useTask(),
    [note, set] = useState(items[0].note || ''),
    [mode, choose] = useState('quick')
  const ids = items.map((i) => i.id)
  function submit(route: string, data: object, message: string) {
    task.run(async () => {
      await post(api + route, { ids, ...data })
      done(message)
    })
  }
  return (
    <Sheet
      title={'处理 ' + ids.length + ' 个文件'}
      busy={task.busy}
      close={close}
    >
      <p>仅处理下列文件。检查读取本地文件，标记不会删除原件。</p>
      {items.map((i) => (
        <p className="hint" key={i.id}>
          {i.title} · {i.height || '?'}p
        </p>
      ))}
      {task.error}
      <h3>检查方式</h3>
      <div className="toolLine">
        <select
          aria-label="检查方式"
          value={mode}
          onChange={(e) => choose(e.target.value)}
        >
          {Object.entries(modes).map(([v, t]) => (
            <option key={v} value={v} disabled={v === 'auto' && !available}>
              {t}
            </option>
          ))}
        </select>
        <Button
          className="apply"
          isDisabled={
            task.busy ||
            items.some(
              (i) => !!i.missing || ['queued', 'running'].includes(i.status),
            )
          }
          onPress={() =>
            submit(
              'check',
              { mode },
              '已提交 ' + ids.length + ' 个文件 · ' + modes[mode],
            )
          }
        >
          提交检查
        </Button>
      </div>
      {!available && (
        <p className="hint">本机缺少 OCR 组件或 FFmpeg，画面识别暂不可用。</p>
      )}
      <h3>人工标记</h3>
      <div className="choices">
        {Object.entries(flags).map(([flag, title]) => {
          const active = items.every((i) =>
            i.issues.some((v) => v.source === 'manual' && v.code === flag),
          )
          return (
            <Button
              key={flag}
              isDisabled={task.busy}
              aria-pressed={active}
              onPress={() =>
                submit(
                  'mark',
                  { flag, enabled: !active },
                  '已更新 ' + ids.length + ' 个文件的标记',
                )
              }
            >
              {active ? '移除' : '标记'}
              {title}
            </Button>
          )
        })}
      </div>
      <h3>处理状态</h3>
      <div className="choices">
        {['open', 'accepted', 'ignored'].map((decision) => (
          <Button
            key={decision}
            isDisabled={task.busy}
            onPress={() =>
              submit(
                'mark',
                { decision },
                '已更新 ' + ids.length + ' 个文件的状态',
              )
            }
          >
            {decision === 'open'
              ? '恢复待处理'
              : decision === 'ignored'
                ? '忽略问题'
                : '接受现状'}
          </Button>
        ))}
      </div>
      {items.length === 1 && (
        <>
          <label className="toolLine">
            文件备注
            <textarea
              maxLength={1000}
              value={note}
              onChange={(e) => set(e.target.value)}
            />
          </label>
          <Button
            isDisabled={task.busy}
            onPress={() => submit('mark', { note }, '备注已保存')}
          >
            保存备注
          </Button>
          {items[0].automatic_findings.map((i) => (
            <article className="record" key={i.id}>
              <h3>
                {i.label} · {labels[i.review]}
              </h3>
              <div className="choices">
                {['confirmed', 'dismissed', 'pending'].map((decision) => (
                  <Button
                    isDisabled={task.busy}
                    key={decision}
                    onPress={() =>
                      submit(
                        'automatic-mark',
                        {
                          code: i.code,
                          decision,
                          finding: i.id,
                          generation: items[0].auto_generation,
                        },
                        '已复核自动识别结果',
                      )
                    }
                  >
                    {labels[decision]}
                  </Button>
                ))}
              </div>
            </article>
          ))}
        </>
      )}
    </Sheet>
  )
}
export function Quality() {
  const { params, change } = useCriteria(),
    loc = useLocation()
  const view = params.get('view') || (params.has('id') ? 'all' : 'open'),
    q = new URLSearchParams(params)
  q.set('view', view)
  q.set('limit', '15')
  const resource = useResource<Page>('/api/file-review?' + q),
    d = resource.data,
    task = useTask()
  const [search, edit] = useState(params.get('search') || ''),
    [ids, set] = useState<number[]>([]),
    [notice, tell] = useState(''),
    [review, show] = useState<Review[]>(),
    [stop, cancel] = useState(false)
  const selected = d?.items.filter((i) => ids.includes(i.id)) || []
  function clear(message: string) {
    tell(message)
    set([])
    show(undefined)
  }
  function filter(values: Record<string, string>) {
    clear(ids.length ? '筛选或页码变化，已清空原选择。' : '')
    change(values)
  }
  function action(route: string, data: object) {
    task.run(async () => {
      await post(api + route, data)
      cancel(false)
      clear('检查设置已更新')
      resource.refresh()
    })
  }
  useEffect(() => {
    if (!d || (!d.running && !d.queued)) return
    const id = setTimeout(resource.refresh, 1500)
    return () => clearTimeout(id)
  }, [d])
  useEffect(() => {
    if (d && !d.items.length && d.offset && d.offset >= d.total)
      filter({ offset: String(Math.max(0, d.offset - d.limit)) })
  }, [d])
  return (
    <section className="sheet workPage">
      <PageTitle title="文件质量" context="管理">
        <ReturnLink fallback="/app/manage">
          {String(loc.state?.from || '').includes('/film/')
            ? '返回影片'
            : '返回管理'}
        </ReturnLink>
        <Link className="textLink" to={duplicates}>
          重复检查
        </Link>
      </PageTitle>
      <div className="toolLine">
        <select
          aria-label="审阅范围"
          value={view}
          onChange={(e) => filter({ view: e.target.value, id: '' })}
        >
          {Object.entries({
            open: '待处理',
            all: '全部文件',
            missing: '文件缺失',
            automatic: '自动发现',
            queue: '检查队列',
            accepted: '已接受',
            ignored: '已忽略',
          }).map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
        {params.has('id') && (
          <Button onPress={() => filter({ id: '', view: 'all' })}>
            取消单片限定
          </Button>
        )}
        {d && <strong>{d.total} 个文件</strong>}
      </div>
      <details>
        <summary>
          筛选（{['issue', 'search'].filter((k) => params.get(k)).length}）
        </summary>
        <form
          className="toolLine"
          onSubmit={(e) => {
            e.preventDefault()
            filter({ search: search.trim() })
          }}
        >
          <input
            value={search}
            onChange={(e) => edit(e.target.value)}
            placeholder="标题、路径或编号"
            aria-label="查找待处理文件"
          />
          <Button type="submit">查找</Button>
          <select
            aria-label="问题类型"
            value={params.get('issue') || ''}
            onChange={(e) => filter({ issue: e.target.value })}
          >
            <option value="">全部问题</option>
            {Object.entries(issues).map(([v, t]) => (
              <option value={v} key={v}>
                {t}
              </option>
            ))}
          </select>
        </form>
      </details>
      {!d ? (
        resource.status
      ) : (
        <>
          <details>
            <summary>
              检查设置 · {d.running ? '检查中' : '空闲'} · 排队 {d.queued}
            </summary>
            <div className="toolLine">
              <label>
                目标画质{' '}
                <select
                  disabled={task.busy}
                  value={d.target}
                  onChange={(e) =>
                    action('target', { height: Number(e.target.value) })
                  }
                >
                  {[0, 720, 1080, 2160].map((t) => (
                    <option key={t} value={t}>
                      {t ? t + 'p' : '不限'}
                    </option>
                  ))}
                </select>
              </label>
              <Button onPress={resource.refresh}>刷新状态</Button>
              {d.running || d.queued ? (
                <Button onPress={() => cancel(true)}>停止队列</Button>
              ) : (
                <Button
                  isDisabled={task.busy}
                  onPress={() => action('resume', {})}
                >
                  恢复中断检查
                </Button>
              )}
            </div>
            <p className="hint">
              画面识别 ·{' '}
              {d.automatic.available
                ? d.automatic.enabled
                  ? '自动运行'
                  : '可手动提交'
                : '未安装所需组件'}
              。疑似结果可逐项复核。
            </p>
          </details>
          {task.error}
          {notice && (
            <p className="hint" role="status">
              {notice}
            </p>
          )}
          {!!selected.length && (
            <div className="choices">
              <Button className="apply" onPress={() => show(selected)}>
                对 {selected.length} 项操作
              </Button>
              <Button onPress={() => set(d.items.map((i) => i.id))}>
                全选本页
              </Button>
              <Button onPress={() => set([])}>清空选择</Button>
            </div>
          )}
          {!d.items.length && <p className="hint">当前范围没有匹配文件。</p>}
          {d.items.map((i) => (
            <article className="record" key={i.id}>
              <label className="checkLine">
                <input
                  type="checkbox"
                  checked={ids.includes(i.id)}
                  onChange={(e) =>
                    set(
                      e.target.checked
                        ? [...ids, i.id]
                        : ids.filter((id) => id !== i.id),
                    )
                  }
                />
                <strong>{i.title}</strong>
              </label>
              <p>
                {i.missing ? '文件缺失 · ' : ''}
                {i.issues.map((v) => v.label).join(' · ') || '暂无已知问题'}
              </p>
              <Specs file={i} />
              {i.note && <p>{i.note}</p>}
              <p className="hint">
                {i.issues.length && i.decision !== 'open'
                  ? labels[i.decision] + ' · '
                  : ''}
                {(['running', 'queued'].includes(i.status)
                  ? labels[i.status]
                  : labels[i.result || i.status]) || i.status}
                {i.updated ? ' · ' + when(i.updated) : ''}
              </p>
              {i.detail && <p>{i.detail}</p>}
              {i.auto_error && <p>{i.auto_error}</p>}
              <PathInfo path={i.path} />
              <div className="choices">
                <Button onPress={() => show([i])}>检查与标记</Button>
                <OpenFilm id={i.id} />
              </div>
            </article>
          ))}
          <Pager {...d} onChange={(o) => filter({ offset: String(o) })} />
          {review && (
            <ReviewAction
              items={review}
              available={d.automatic.available}
              close={() => show(undefined)}
              done={(msg) => {
                clear(msg)
                resource.refresh()
              }}
            />
          )}
          {stop && (
            <Sheet
              title="停止检查队列"
              close={() => cancel(false)}
              busy={task.busy}
            >
              <p>取消所有排队检查并关闭自动识别，现有结果保留。</p>
              {task.error}
              <Button
                isDisabled={task.busy}
                onPress={() => action('cancel', {})}
              >
                确认停止队列
              </Button>
            </Sheet>
          )}
        </>
      )}
    </section>
  )
}
type Group = {
  key: string
  classification: string
  preferred_id: number | null
  videos: (FileInfo & { part_index: number; version_key: string })[]
}
type Comparison = {
  groups: Group[]
  status: {
    running: boolean
    processed: number
    total: number
    errors: number
    message: string
  }
}
export function Duplicates() {
  const { params, change } = useCriteria(),
    kind = params.get('kind') || '',
    resource = useResource<Comparison>('/api/duplicates'),
    d = resource.data,
    task = useTask()
  const [pending, set] = useState(0),
    groups = d?.groups.filter((g) => !kind || g.classification === kind) || [],
    offset = Math.max(0, Number(params.get('offset')) || 0)
  useEffect(() => {
    if (!d || (!pending && !d.status.running)) return
    const t = setTimeout(() => {
      set((n) => Math.max(0, n - 1))
      resource.refresh()
    }, 750)
    return () => clearTimeout(t)
  }, [d, pending])
  function action(route: string, data: object) {
    task.run(async () => {
      await post('/api/' + route, data)
      if (route === 'duplicates-scan') set(3)
      resource.refresh()
    })
  }
  return (
    <section className="sheet workPage">
      <PageTitle title="重复检查" context="管理">
        <ReturnLink fallback="/app/manage">返回管理</ReturnLink>
        <Link className="textLink" to={quality}>
          文件质量
        </Link>
      </PageTitle>
      <p>
        同编号仅供对比，完整指纹一致才列为内容相同。选择优先保留会更新默认版本，所有文件均保留。
      </p>
      {task.error}
      {!d ? (
        resource.status
      ) : (
        <>
          <div className="toolLine">
            <Button
              className="apply"
              isDisabled={task.busy || (!!pending && !d.status.running)}
              onPress={() =>
                d.status.running
                  ? action('task-cancel', { kind: 'duplicates' })
                  : action('duplicates-scan', {})
              }
            >
              {d.status.running ? '停止校验' : '校验相同大小文件'}
            </Button>
            <select
              value={kind}
              aria-label="重复类型"
              onChange={(e) => change({ kind: e.target.value })}
            >
              <option value="">全部分组</option>
              <option value="candidate">疑似重复</option>
              <option value="versions">多版本</option>
              <option value="exact">内容相同</option>
            </select>
          </div>
          <p className="hint" role="status">
            {d.status.message} · {d.status.processed} / {d.status.total} ·{' '}
            {d.status.errors} 个错误
          </p>
          {!groups.length && <p>暂未找到符合条件的重复组。</p>}
          {groups.slice(offset, offset + 8).map((g) => (
            <article className="record" key={g.key}>
              <h3>
                {g.classification === 'exact'
                  ? '内容相同 · SHA-256'
                  : g.classification === 'versions'
                    ? '多版本 · 需人工核对'
                    : '疑似重复 · 同编号'}{' '}
                · {g.videos.length} 个文件
              </h3>
              <div className="diskGrid">
                {g.videos.map((i) => (
                  <article className="record" key={i.id}>
                    <strong>{i.title}</strong>
                    <Specs file={i} />
                    <p>
                      第 {i.part_index || 1} 段
                      {g.preferred_id === i.id ? ' · 优先保留' : ''}
                    </p>
                    <PathInfo path={i.path} />
                    <div className="choices">
                      <Button
                        isDisabled={task.busy || d.status.running}
                        aria-pressed={i.id === g.preferred_id}
                        onPress={() =>
                          action('duplicates-choice', {
                            key: g.key,
                            preferred_id: g.preferred_id === i.id ? null : i.id,
                          })
                        }
                      >
                        {g.preferred_id === i.id
                          ? '取消保留偏好'
                          : '优先保留此份'}
                      </Button>
                      <OpenFilm id={i.id} />
                    </div>
                  </article>
                ))}
              </div>
            </article>
          ))}
          <Pager
            total={groups.length}
            offset={offset}
            limit={8}
            onChange={(o) => change({ offset: String(o) })}
          />
        </>
      )}
    </section>
  )
}
