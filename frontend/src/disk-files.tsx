import { useState, useEffect } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import { Button } from './ui'
import { request, useResource, post } from './api'
import { PageTitle, Pager, ReturnLink, useCriteria, useTask } from './workflow'
import { when } from './manage'
import { base, archive, bytes, org, PathInfo } from './storage'
import { shortPath } from './directory'
type Metadata = {
  title?: string
  code?: string
  codec?: string
  issues?: { label: string }[]
}
type InventoryRow = {
  display_title: string
  relative_path: string
  size: number
  metadata: Metadata
  query_ordinal: number
  alias: string
  online: boolean
  companion_count: number
  historical_copies: number
}
export type Inventory = {
  total: number
  bytes: number
  snapshot: string
  snapshot_created: number
  offset: number
  limit: number
  items: InventoryRow[]
}
export type Selection = number[] | 'all' | { exclude: number[] }
type Picks = { all: boolean; rows: Map<number, number> }
const cache = new Map<string, Picks>()
const empty = (): Picks => ({ all: false, rows: new Map() })
const filters = [
  ['online', '连接状态', 'all:所有位置', 'online:在线', 'offline:离线'],
  ['status', '识别状态', 'all:全部编号', 'identified:已识别', 'unknown:未识别'],
  [
    'quality',
    '质量',
    'all:全部质量',
    'issue:有疑点',
    'no_known_issue:暂无疑点',
  ],
  ['duplicate', '副本', 'all:全部副本', 'historical:有历史副本'],
  [
    'sort',
    '排序',
    'path:按路径',
    'size:按大小',
    'mtime:按修改时间',
    'title:按标题',
  ],
]
export function DiskFiles() {
  const { params, change } = useCriteria(),
    loc = useLocation()
  const [search, edit] = useState(params.get('search') || ''),
    [directory, dir] = useState(params.get('directory') || ''),
    [message, tell] = useState('')
  const q = new URLSearchParams(params)
  q.set('limit', '10')
  const page = useResource<Inventory>('/api/storage/query?' + q),
    d = page.data
  const snapshot = d?.snapshot || params.get('snapshot') || ''
  const [, redraw] = useState(0)
  const picks = cache.get(snapshot) || empty(),
    positions = Array.from(picks.rows.keys())
  const selected: Selection = picks.all
    ? positions.length
      ? { exclude: positions }
      : 'all'
    : positions
  const count = picks.all
    ? (d?.total || 0) - positions.length
    : positions.length
  const total = [...picks.rows.values()].reduce((a, b) => a + b, 0)
  useEffect(() => {
    if (d && !params.has('snapshot'))
      change({ snapshot: d.snapshot, offset: String(d.offset) })
  }, [d])
  function choose(next: Picks) {
    if (cache.size >= 15 && !cache.has(snapshot))
      cache.delete(cache.keys().next().value!)
    cache.set(snapshot, next)
    redraw((n) => n + 1)
    tell('')
  }
  function toggle(rows: InventoryRow[], on: boolean) {
    const next = new Map(picks.rows)
    for (const r of rows) {
      if (picks.all === on) next.delete(r.query_ordinal)
      else next.set(r.query_ordinal, r.size)
    }
    choose({ ...picks, rows: next })
  }
  function reset(values: Record<string, string>) {
    cache.delete(snapshot)
    tell('查询已更新，旧选择已清空。')
    change({ ...values, snapshot: '' })
    if (!params.has('snapshot')) page.refresh()
  }
  return (
    <section className="sheet workPage">
      <PageTitle context="硬盘与归档" title="硬盘文件">
        <ReturnLink fallback={base}>返回硬盘管理</ReturnLink>
      </PageTitle>
      <form
        className="toolLine"
        onSubmit={(e) => {
          e.preventDefault()
          reset({ search: search.trim(), directory: directory.trim() })
        }}
      >
        <input
          aria-label="查找硬盘文件"
          placeholder="标题、编号或路径"
          value={search}
          onChange={(e) => edit(e.target.value)}
        />
        <Button type="submit">查询文件</Button>
        <Button onPress={() => reset({})}>刷新快照</Button>
      </form>
      <details>
        <summary>高级筛选</summary>
        <div className="toolLine">
          <input
            aria-label="相对目录"
            placeholder="相对目录"
            value={directory}
            onChange={(e) => dir(e.target.value)}
          />
          {filters.map(([key, label, ...options]) => (
            <select
              key={key}
              aria-label={label}
              value={params.get(key) || options[0].split(':')[0]}
              onChange={(e) => reset({ [key]: e.target.value })}
            >
              {options.map((o) => {
                const [v, t] = o.split(':')
                return (
                  <option key={v} value={v}>
                    {t}
                  </option>
                )
              })}
            </select>
          ))}
          <Button
            onPress={() =>
              reset({ directory: directory.trim(), search: search.trim() })
            }
          >
            应用目录
          </Button>
        </div>
      </details>
      {message && <p role="status">{message}</p>}
      {!d ? (
        page.status
      ) : (
        <>
          <p className="hint">
            共 {d.total} 个文件 · {bytes(d.bytes)} · 查询于{' '}
            {when(d.snapshot_created)}
          </p>
          {d.total > 0 && (
            <div className="choices">
              <Button onPress={() => toggle(d.items, true)}>选中本页</Button>
              <Button onPress={() => choose({ all: true, rows: new Map() })}>
                全部匹配
              </Button>
              <Button onPress={() => choose(empty())}>清空选择</Button>
            </div>
          )}
          {count > 0 && (
            <div className="toolLine">
              <strong>
                已选 {count} 个 · {bytes(picks.all ? d.bytes - total : total)}
              </strong>
              <Link
                className="textLink"
                state={{
                  from: loc.pathname + loc.search,
                  scope: { snapshot, selected },
                }}
                to={archive + '/plan'}
              >
                制定整理计划
              </Link>
            </div>
          )}
          {!d.items.length && (
            <p className="hint">没有匹配文件，请调整筛选或重新盘点。</p>
          )}
          {d.items.map((r) => (
            <article className="record" key={r.query_ordinal}>
              <label className="checkLine">
                <input
                  type="checkbox"
                  checked={picks.all !== picks.rows.has(r.query_ordinal)}
                  onChange={(e) => toggle([r], e.target.checked)}
                />
                <strong>{r.display_title || r.relative_path}</strong>
              </label>
              <p>
                {r.alias} · {r.online ? '在线' : '离线'} · {bytes(r.size)} ·{' '}
                {r.companion_count} 个附件
              </p>
              <p className="hint">
                {r.relative_path}{' '}
                {r.metadata.issues?.map((i) => i.label).join(' · ')}{' '}
                {r.historical_copies > 0 && '历史副本 ' + r.historical_copies}
              </p>
              <Link
                id={'physical-' + r.query_ordinal}
                className="textLink"
                state={{ from: loc.pathname + loc.search }}
                to={
                  base +
                  '/file?snapshot=' +
                  snapshot +
                  '&ordinal=' +
                  r.query_ordinal
                }
              >
                查看文件详情
              </Link>
            </article>
          ))}
          <Pager
            {...d}
            onChange={(o) => change({ offset: String(o), snapshot })}
          />
        </>
      )}
    </section>
  )
}
type FileData = {
  device?: { alias: string }
  relative_path: string
  path: string
  size: number
  metadata: Metadata
  binding?: { video_id: number }
  status: string
  snapshot_created: number
  historical_sha256: string
  resources: {
    items: { name: string; size: number; available: boolean; shared: boolean }[]
    total: number
    offset: number
    limit: number
  }
}
const status: Record<string, string> = {
  current: '文件属性相符',
  identity_unverified: '设备身份待核实',
  changed: '文件属性有变化',
  missing: '文件缺失',
  offline: '位置离线',
  unavailable: '暂不可访问',
  identity_changed: '设备已变化',
}
export function PhysicalFile() {
  const { params, change } = useCriteria(),
    loc = useLocation(),
    query =
      '/api/storage/' +
      (params.has('snapshot') ? 'file' : 'indexed-file') +
      '?' +
      params
  const task = useTask(),
    [value, set] = useState<{ url: string; data: FileData; at: number }>()
  const current = value?.url === query ? value : undefined,
    d = current?.data
  async function read() {
    const data = await request<FileData>(query)
    set({ url: query, data, at: Date.now() / 1000 })
  }
  useEffect(() => {
    task.run(read)
  }, [query])
  return (
    <section className="sheet workPage">
      <PageTitle context="硬盘与归档" title="文件详情">
        <ReturnLink fallback={base}>
          {loc.state?.video ? '返回物理位置' : '返回硬盘文件'}
        </ReturnLink>
      </PageTitle>
      <div className="toolLine">
        <Button isDisabled={task.busy} onPress={() => task.run(read)}>
          重新核对属性
        </Button>
        {current && <span>上次核对 · {when(current.at)}</span>}
      </div>
      {task.error}
      {d ? (
        <article className="record">
          <h3>
            {d.device?.alias || '索引位置'} ·{' '}
            {d.relative_path || shortPath(d.path)}
          </h3>
          <p>
            {status[d.status] || '待核对'} · {bytes(d.size)} · {d.metadata.code}{' '}
            {d.metadata.codec}
          </p>
          <PathInfo path={d.path} label="展开完整路径" />
          <p className="hint">
            本次仅核对文件属性，未重新计算内容指纹。
            {d.historical_sha256 && '历史 SHA-256 ' + d.historical_sha256}
          </p>
          {d.binding?.video_id && (
            <Link
              className="textLink"
              state={{ from: loc.pathname + loc.search }}
              to={base + '/video?id=' + d.binding.video_id}
            >
              查看全部物理位置
            </Link>
          )}
          <h3>配套文件 · {d.resources.total}</h3>
          {d.resources.items.map((i) => (
            <p key={i.name}>
              {i.name} · {i.shared ? '共享' : i.available ? '可用' : '不可用'} ·{' '}
              {bytes(i.size)}
            </p>
          ))}
          <Pager
            {...d.resources}
            onChange={(n) => change({ resource_offset: String(n) })}
          />
        </article>
      ) : (
        task.busy && <p>正在核对文件属性…</p>
      )}
    </section>
  )
}
type Position = {
  id: string
  path: string
  preferred: number
  verified: number
  inventory?: { alias: string; online: boolean }
}
type Candidate = {
  path: string
  snapshot: string
  relative: string
  linked: boolean
}
export function VideoPositions() {
  const { params, change } = useCriteria(),
    id = params.get('id') || '',
    loc = useLocation(),
    nav = useNavigate(),
    task = useTask()
  const list = useResource<{
      video: { title: string }
      items: Position[]
      offset: number
      limit: number
      total: number
    }>('/api/storage/video?' + params),
    d = list.data
  const [choices, set] = useState<Candidate[]>(),
    [note, tell] = useState('')
  const from = String(loc.state?.from || '')
  return (
    <section className="sheet workPage">
      <PageTitle context="硬盘与归档" title="影片的物理位置">
        <ReturnLink fallback={base}>
          {from.includes('/film/')
            ? '返回影片详情'
            : from.includes('/file')
              ? '返回硬盘文件'
              : '返回硬盘管理'}
        </ReturnLink>
      </PageTitle>
      {task.error}
      {note && <p role="status">{note}</p>}
      {!d ? (
        list.status
      ) : (
        <>
          <h2>{d.video.title}</h2>
          <div className="toolLine">
            <Link
              to={'/app/film/' + id}
              state={{ from: loc.pathname + loc.search }}
              className="textLink"
            >
              打开影片详情
            </Link>
            <Button
              isDisabled={task.busy}
              onPress={() =>
                task.run(async () => {
                  const data = await request<{ items: Candidate[] }>(
                    '/api/storage/relink?id=' + id,
                  )
                  set(data.items)
                })
              }
            >
              查找相同文件
            </Button>
          </div>
          {choices && (
            <article className="record">
              <h3>可核对的位置 · {choices.length}</h3>
              {!choices.length && (
                <p>没有可恢复的位置。请检查硬盘连接并重新盘点内容指纹。</p>
              )}
              {choices.map((c) => (
                <div key={c.path}>
                  <p>{c.path}</p>
                  <Button
                    isDisabled={task.busy}
                    onPress={() =>
                      task.run(async () => {
                        await post('/api/storage/relink', {
                          id,
                          snapshot: c.snapshot,
                          relative: c.relative,
                        })
                        set(undefined)
                        tell('位置已重新核对')
                        list.refresh()
                      })
                    }
                  >
                    恢复到此位置
                  </Button>
                </div>
              ))}
            </article>
          )}
          {d.items.map((i) => (
            <article key={i.id} className="record">
              <h3>
                {i.preferred ? '默认位置' : '备用位置'} ·{' '}
                {i.inventory
                  ? i.inventory.alias + (i.inventory.online ? ' 在线' : ' 离线')
                  : '尚无盘点依据'}
              </h3>
              <p className="hint">上次验证 · {when(i.verified)}</p>
              <PathInfo path={i.path} />
              <div className="choices">
                <Button
                  isDisabled={task.busy}
                  onPress={() =>
                    task.run(async () => {
                      const query = new URLSearchParams({ id, location: i.id }),
                        r = await request<{
                          indexed?: boolean
                          snapshot: string
                          ordinal: number
                        }>('/api/storage/locate?' + query)
                      nav(
                        base +
                          '/file?' +
                          (r.indexed
                            ? query
                            : 'snapshot=' +
                              r.snapshot +
                              '&ordinal=' +
                              r.ordinal),
                        {
                          state: {
                            from: loc.pathname + loc.search,
                            video: true,
                          },
                        },
                      )
                    })
                  }
                >
                  在硬盘文件中查看
                </Button>
                {!i.preferred && (
                  <Button
                    isDisabled={task.busy || i.inventory?.online === false}
                    onPress={() =>
                      task.run(async () => {
                        await post(org + 'prefer', { id, location: i.id })
                        list.refresh()
                      })
                    }
                  >
                    设为默认位置
                  </Button>
                )}
              </div>
            </article>
          ))}
          <Pager {...d} onChange={(n) => change({ offset: String(n) })} />
        </>
      )}
    </section>
  )
}
