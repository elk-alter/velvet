import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { post, useResource } from './api'
import { Button } from './ui'
import { PageTitle, Pager, ReturnLink, useCriteria, useTask } from './workflow'
type Kind = 'actor' | 'series'
type Follow = {
  id: number
  kind: Kind
  name: string
  last_success: number
  error: string
  sources: { site: string; url: string; resolved: string }[]
}
type Settings = {
  follows: Follow[]
  scheduled: boolean
  sites: string[]
  running: boolean
  progress: string
  error: string
}
type Release = {
  key: string
  title: string
  code: string
  video_id?: number
  released: string
  state: string
  matches: Follow[]
  sources: { site: string; url: string }[]
}
type Discoveries = {
  items: Release[]
  counts: Record<string, number>
  total: number
  limit: number
  offset: number
}
const label = { actor: '演员', series: '系列' }
const tabs = { pending: '待处理', owned: '已入库', ignored: '已忽略' }
export const useFollows = () => useResource<Settings>('/api/discovery/settings')
const perform = (action: string, body: unknown) =>
  post('/api/discovery/' + action, body)
export function FollowAction({
  name,
  kind,
  settings,
}: {
  name: string
  kind: Kind
  settings: ReturnType<typeof useFollows>
}) {
  const task = useTask()
  if (!settings.data) return settings.status
  const current = settings.data.follows.find(
    (f) => f.kind === kind && f.name === name,
  )
  return (
    <>
      <Button
        isDisabled={task.busy}
        aria-pressed={!!current}
        onPress={() =>
          task.run(async () => {
            if (current) await perform('unfollow', { id: current.id })
            else await perform('follow', { kind, name })
            settings.refresh()
          })
        }
      >
        {current ? '取消关注' : '关注' + label[kind]}
      </Button>
      {task.error}
    </>
  )
}
function FollowRow({
  follow,
  settings,
  sites,
}: {
  follow: Follow
  settings: ReturnType<typeof useFollows>
  sites: string[]
}) {
  const task = useTask()
  const [msg, setMsg] = useState('')
  return (
    <article className="record">
      <div className="pageTitle">
        <div>
          <small>{label[follow.kind]}</small>
          <h3>{follow.name}</h3>
        </div>
        <FollowAction
          kind={follow.kind}
          name={follow.name}
          settings={settings}
        />
      </div>
      <p className="hint">
        {follow.error ||
          (follow.last_success
            ? '更新于 ' + new Date(follow.last_success * 1000).toLocaleString()
            : '尚未更新')}
      </p>
      <details>
        <summary>来源主页</summary>
        <p>更换主页会清除该来源旧结果。留空自动匹配。</p>
        {sites.map((site) => {
          const src = follow.sources.find((s) => s.site === site)
          return (
            <form
              key={site}
              className="toolLine"
              onSubmit={(e) => {
                e.preventDefault()
                const url = new FormData(e.currentTarget).get('url')
                setMsg('')
                task.run(async () => {
                  await perform('link', { id: follow.id, site, url })
                  settings.refresh()
                  setMsg('来源已更新')
                })
              }}
            >
              <label>
                {site}
                <input
                  type="url"
                  name="url"
                  placeholder={src?.resolved || '自动匹配'}
                  defaultValue={src?.url}
                />
              </label>
              <Button type="submit" isDisabled={task.busy}>
                保存
              </Button>
            </form>
          )
        })}
        {task.error}
        {msg && <p role="status">{msg}</p>}
      </details>
    </article>
  )
}
export function FollowManager() {
  const settings = useFollows()
  const [kind, setKind] = useState<Kind>('actor'),
    [name, setName] = useState('')
  const task = useTask()
  const people = useResource<{ actors: { name: string }[] }>('/api/actors')
  const categories = useResource<{ items: { kind: string; name: string }[] }>(
    '/api/categories',
  )
  const choices =
    kind === 'actor'
      ? people.data?.actors
      : categories.data?.items.filter((i) => i.kind === 'series')
  return (
    <section className="sheet workPage">
      <PageTitle context="关注与新作" title="管理关注">
        <ReturnLink fallback="/app/discovery">返回发现</ReturnLink>
      </PageTitle>
      <form
        className="toolLine"
        onSubmit={(e) => {
          e.preventDefault()
          task.run(async () => {
            await perform('follow', { kind, name: name.trim() })
            setName('')
            settings.refresh()
          })
        }}
      >
        <select
          aria-label="关注类型"
          value={kind}
          onChange={(e) => {
            setName('')
            setKind(e.target.value as Kind)
          }}
        >
          <option value="actor">演员</option>
          <option value="series">系列</option>
        </select>
        <input
          aria-label="关注名称"
          list="followNames"
          placeholder="输入名称或从片库选择"
          maxLength={150}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <datalist id="followNames">
          {choices?.map((i) => (
            <option key={i.name} value={i.name} />
          ))}
        </datalist>
        <Button type="submit" isDisabled={task.busy || !name.trim()}>
          添加关注
        </Button>
      </form>
      {task.error}
      {settings.data
        ? settings.data.follows.map((f) => (
            <FollowRow
              key={f.id}
              follow={f}
              sites={settings.data!.sites}
              settings={settings}
            />
          ))
        : settings.status}
    </section>
  )
}
export function Discovery() {
  const { params, change } = useCriteria()
  const state = params.get('state') || 'pending',
    filter = params.get('follow') || ''
  const settings = useFollows(),
    cfg = settings.data
  const list = useResource<Discoveries>('/api/discovery?' + params.toString())
  const loc = useLocation(),
    task = useTask()
  const [undo, setUndo] = useState<Release>()
  const [refreshing, setRefreshing] = useState(false)
  const [schedule, setSchedule] = useState<boolean>()
  const focusIndex = useRef<number | null>(null)
  const container = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!cfg) return
    if (cfg.scheduled === schedule) setSchedule(undefined)
    if (cfg.running) {
      const timer = setTimeout(settings.refresh, 650)
      return () => clearTimeout(timer)
    }
    if (refreshing) {
      setRefreshing(false)
      list.refresh()
    }
  }, [cfg])
  useEffect(() => {
    if (!list.data || focusIndex.current === null) return
    const rows = container.current?.querySelectorAll<HTMLElement>('article')
    const target =
      rows?.[Math.min(focusIndex.current, rows.length - 1)] || container.current
    target?.focus()
    focusIndex.current = null
  }, [list.data])
  function ignore(entry: Release, enabled: boolean, index: number) {
    task.run(async () => {
      await perform('ignore', { key: entry.key, enabled })
      focusIndex.current = index
      setUndo(enabled ? entry : undefined)
      list.refresh()
    })
  }
  function refresh() {
    task.run(async () => {
      await perform('refresh', { id: Number(filter) })
      setRefreshing(true)
      settings.refresh()
    })
  }
  const success = cfg?.follows.reduce(
    (last, f) => Math.max(last, f.last_success),
    0,
  )
  const manage = (
    <Link
      id="manage-follows"
      className="textLink"
      state={{ from: loc.pathname + loc.search }}
      to="/app/discovery/follows"
    >
      {cfg?.follows.length ? '管理关注' : '关注演员或系列'}
    </Link>
  )
  return (
    <section className="sheet workPage">
      <PageTitle context="个人片单" title="关注与新作">
        {manage}
      </PageTitle>
      {!cfg ? (
        settings.status
      ) : !cfg.follows.length ? (
        <p className="hint">
          关注演员或系列后，在这里查看新作和本地收藏的匹配情况。
        </p>
      ) : (
        <>
          <div className="toolLine">
            <select
              aria-label="关注范围"
              value={filter}
              onChange={(e) => change({ follow: e.target.value })}
            >
              <option value="">全部关注</option>
              {cfg.follows.map((f) => (
                <option key={f.id} value={f.id}>
                  {label[f.kind]} · {f.name}
                </option>
              ))}
            </select>
            <Button isDisabled={task.busy || cfg.running} onPress={refresh}>
              {cfg.running ? '正在刷新' : '刷新新作'}
            </Button>
            <label className="checkLine">
              <input
                type="checkbox"
                checked={schedule ?? cfg.scheduled}
                disabled={task.busy}
                onChange={(e) => {
                  const enabled = e.target.checked
                  setSchedule(enabled)
                  task.run(async () => {
                    try {
                      await perform('schedule', { enabled })
                      settings.refresh()
                    } catch (error) {
                      setSchedule(undefined)
                      throw error
                    }
                  })
                }}
              />
              每日自动刷新
            </label>
          </div>
          <p className="hint">
            {cfg.progress ||
              (success
                ? '最近更新 ' + new Date(success * 1000).toLocaleString()
                : '尚未刷新')}{' '}
            · 评审环境使用合成来源
          </p>
          {(cfg.error || cfg.follows.some((f) => f.error)) && (
            <p role="alert">
              {cfg.error ||
                cfg.follows
                  .filter((f) => f.error)
                  .map((f) => f.name + ' · ' + f.error)
                  .join('，')}{' '}
              <Button onPress={refresh}>重试</Button>
            </p>
          )}
          {task.error}
          <div className="choices">
            {Object.entries(tabs).map(([key, title]) => (
              <Button
                key={key}
                aria-pressed={key === state}
                onPress={() => {
                  setUndo(undefined)
                  change({ state: key }, false)
                }}
              >
                {title} · {list.data?.counts[key] ?? '…'}
              </Button>
            ))}
          </div>
          {undo && (
            <div role="status" className="actions">
              已忽略 {undo.code}
              <Button
                isDisabled={task.busy}
                onPress={() => ignore(undo, false, 0)}
              >
                撤回
              </Button>
            </div>
          )}
          <div tabIndex={-1} ref={container} aria-label="新作列表">
            {list.data ? (
              <>
                {list.data.items.map((item, i) => (
                  <article className="record" tabIndex={-1} key={item.key}>
                    <div className="pageTitle">
                      <div>
                        <small>{item.code}</small>
                        <h3>
                          {item.video_id ? (
                            <Link
                              id={'discovery-' + item.key}
                              className="textLink"
                              state={{ from: loc.pathname + loc.search }}
                              to={'/app/film/' + item.video_id}
                            >
                              {item.title} →
                            </Link>
                          ) : (
                            item.title
                          )}
                        </h3>
                      </div>
                      {!item.video_id && (
                        <Button
                          isDisabled={task.busy}
                          onPress={() =>
                            ignore(item, item.state !== 'ignored', i)
                          }
                        >
                          {item.state === 'ignored' ? '移回待处理' : '忽略'}
                        </Button>
                      )}
                    </div>
                    <p className="hint">
                      {[
                        item.released,
                        ...item.matches.map((m) => m.name),
                        ...item.sources.map((s) => s.site),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </article>
                ))}
                {!list.data.total && <p className="hint">此范围内暂无作品。</p>}
                <Pager
                  {...list.data}
                  onChange={(n) => change({ offset: String(n) })}
                />
              </>
            ) : (
              list.status
            )}
          </div>
        </>
      )}
    </section>
  )
}
