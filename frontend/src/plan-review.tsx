import { useState, useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Button } from './ui'
import { post, useResource } from './api'
import { shortPath } from './directory'
import { bytes, org, PathInfo } from './storage'
import { Sheet, Pager, useTask } from './workflow'
import type { Selection } from './disk-files'

export const taskPath = '/app/manage/jobs/'
export const operations: Record<string, string> = {
  copy: '复制并保留源文件',
  move: '同盘移动',
  keep: '原位保留',
  unbind_copy: '解除副本关联',
  archive: '原件归档',
  restore: '恢复原位',
}
export type Entry = {
  source: string
  destination: string
  role?: string
  source_root?: string
  target_root?: string
}
export type Space = {
  required: number
  free: number
  reserve: number
  sufficient: boolean
}
export function Capacity({ space }: { space?: Space }) {
  return space && space.required != null ? (
    <p className={space.sufficient === false ? 'feedback' : 'hint'}>
      需 {bytes(space.required)} · 可用 {bytes(space.free)} · 预留{' '}
      {bytes(space.reserve)}
      {space.sufficient === false && ' · 空间不足'}
    </p>
  ) : null
}
export function Transfer({ item }: { item: Entry }) {
  return (
    <details>
      <summary>
        {item.role === 'companion' ? '附件 · ' : ''}
        {shortPath(item.source)}
        {item.destination && item.source !== item.destination
          ? ' → ' + shortPath(item.destination)
          : ''}
      </summary>
      <p>{item.source}</p>
      {item.source !== item.destination && <p>{item.destination}</p>}
    </details>
  )
}
export function Consent({
  busy,
  back,
  submit,
  label,
  backLabel = '返回预览',
}: {
  busy: boolean
  back: () => void
  submit: () => void
  label: string
  backLabel?: string
}) {
  const [agree, set] = useState(false)
  return (
    <div className="choices">
      <Button isDisabled={busy} onPress={back}>
        {backLabel}
      </Button>
      <label className="checkLine">
        <input
          type="checkbox"
          disabled={busy}
          checked={agree}
          onChange={(e) => set(e.target.checked)}
        />
        已核对
      </label>
      <Button className="apply" isDisabled={!agree || busy} onPress={submit}>
        {label}
      </Button>
    </div>
  )
}
type Draft = {
  id: string
  digest: string
  operation: string
  media_count: number
  resource_count: number
  bytes: number
  items: Entry[]
  offset: number
  limit: number
  total: number
  retained_total: number
  retained_offset: number
  retained: Entry[]
  approved_job?: string
  inverse_of?: string
  archive_of?: string
}
export function Approval({
  id,
  close,
  readonly = false,
}: {
  id: string
  close: () => void
  readonly?: boolean
}) {
  const [offset, page] = useState(0),
    [retained, keep] = useState(0),
    draft = useResource<Draft>(
      org +
        'draft?id=' +
        id +
        '&offset=' +
        offset +
        '&retained_offset=' +
        retained +
        '&limit=15',
    ),
    d = draft.data
  const task = useTask(),
    nav = useNavigate(),
    history = !!d?.approved_job || readonly
  function submit() {
    if (!d || history) return
    task.run(async () => {
      const route = d.inverse_of
        ? 'undo-approve'
        : d.archive_of
          ? 'archive-approve'
          : 'approve'
      const j = await post<{ id: string }>(org + route, {
        id: d.inverse_of || d.archive_of || d.id,
        draft: d.id,
        digest: d.digest,
        confirmed: true,
      })
      close()
      nav(taskPath + j.id)
    })
  }
  return (
    <Sheet
      title={
        history
          ? '已批准清单（只读）'
          : d?.inverse_of
            ? '核对撤销清单'
            : '核对待执行清单'
      }
      close={() => {
        if (!task.busy) close()
      }}
      footer={
        d && !history ? (
          <Consent
            key={d.digest}
            busy={task.busy}
            back={close}
            submit={submit}
            backLabel={d.inverse_of || d.archive_of ? '返回任务' : '返回预览'}
            label={
              d.inverse_of
                ? '确认撤销'
                : d.archive_of
                  ? '确认归档原件'
                  : '确认' +
                    ({ copy: '复制', keep: '原位保留', move: '移动' }[
                      d.operation
                    ] || '执行') +
                    ' ' +
                    d.media_count +
                    ' 个视频'
            }
          />
        ) : undefined
      }
    >
      {task.error}
      {!d ? (
        draft.status
      ) : (
        <>
          {history && <Button onPress={close}>返回任务</Button>}
          <h3>
            {operations[d.operation] || d.operation} · {d.media_count} 个视频 ·{' '}
            {d.resource_count} 个附件
          </h3>
          <p>
            {d.operation === 'unbind_copy'
              ? '原件和副本都保留，只解除关联。'
              : d.archive_of
                ? '目标副本保留，原件移入归档位置。'
                : d.operation === 'move'
                  ? '移出当前目录，可在任务内预览撤销。'
                  : d.operation === 'keep'
                    ? '文件留在原位置。'
                    : '源文件留在原目录。'}
            另有 {d.retained_total} 项留原位。
          </p>
          <p className="hint">
            {bytes(d.bytes)} · 共 {d.total} 项
            {!history && ' · 提交时将再次核对文件与位置'}
          </p>
          {d.items[0]?.source_root && (
            <PathInfo
              path={d.items[0].source_root}
              label={'本页首项来源 · ' + shortPath(d.items[0].source_root)}
            />
          )}
          {d.items[0]?.target_root && (
            <PathInfo
              path={d.items[0].target_root}
              label={'目标 · ' + shortPath(d.items[0].target_root)}
            />
          )}
          {d.items.map((i) => (
            <Transfer key={i.source} item={i} />
          ))}
          <Pager {...d} onChange={page} />
          {d.retained_total > 0 && (
            <>
              <h3>保留原位</h3>
              {d.retained.map((i) => (
                <PathInfo key={i.source} path={i.source} />
              ))}
              <Pager
                total={d.retained_total}
                offset={d.retained_offset}
                limit={d.limit}
                onChange={keep}
              />
            </>
          )}
        </>
      )}
    </Sheet>
  )
}
type Proposal = Entry & {
  index: number
  size: number
  conflict_messages: string[]
  conflicts: string[]
  device_alias: string
  companions: { name: string; shared: boolean; available: boolean }[]
}
type Preview = {
  id: string
  digest: string
  operation: string
  target: string
  total: number
  matched: number
  bytes: number
  space: Space
  items: Proposal[]
  limit: number
  offset: number
}
type Review = {
  total: number
  bytes: number
  blocked: number
  space: Space
  sources: { alias: string; files: number; status: string }[]
  conflicts: { code: string; message: string; files: number }[]
}
export function PlanReview({
  plan,
  back,
  revise,
}: {
  plan: string
  back: () => void
  revise: (id: string) => void
}) {
  const [offset, page] = useState(0),
    [conflicts, filter] = useState(false),
    [exclude, set] = useState<number[]>([]),
    [draft, confirm] = useState(''),
    [edits, edit] = useState<Record<string, string>>({})
  const query = useResource<Preview>(
      org +
        'preview?id=' +
        plan +
        '&offset=' +
        offset +
        '&limit=10&status=' +
        (conflicts ? 'conflicts' : ''),
    ),
    d = query.data,
    task = useTask()
  const selected: Selection = exclude.length ? { exclude } : 'all'
  const payload = JSON.stringify({ id: plan, digest: d?.digest, selected })
  const [review, update] = useState<{
      key: string
      data?: Review
      error?: string
    }>(),
    [retry, reload] = useState(0)
  const active = review?.key === payload ? review : undefined,
    r = active?.data,
    ready = !!d && exclude.length < d.total
  useEffect(() => {
    if (!ready) return
    let live = true
    post<Review>(org + 'selection-review', JSON.parse(payload))
      .then((data) => {
        if (live) update({ key: payload, data })
      })
      .catch((e) => {
        if (live) update({ key: payload, error: e.message })
      })
    return () => {
      live = false
    }
  }, [payload, ready, retry])
  const changed = Object.keys(edits).length > 0
  function next() {
    if (!d || !r || r.blocked) return
    task.run(async () => {
      const result = await post<{ id: string }>(org + 'prepare', {
        ...JSON.parse(payload),
        operation: d.operation,
      })
      confirm(result.id)
    })
  }
  if (draft) return <Approval id={draft} close={() => confirm('')} />
  return (
    <Sheet
      title="整理预览与冲突"
      close={back}
      busy={task.busy}
      footer={
        <div className="choices">
          <Button isDisabled={task.busy} onPress={back}>
            返回规则
          </Button>
          <Button
            className="apply"
            isDisabled={
              task.busy ||
              !r ||
              !ready ||
              changed ||
              !!r.blocked ||
              r.space?.sufficient === false
            }
            onPress={next}
          >
            核对执行清单
          </Button>
        </div>
      }
    >
      {task.error}
      {!d ? (
        query.status
      ) : (
        <>
          <h3>
            {operations[d.operation]} · 全预览 {d.total} 个视频 ·{' '}
            {bytes(d.bytes)}
          </h3>
          <Capacity space={d.space} />
          {!ready ? (
            <p>请至少选择一个视频。</p>
          ) : r ? (
            <>
              <strong>
                本次已选 {r.total} 个 · {bytes(r.bytes)} · {r.blocked} 个受阻
              </strong>
              <Capacity space={r.space} />
              {r.sources.map((s, i) => (
                <p key={i}>
                  {s.alias} · {s.files} 个 ·{' '}
                  {s.status === 'online' ? '在线' : '请检查位置'}
                </p>
              ))}
              {r.conflicts.map((c) => (
                <p key={c.code} className="feedback">
                  {c.message} · {c.files} 个
                </p>
              ))}
            </>
          ) : active?.error ? (
            <p role="alert">
              {active.error}
              <Button onPress={() => reload(retry + 1)}>重新核对</Button>
            </p>
          ) : (
            <p>正在核对选区…</p>
          )}
          <div className="choices">
            <Button
              aria-pressed={conflicts}
              onPress={() => {
                filter(!conflicts)
                page(0)
              }}
            >
              {conflicts ? '查看全部' : '只看冲突'}
            </Button>
            <Button onPress={() => set([])}>恢复全选</Button>
            {changed && (
              <Button
                isDisabled={task.busy}
                onPress={() =>
                  task.run(async () => {
                    const result = await post<{ plan: { id: string } }>(
                      '/api/storage/revise',
                      {
                        id: d.id,
                        digest: d.digest,
                        selected: 'all',
                        edits,
                        summary: true,
                      },
                    )
                    revise(result.plan.id)
                  })
                }
              >
                重新生成预览并全选
              </Button>
            )}
          </div>
          {!d.matched && <p>未发现目标冲突。</p>}
          {d.items.map((i) => (
            <article key={i.index} className="record">
              <label className="checkLine">
                <input
                  type="checkbox"
                  disabled={task.busy}
                  checked={!exclude.includes(i.index)}
                  onChange={(e) =>
                    set(
                      e.target.checked
                        ? exclude.filter((n) => n !== i.index)
                        : [...exclude, i.index],
                    )
                  }
                />
                {i.device_alias} · {shortPath(i.source)} · {bytes(i.size)}
              </label>
              <Transfer item={i} />
              {i.conflict_messages.map((c) => (
                <p className="feedback" key={c}>
                  {c}
                </p>
              ))}
              {i.companions.map((c) => (
                <p className="hint" key={c.name}>
                  {c.name} ·{' '}
                  {c.shared ? '保留原位' : c.available ? '随组处理' : '待核对'}
                </p>
              ))}
              {d.operation !== 'keep' && (
                <details>
                  <summary>修改目标相对路径</summary>
                  <div className="toolLine">
                    <input
                      aria-label={'目标相对路径 ' + shortPath(i.source)}
                      value={
                        edits[i.index] ??
                        i.destination.slice(d.target.length + 1)
                      }
                      onChange={(e) =>
                        edit({ ...edits, [i.index]: e.target.value })
                      }
                    />
                    <Button
                      onPress={() => {
                        const next = { ...edits }
                        delete next[i.index]
                        edit(next)
                      }}
                    >
                      还原
                    </Button>
                  </div>
                </details>
              )}
            </article>
          ))}
          <Pager {...d} total={d.matched} onChange={page} />
        </>
      )}
    </Sheet>
  )
}
