import { useEffect, useState, useRef } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { post, request } from './api'
import { Button } from './ui'
import { PageTitle, Pager, ReturnLink, useTask, Sheet } from './workflow'
import { ScrapeLinks, scrape } from './scrape'
import { states, when } from './manage'

const route = '/api/metadata-repair/'
type Review = {
  digest: string
  works: number
  files: number
  tasks: number
  locked_files: number
  missing_files: number
}
type Batch = {
  batch: string
  counts: Record<string, number>
  total: number
  offset: number
  items: { video: number; note: string; state: string }[]
}
type RecordRow = { id: string; field: string; created: number }
const fields: Record<string, string> = {
  actors: '演员',
  tags: '类别标签',
  cover: '封面',
}
const outcome: Record<string, string> = {
  ...states,
  skipped: '已跳过',
  conflict: '需要核对',
}
function History({
  id,
  close,
  runNow,
}: {
  id: string
  close: () => void
  runNow: boolean
}) {
  const [data, set] = useState<Batch>(),
    [running, start] = useState(runNow),
    [error, alert] = useState(''),
    [offset, page] = useState(0),
    pending = useRef<Promise<Batch> | null>(null)
  useEffect(() => {
    let live = true
    async function load() {
      try {
        let next = await post<Batch>(route + 'status', { batch: id, offset })
        if (!live) return
        set(next)
        while (live && running && next.counts.pending) {
          pending.current ??= post<Batch>(route + 'step', {
            batch: id,
          }).finally(() => {
            pending.current = null
          })
          next = await pending.current
          if (live) set(next)
        }
        if (live && !next.counts.pending) start(false)
      } catch (e) {
        if (live) {
          alert((e as Error).message)
          start(false)
        }
      }
    }
    void load()
    return () => {
      live = false
    }
  }, [id, running, offset])
  return (
    <Sheet title="资料修复批次" close={close}>
      <p className="hint">关闭会在当前文件处理后暂停，可从本批继续。</p>
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <h3>
            已处理 {data.total} 项 · 剩余 {data.counts.pending || 0} 项
          </h3>
          <p>
            {Object.entries(data.counts)
              .map(([k, v]) => (outcome[k] || k) + ' ' + v)
              .join(' · ')}
          </p>
          {!!data.counts.pending && (
            <Button
              onPress={() => {
                alert('')
                page(0)
                start(!running)
              }}
            >
              {running ? '暂停后续处理' : '继续本批'}
            </Button>
          )}
          {data.items.map((i) => (
            <article key={i.video} className="record">
              <Link
                className="textLink"
                state={{ from: scrape + '/repair' }}
                to={'/app/film/' + i.video}
              >
                文件 {i.video}
              </Link>{' '}
              · {outcome[i.state] || i.state}
              <p>{i.note}</p>
            </article>
          ))}
          {!running && <Pager {...data} limit={50} onChange={page} />}
        </>
      )}
    </Sheet>
  )
}
export function Repair() {
  const loc = useLocation(),
    scope = loc.state?.scope as { snapshot: string; label: string } | undefined
  const [field, choose] = useState('actors'),
    [review, set] = useState<Review>(),
    [snapshot, pin] = useState(''),
    [batch, open] = useState(''),
    [now, start] = useState(false),
    [records, history] = useState<RecordRow[]>([]),
    task = useTask()
  useEffect(() => {
    if (!batch)
      task.run(async () =>
        history(
          (await post<{ batches: RecordRow[] }>(route + 'status', {})).batches,
        ),
      )
  }, [batch])
  function preview() {
    task.run(async () => {
      const value =
        scope?.snapshot ||
        (await request<{ snapshot: string }>('/api/library/query?limit=1'))
          .snapshot
      pin(value)
      set(await post<Review>(route + 'preview', { snapshot: value, field }))
    })
  }
  function submit() {
    if (!review) return
    task.run(async () => {
      const result = await post<Review>(route + 'confirm', {
        snapshot,
        field,
        digest: review.digest,
      })
      start(true)
      open(result.digest)
      set(undefined)
    })
  }
  return (
    <section className="sheet workPage">
      <PageTitle title="按筛选修复资料" context="管理 · 刮削中心">
        <ReturnLink fallback={scrape}>
          {scope ? '返回原筛选' : '返回刮削任务'}
        </ReturnLink>
      </PageTitle>
      <ScrapeLinks />
      <article className="record">
        <h3>范围 · {scope?.label || '整库可见作品'}</h3>
        <p className="hint">
          仅补指定空字段，保留人工锁定内容。可先在片库筛选后打开「片库工具」。当前隔离候选使用合成资料源。
        </p>
        <div className="toolLine">
          <select
            aria-label="仅补字段"
            disabled={task.busy}
            value={field}
            onChange={(e) => {
              choose(e.target.value)
              set(undefined)
            }}
          >
            {Object.entries(fields).map(([k, t]) => (
              <option value={k} key={k}>
                {t}
              </option>
            ))}
          </select>
          <Button isDisabled={task.busy} onPress={preview}>
            预览修复范围
          </Button>
        </div>
        {task.error}
        {review && (
          <>
            <h3>
              {review.works} 部作品 · {review.files} 个文件 · {review.tasks}{' '}
              条任务
            </h3>
            <p>
              跳过锁定字段 {review.locked_files} 项，缺失文件{' '}
              {review.missing_files} 项。
            </p>
            <Button
              className="apply"
              isDisabled={!review.tasks || task.busy}
              onPress={submit}
            >
              确认仅补{fields[field]}
            </Button>
          </>
        )}
      </article>
      <h2>修复记录</h2>
      {records.map((r) => (
        <article className="record" key={r.id}>
          <p>
            {fields[r.field]} · {when(r.created)}
          </p>
          <Button
            onPress={() => {
              start(false)
              open(r.id)
            }}
          >
            查看本批
          </Button>
        </article>
      ))}
      {!records.length && <p>还没有修复记录。</p>}
      {batch && <History id={batch} runNow={now} close={() => open('')} />}
    </section>
  )
}
