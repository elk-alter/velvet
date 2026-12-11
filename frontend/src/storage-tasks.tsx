import { ReconnectTask } from './recovery'
import { useState, useEffect } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Button } from './ui'
import { post, useResource } from './api'
import { shortPath } from './directory'
import { base, bytes, org, StorageTitle } from './storage'
import {
  PageTitle,
  Pager,
  ReturnLink,
  Sheet,
  useCriteria,
  useTask,
} from './workflow'
import { states, when } from './manage'
import {
  Approval,
  Consent,
  Transfer,
  operations,
  taskPath,
  type Entry,
} from './plan-review'

type Row = {
  id: string
  state: string
  paused: boolean
  operation: string
  source_root?: string
  source_count: number
  target_root?: string
  updated: number
  processed: number
  total: number
  skipped: number
}
const name = (j: Row) =>
  j.paused && j.state === 'waiting' ? '已暂停' : states[j.state] || j.state
const phases: Record<string, string> = {
  ...states,
  copying: '复制中',
  verified: '已核验',
  committed: '已写入',
  committing: '正在写入',
  binding: '正在关联',
  needs_binding: '等待关联',
  staged: '已暂存',
}
export function StorageTasks() {
  const { params, change } = useCriteria(),
    [source, set] = useState(params.get('source') || '')
  const list = useResource<{
      items: Row[]
      total: number
      offset: number
      limit: number
    }>(org + 'jobs?' + params),
    d = list.data
  return (
    <section className="sheet workPage">
      <StorageTitle title="整理任务" />
      <form
        className="toolLine"
        onSubmit={(e) => {
          e.preventDefault()
          change({ source: source.trim() })
        }}
      >
        <select
          aria-label="任务范围"
          value={params.get('scope') || 'all'}
          onChange={(e) => change({ scope: e.target.value })}
        >
          <option value="all">全部状态</option>
          <option value="active">进行中</option>
          <option value="recovery">待恢复</option>
          <option value="history">历史记录</option>
        </select>
        <select
          aria-label="任务类型"
          value={params.get('operation') || ''}
          onChange={(e) => change({ operation: e.target.value })}
        >
          <option value="">全部操作</option>
          {Object.entries(operations).map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
        <input
          placeholder="来源路径"
          value={source}
          aria-label="来源路径"
          onChange={(e) => set(e.target.value)}
        />
        <Button type="submit">查询任务</Button>
        <Button onPress={list.refresh}>刷新</Button>
      </form>
      {!d ? (
        list.status
      ) : (
        <>
          {!d.total && <p>暂无符合条件的整理任务。</p>}
          {d.items.map((j) => (
            <article key={j.id} className="record">
              <h3>
                {name(j)} · {operations[j.operation] || j.operation}
              </h3>
              <p>
                {shortPath(j.source_root || '来源')}
                {j.source_count > 1 && ' 等 ' + j.source_count + ' 处'} →{' '}
                {shortPath(j.target_root || '目标')}
              </p>
              <p className="hint">
                完成 {j.processed} / {j.total} · 跳过 {j.skipped} ·{' '}
                {when(j.updated)}
              </p>
              <Link
                id={'job-' + j.id}
                className="textLink"
                to={taskPath + j.id}
                state={{ from: base + '/tasks' }}
              >
                查看任务
              </Link>
            </article>
          ))}
          <Pager {...d} onChange={(n) => change({ offset: String(n) })} />
        </>
      )}
    </section>
  )
}
type Step = Entry & {
  bound_video_id?: number
  step: {
    ordinal: number
    state: string
    details: { skip?: unknown; preflight_messages: string[] }
  }
}
type Job = Row & {
  items: Step[]
  offset: number
  limit: number
  progress: {
    processed: number
    skipped: number
    bytes_total: number
    bytes_verified: number
  }
  source_outcomes: {
    root: string
    done: number
    skipped: number
    remaining: number
  }[]
  approval?: { draft_id: string }
  inverse_of?: string
  inverse?: { inverse_job_id?: string }
  archive_of?: string
  archive_migration?: { state: string }
  archive_capability?: { supported: boolean; reason?: string }
  source_archives: { id: string; state: string }[]
}
type Cleanup = {
  kind: 'cleanup'
  digest: string
  bytes: number
  entries: {
    status: string
    ordinal: number
    record: { path: string; bytes: number }
  }[]
}
type Skip = {
  kind: 'skip'
  digest: string
  ordinal: number
  bytes: number
  items: Entry[]
}
type Action = Cleanup | Skip | { kind: 'cancel' }
function Maintenance({
  action,
  id,
  close,
  done,
}: {
  action: Action
  id: string
  close: () => void
  done: (s: string) => void
}) {
  const task = useTask(),
    n =
      action.kind === 'cleanup'
        ? action.entries.filter((e) => e.status === 'ready').length
        : action.kind === 'skip'
          ? action.items.length
          : 1
  const title =
    action.kind === 'skip'
      ? '跳过文件组'
      : action.kind === 'cleanup'
        ? '复制暂存清理'
        : '取消整理任务'
  async function apply() {
    if (action.kind === 'cancel') {
      await post(org + 'control', { id, action: 'cancel' })
      done('已请求取消，已完成项目不会自动撤销。')
    } else if (action.kind === 'skip') {
      const result = await post<{ skipped: number }>(org + 'skip', {
        id,
        ordinal: action.ordinal,
        digest: action.digest,
        confirmed: true,
      })
      done('已跳过 ' + result.skipped + ' 项，不计为完成。')
    } else {
      const result = await post<{ removed: number; review: number }>(
        org + 'cleanup',
        { id, digest: action.digest, confirmed: true },
      )
      done(
        '已清理 ' +
          result.removed +
          ' 个暂存文件，保留 ' +
          result.review +
          ' 个待复核项目。',
      )
    }
  }
  return (
    <Sheet
      title={title}
      busy={task.busy}
      close={close}
      footer={
        n ? (
          <Consent
            busy={task.busy}
            back={close}
            backLabel="返回任务"
            label={
              action.kind === 'skip'
                ? '跳过这组 ' + n + ' 项'
                : action.kind === 'cleanup'
                  ? '清理 ' + n + ' 个暂存文件'
                  : '确认取消任务'
            }
            submit={() => task.run(apply)}
          />
        ) : (
          <Button onPress={close}>返回任务</Button>
        )
      }
    >
      {task.error}
      {action.kind === 'cancel' ? (
        <p>停止后续处理，已经完成的文件会保留。需要恢复时请单独预览撤销。</p>
      ) : action.kind === 'skip' ? (
        <>
          <p>
            仅跳过本文件组，原始内容不变。共{' '}
            {action.items.filter((i) => i.role === 'media').length} 个视频，
            {action.items.filter((i) => i.role === 'companion').length} 个附件，
            {bytes(action.bytes)}。
          </p>
          {action.items.map((i) => (
            <Transfer key={i.source} item={i} />
          ))}
        </>
      ) : (
        <>
          <p>
            {n
              ? '已确认归属 ' + n + ' 项 · ' + bytes(action.bytes)
              : '没有可安全清理的暂存文件。'}
            完整副本及归属未确认的文件都会保留。
          </p>
          <p className="hint">任务 {id}</p>
          {action.entries.map((e, i) => (
            <article className="record" key={i}>
              <p>
                {e.status === 'ready'
                  ? '已核对归属'
                  : e.status === 'absent'
                    ? '已不存在'
                    : '待复核'}{' '}
                · {bytes(e.record.bytes)}
              </p>
              {e.record.path}
            </article>
          ))}
        </>
      )}
    </Sheet>
  )
}
export function Task() {
  const { id } = useParams()
  return <TaskDetail key={id} id={id!} />
}
function TaskDetail({ id }: { id: string }) {
  const { params, change } = useCriteria(),
    task = useTask(),
    resource = useResource<Job>(
      org +
        'job?id=' +
        encodeURIComponent(id) +
        '&offset=' +
        (Number(params.get('offset')) || 0) +
        '&limit=15',
    ),
    j = resource.data
  const [reconnecting, reconnect] = useState(false)
  const [draft, set] = useState<{ id: string; readonly?: boolean }>(),
    [action, review] = useState<Action>(),
    [note, tell] = useState('')
  const active = j && ['queued', 'running'].includes(j.state),
    interrupted =
      j &&
      !j.inverse?.inverse_job_id &&
      (['partial', 'interrupted', 'failed', 'waiting'].includes(j.state) ||
        (j.state === 'cancelled' &&
          j.progress.processed + j.progress.skipped < j.total))
  useEffect(() => {
    if (!active) return
    const t = setTimeout(resource.refresh, 550)
    return () => clearTimeout(t)
  }, [j])
  function control(action: string) {
    task.run(async () => {
      await post(org + 'control', { id, action })
      resource.refresh()
    })
  }
  function preview(kind: 'archive' | 'undo') {
    task.run(async () =>
      set(await post<{ id: string }>(org + kind + '-preview', { id })),
    )
  }
  return (
    <section className="sheet workPage">
      <PageTitle context="硬盘与归档" title="任务详情">
        <ReturnLink fallback={base + '/tasks'}>返回整理任务</ReturnLink>
      </PageTitle>
      {!j ? (
        resource.status
      ) : (
        <>
          <article className="record">
            <h2>{name(j)}</h2>
            <h3>
              {operations[j.operation] || j.operation} · 完成{' '}
              {j.progress.processed} / {j.total} · 已跳过 {j.progress.skipped}
            </h3>
            <p className="hint">
              核验 {bytes(j.progress.bytes_verified)} /{' '}
              {bytes(j.progress.bytes_total)} · {when(j.updated)}
            </p>
            {j.source_outcomes.map((s) => (
              <p key={s.root}>
                {shortPath(s.root)} · {s.done} 项
                {j.operation === 'move' ? '已移出' : '已完成'} · 剩余{' '}
                {s.remaining} · 跳过 {s.skipped}
              </p>
            ))}
            {j.archive_migration && (
              <p>
                迁移 ·{' '}
                {states[j.archive_migration.state] ||
                  (
                    {
                      processing: '文件处理中',
                      restored: '已恢复',
                      review: '待复核',
                      prepared: '待执行',
                      approved: '已批准',
                    } as Record<string, string>
                  )[j.archive_migration.state] ||
                  j.archive_migration.state}
              </p>
            )}
            {task.error}
            {note && <p role="status">{note}</p>}
            <div className="toolLine">
              {active && !j.paused && (
                <Button isDisabled={task.busy} onPress={() => control('pause')}>
                  暂停任务
                </Button>
              )}
              {interrupted && (
                <Button
                  className="apply"
                  isDisabled={task.busy}
                  onPress={() => control('resume')}
                >
                  {j.state === 'failed' ? '重试失败项' : '继续执行'}
                </Button>
              )}
              {(interrupted || active) && j.state !== 'cancelled' && (
                <Button
                  isDisabled={task.busy}
                  onPress={() => review({ kind: 'cancel' })}
                >
                  取消任务
                </Button>
              )}
              {j.inverse?.inverse_job_id ? (
                <Link
                  to={taskPath + j.inverse.inverse_job_id}
                  className="textLink"
                >
                  查看恢复任务
                </Link>
              ) : j.inverse_of ? (
                <Link to={taskPath + j.inverse_of} className="textLink">
                  查看原任务
                </Link>
              ) : (
                !active &&
                j.operation !== 'keep' &&
                j.progress.processed > 0 && (
                  <Button
                    isDisabled={task.busy}
                    onPress={() => preview('undo')}
                  >
                    预览撤销
                  </Button>
                )
              )}
              {!active && (
                <Button isDisabled={task.busy} onPress={() => reconnect(true)}>
                  重连任务位置
                </Button>
              )}
              {j.approval && (
                <Button
                  onPress={() =>
                    set({ id: j.approval!.draft_id, readonly: true })
                  }
                >
                  已批准清单
                </Button>
              )}
              {j.operation === 'copy' && !active && (
                <Button
                  isDisabled={task.busy}
                  onPress={() =>
                    task.run(async () =>
                      review({
                        ...(await post<Cleanup>(org + 'cleanup-preview', {
                          id,
                        })),
                        kind: 'cleanup',
                      }),
                    )
                  }
                >
                  检查复制暂存
                </Button>
              )}
              {!j.archive_migration &&
                j.archive_capability?.supported &&
                !j.inverse?.inverse_job_id &&
                !j.source_archives.length && (
                  <Button
                    isDisabled={task.busy}
                    onPress={() => preview('archive')}
                  >
                    预览原件归档
                  </Button>
                )}
              {j.source_archives.map((a) => (
                <Link key={a.id} className="textLink" to={taskPath + a.id}>
                  原件归档 · {states[a.state]}
                </Link>
              ))}
            </div>
            {j.archive_capability?.reason && (
              <p className="hint">{j.archive_capability.reason}</p>
            )}
            <details>
              <summary>任务标识和位置</summary>
              <p>{j.id}</p>
              {j.source_outcomes.map((s) => (
                <p key={s.root}>{s.root}</p>
              ))}
            </details>
          </article>
          {j.items.map((i) => (
            <article key={i.step.ordinal} className="record">
              <h3>
                {i.step.details.skip
                  ? '已跳过'
                  : phases[i.step.state] || i.step.state}
              </h3>
              <Transfer item={i} />
              {i.step.details.preflight_messages?.map((m) => (
                <p className="feedback" key={m}>
                  {m}
                </p>
              ))}
              {i.bound_video_id && (
                <Link
                  className="textLink"
                  state={{ from: taskPath + id }}
                  to={base + '/video?id=' + i.bound_video_id}
                >
                  查看物理位置
                </Link>
              )}
              {interrupted &&
                (j.state !== 'waiting' || j.paused) &&
                !j.inverse &&
                !j.inverse_of &&
                !j.archive_of &&
                !i.step.details.skip &&
                i.role !== 'companion' &&
                ['pending', 'copying', 'verified'].includes(i.step.state) && (
                  <Button
                    isDisabled={task.busy}
                    onPress={() =>
                      task.run(async () =>
                        review({
                          ...(await post<Skip>(org + 'skip-preview', {
                            id,
                            ordinal: i.step.ordinal,
                          })),
                          kind: 'skip',
                        }),
                      )
                    }
                  >
                    核对跳过范围
                  </Button>
                )}
            </article>
          ))}
          <Pager {...j} onChange={(n) => change({ offset: String(n) })} />
        </>
      )}
      {reconnecting && (
        <ReconnectTask
          id={id}
          close={() => reconnect(false)}
          done={() => {
            reconnect(false)
            tell('任务位置已核对')
            resource.refresh()
          }}
        />
      )}
      {draft && <Approval {...draft} close={() => set(undefined)} />}
      {action && (
        <Maintenance
          id={id}
          action={action}
          close={() => review(undefined)}
          done={(s) => {
            review(undefined)
            tell(s)
            resource.refresh()
          }}
        />
      )}
    </section>
  )
}
