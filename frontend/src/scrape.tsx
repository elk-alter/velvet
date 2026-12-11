import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Button } from './ui'
import { post, useResource } from './api'
import {
  PageTitle,
  Pager,
  Sheet,
  useTask,
  useCriteria,
  ReturnLink,
} from './workflow'
import { states, when } from './manage'

export const scrape = '/app/manage/scrape'
const labels: Record<string, string> = {
  all: '全部',
  failed: '失败',
  queued: '排队中',
  running: '执行中',
  done: '已完成',
  images: '图片待补',
}
const reasons: Record<string, string> = {
  retryable: '网络故障',
  restricted: '来源受限',
  not_found: '没有匹配',
  identity_mismatch: '编号不符',
  needs_review: '待核对',
  not_submitted: '未送达',
  rate_limited: '来源限流',
}
type Job = {
  id: number
  code: string
  status: string
  updated: number
  error: string
  can_retry: boolean
  failure?: { kind: string; action: string; sites?: string[] }
  artwork_status: string
  artwork_failures?: { id: number; count: number }[]
  completeness: string
}
type Retry = {
  ready: number[]
  manual: number
  active: number
  reasons?: Record<string, number[]>
}
type Batch = {
  id: string
  state: string
  submitted: number
  skipped: number
  uncertain: number
  inflight: number
  total: number
  created: number
  stop: number
}
type Queue = {
  jobs: Job[]
  offset: number
  total: number
  limit: number
  batches: Batch[]
}
type Plan = { scope: string; result: Retry }
const progress: Record<string, string> = {
  ...states,
  submitting: '提交中',
  cancelling: '正在取消',
  sending: '正在提交',
  review: '有任务需人工核对',
  stopped: '已停止',
}
export function ScrapeLinks() {
  const loc = useLocation()
  return (
    <nav className="choices diskNav" aria-label="刮削中心">
      {[
        ['', '刮削任务'],
        ['/repair', '按筛选修复资料'],
        ['/sources', '来源管理'],
        ['/network', '网络检测'],
      ].map(([path, label]) => (
        <Link
          to={scrape + path}
          state={{ from: loc.pathname + loc.search }}
          aria-current={loc.pathname === scrape + path ? 'page' : undefined}
          key={path}
        >
          {label}
        </Link>
      ))}
    </nav>
  )
}
function RetryReview({
  plan,
  close,
  queued,
}: {
  plan: Plan
  close: () => void
  queued: (id: string) => void
}) {
  const task = useTask(),
    r = plan.result,
    n = r.ready.length
  return (
    <Sheet
      title="批量重试预览"
      busy={task.busy}
      close={close}
      footer={
        <div className="choices">
          <Button isDisabled={task.busy} onPress={close}>
            取消
          </Button>
          <Button
            className="apply"
            isDisabled={!n || task.busy}
            onPress={() =>
              task.run(async () => {
                const j = await post<{ id: string }>(
                  '/api/scrape-retry-batch',
                  { job_ids: r.ready, confirmed: true },
                )
                queued(j.id)
              })
            }
          >
            确认重试 {n} 项
          </Button>
        </div>
      }
    >
      <p>{plan.scope}</p>
      <h3>
        {n} 项可重试 · {r.active} 项已在队列 · {r.manual} 项需人工处理
      </h3>
      <p className="hint">
        每批最多 50 项。首批 {Math.min(50, n)} 项，剩余 {Math.max(n - 50, 0)}{' '}
        项。后续批次自动接续，遇到未确认回执会暂停。
      </p>
      {Object.entries(r.reasons || {}).map(([name, ids]) => (
        <p key={name}>
          {name} · {ids.length} 项
        </p>
      ))}
      {!!n && (
        <details>
          <summary>查看本次任务编号</summary>
          <p>{r.ready.join('、')}</p>
        </details>
      )}
      {task.error}
    </Sheet>
  )
}
function JobCard({
  job: j,
  chosen,
  toggle,
  review,
  refresh,
}: {
  job: Job
  chosen: boolean
  toggle: () => void
  review: () => void
  refresh: () => void
}) {
  const loc = useLocation(),
    task = useTask(),
    failure = j.failure,
    back = { from: loc.pathname + loc.search }
  return (
    <article className="record">
      <div className="choices">
        {failure ? (
          <label className="checkLine">
            <input type="checkbox" checked={chosen} onChange={toggle} />
            <strong>{j.code || '编号缺失'}</strong>
          </label>
        ) : (
          <strong>{j.code}</strong>
        )}
        <span>
          {failure
            ? reasons[failure.kind] || '需核对'
            : progress[j.status] || j.status}
        </span>
      </div>
      {failure && <p>{failure.action}</p>}
      {j.artwork_status && <p>{j.artwork_status}</p>}
      {j.completeness && (
        <p>{j.completeness === 'partial' ? '资料有缺项' : '等待同步资料'}</p>
      )}
      <p className="hint">
        任务 {j.id} · {when(j.updated)}
      </p>
      <div className="choices">
        {j.can_retry && <Button onPress={review}>预览重试</Button>}
        {['retryable', 'not_submitted', 'rate_limited'].includes(
          failure?.kind || '',
        ) && (
          <Link
            id={'network-' + j.id}
            className="textLink"
            state={back}
            to={scrape + '/network'}
          >
            网络检测
          </Link>
        )}
        {failure?.kind === 'restricted' && (
          <Link
            className="textLink"
            state={back}
            to={
              scrape +
              '/credentials?site=' +
              encodeURIComponent(failure.sites?.[0] || '')
            }
          >
            站点凭据
          </Link>
        )}
        {j.code && (
          <Link
            className="textLink"
            state={back}
            to={'/app/library?q=' + encodeURIComponent(j.code)}
          >
            查找影片
          </Link>
        )}
        {j.artwork_failures?.map((f) => (
          <Button
            key={f.id}
            isDisabled={task.busy}
            onPress={() =>
              task.run(async () => {
                await post('/api/artwork-retry', {
                  id: f.id,
                  failed_only: true,
                })
                refresh()
              })
            }
          >
            重试 {f.count} 张图片
          </Button>
        ))}
      </div>
      {j.error && (
        <details>
          <summary>错误详情</summary>
          <p>{j.error}</p>
        </details>
      )}
      {task.error}
    </article>
  )
}
export function ScrapeJobs() {
  const { params, change } = useCriteria(),
    status = params.get('status') || 'failed',
    reason = params.get('reason') || '',
    offset = Math.max(0, Number(params.get('offset')) || 0)
  const url =
    '/api/amane-jobs?' +
    new URLSearchParams({ status, reason, offset: String(offset), limit: '15' })
  const queue = useResource<Queue>(url),
    d = queue.data,
    task = useTask()
  const [ids, set] = useState<number[]>([]),
    [plan, open] = useState<Plan>(),
    [notice, tell] = useState(''),
    [batch, focus] = useState('')
  const [total, count] = useState<{
    key: string
    result: Retry
    error?: string
  }>()
  const key = JSON.stringify([
    status,
    reason,
    d?.total,
    d?.batches[0]?.id,
    d?.batches[0]?.state,
  ])
  const scope = total?.key === key ? total : undefined
  const active = d?.batches.some((b) => ['queued', 'sending'].includes(b.state))
  const condition =
    (labels[status] || status) + ' · ' + (reasons[reason] || '所有原因')
  useEffect(() => {
    if (!d || status !== 'failed') return
    let live = true
    post<Retry>('/api/amane-retry-filter-preview', { reason, explain: true })
      .then((r) => {
        if (live) count({ key, result: r })
      })
      .catch((e) => {
        if (live)
          count({
            key,
            error: e.message,
            result: { ready: [], active: 0, manual: 0 },
          })
      })
    return () => {
      live = false
    }
  }, [key, d])
  useEffect(() => {
    if (!active) return
    const t = setTimeout(queue.refresh, 700)
    return () => clearTimeout(t)
  }, [d, active])
  function filter(v: Record<string, string>) {
    tell(ids.length ? '筛选变化，已清空旧选择。' : '')
    set([])
    change(v)
  }
  function preview(list: number[], title: string) {
    task.run(async () => {
      const r = await post<Retry>('/api/amane-retry-preview', {
        job_ids: list,
        explain: true,
      })
      open({ result: r, scope: title + ' · ' + condition })
    })
  }
  const pageIds = d?.jobs.filter((j) => j.failure).map((j) => j.id) || []
  const current = d?.batches.find((b) => b.id === batch)
  return (
    <section className="sheet workPage">
      <PageTitle title="刮削任务" context="管理">
        <ReturnLink fallback="/app/manage">返回管理</ReturnLink>
      </PageTitle>
      <ScrapeLinks />
      <div className="toolLine">
        <select
          aria-label="任务状态"
          value={status}
          onChange={(e) => filter({ status: e.target.value, reason: '' })}
        >
          {Object.entries(labels).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        {status === 'failed' && (
          <select
            value={reason}
            aria-label="失败原因"
            onChange={(e) => filter({ reason: e.target.value })}
          >
            <option value="">全部原因</option>
            {Object.entries(reasons).map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
          </select>
        )}
        <Button onPress={queue.refresh}>刷新</Button>
      </div>
      {task.error}
      {notice && <p role="status">{notice}</p>}
      {scope?.error && <p role="alert">{scope.error}</p>}
      {!d ? (
        queue.status
      ) : (
        <>
          {status === 'failed' && (
            <div className="choices">
              <Button
                className="apply"
                isDisabled={!scope?.result.ready.length || task.busy}
                onPress={() =>
                  scope &&
                  open({
                    scope: '跨页当前筛选 · ' + condition,
                    result: scope.result,
                  })
                }
              >
                重试当前筛选内可重试项（{scope?.result.ready.length ?? '…'}）
              </Button>
              <Button
                isDisabled={task.busy || !pageIds.length}
                onPress={() =>
                  preview(pageIds, '仅本页 ' + pageIds.length + ' 项')
                }
              >
                预览本页
              </Button>
            </div>
          )}
          {!!ids.length && (
            <div className="toolLine">
              <Button
                onPress={() => preview(ids, '已选 ' + ids.length + ' 项')}
                isDisabled={task.busy}
              >
                预览已选 {ids.length} 项
              </Button>
              <Button onPress={() => set([])}>清空选择</Button>
            </div>
          )}
          <p className="hint">
            共 {d.total} 项
            {status === 'failed' &&
              ' · 勾选最多 50 项，跨页重试按当前筛选单独核对。'}
          </p>
          {current && (
            <p role="status">
              本批{progress[current.state]} · 已提交 {current.submitted} /{' '}
              {current.total} · 跳过 {current.skipped} · 未确认{' '}
              {current.uncertain}
            </p>
          )}
          {!d.jobs.length && <p>当前条件没有任务。</p>}
          {d.jobs.map((j) => (
            <JobCard
              key={j.id}
              job={j}
              chosen={ids.includes(j.id)}
              toggle={() => {
                if (ids.includes(j.id)) set(ids.filter((i) => i !== j.id))
                else if (ids.length < 50) set([...ids, j.id])
                else tell('最多勾选 50 项，请先处理已选范围。')
              }}
              review={() => preview([j.id], j.code)}
              refresh={queue.refresh}
            />
          ))}
          <Pager {...d} onChange={(n) => change({ offset: String(n) })} />
          <details>
            <summary>重试批次 · {d.batches.length}</summary>
            {d.batches.map((b) => (
              <article key={b.id} className="record">
                <strong>
                  {progress[b.state]} · {when(b.created)}
                </strong>
                <p>
                  已提交 {b.submitted} / {b.total} · 跳过 {b.skipped} · 未确认{' '}
                  {b.uncertain}
                </p>
                <small>{b.id.slice(0, 12)}</small>
                {!b.stop && ['queued', 'sending'].includes(b.state) && (
                  <Button
                    isDisabled={task.busy}
                    onPress={() =>
                      task.run(async () => {
                        await post('/api/scrape-retry-stop', { id: b.id })
                        queue.refresh()
                      })
                    }
                  >
                    停止后续批次
                  </Button>
                )}
              </article>
            ))}
          </details>
          {plan && (
            <RetryReview
              plan={plan}
              close={() => open(undefined)}
              queued={(id) => {
                focus(id)
                open(undefined)
                set([])
                tell('重试批次已登记。可在排队中查看任务。')
                queue.refresh()
              }}
            />
          )}
        </>
      )}
    </section>
  )
}
