import { useContext, useState, useEffect } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { actorFilmsUrl } from './navigation'
import { post, usePageResource, type Movie } from './api'
import { Button } from './ui'
import { PageTitle, Pager, ReturnLink, useCriteria, useTask } from './workflow'
import { PortraitEditor } from './portrait'
import { FollowAction, useFollows } from './discovery'
import { MaterialContext } from './material'
import { FilmCard } from './browse'

type Person = {
  name: string
  movie_count: number
  rating: number
  favorite: number
  portrait: string
  portrait_revision: string
  portrait_state: string
  portrait_error: string
  identity_aliases: string[]
}
const usePeople = () => usePageResource<{ actors: Person[] }>('/api/actors')
export const personUrl = (name: string) =>
  '/app/actors/' + encodeURIComponent(name)
function Avatar({ person }: { person: Person }) {
  const { privacy } = useContext(MaterialContext)
  return (
    <div className="avatar">
      {person.portrait && !privacy ? (
        <img src={person.portrait} loading="lazy" alt="" />
      ) : (
        <span aria-hidden="true">{person.name.slice(0, 1)}</span>
      )}
    </div>
  )
}
export function People() {
  const { change, params } = useCriteria()
  const loc = useLocation()
  const result = usePeople()
  const query = params.get('q') || '',
    starred = params.has('favorite'),
    sort = params.get('sort') || 'movies'
  const list = result.data?.actors.filter(
    (p) =>
      (!starred || p.favorite) &&
      [p.name, ...p.identity_aliases].some((name) =>
        name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
      ),
  )
  list?.sort(
    (a, b) =>
      (sort === 'movies'
        ? b.movie_count - a.movie_count
        : sort === 'rating'
          ? b.rating - a.rating
          : 0) || a.name.localeCompare(b.name, 'zh-CN'),
  )
  const limit = 24,
    offset = Math.max(
      0,
      Math.min(
        Number(params.get('offset')) || 0,
        Math.floor(((list?.length || 1) - 1) / limit) * limit,
      ),
    )
  const items = list?.slice(offset, offset + limit)
  const retry =
    items
      ?.filter((p) => p.portrait_state === 'network' && !p.portrait)
      .map((p) => p.name) || []
  const task = useTask()
  const [syncing, setSyncing] = useState(false)
  useEffect(() => {
    if (!syncing) return
    const timer = setInterval(async () => {
      try {
        const res = await fetch('/api/actor-sync-status')
        if (!res.ok || !(await res.json()).running) {
          setSyncing(false)
          result.refresh()
        }
      } catch {
        setSyncing(false)
      }
    }, 700)
    return () => clearInterval(timer)
  }, [syncing])
  return (
    <section className="sheet directory">
      <PageTitle context="人物" title="演员">
        <Link className="textLink" to="/app/discovery">
          关注与新作 →
        </Link>
      </PageTitle>
      <div className="toolLine">
        <input
          type="search"
          placeholder="搜索姓名或别名"
          aria-label="搜索演员"
          value={query}
          onChange={(e) => change({ q: e.target.value })}
        />
        <select
          aria-label="演员排序"
          value={sort}
          onChange={(e) => change({ sort: e.target.value })}
        >
          <option value="movies">作品最多</option>
          <option value="rating">评分最高</option>
          <option value="name">姓名</option>
        </select>
        <Button
          aria-pressed={starred}
          onPress={() => change({ favorite: starred ? '' : '1' })}
        >
          仅收藏
        </Button>
      </div>
      {!!retry.length && (
        <Button
          isDisabled={task.busy || syncing}
          onPress={() =>
            task.run(async () => {
              await post('/api/actors-sync', {
                names: retry,
                force: true,
                retry_network: true,
              })
              setSyncing(true)
            })
          }
        >
          {syncing ? '正在重试' : '本页 ' + retry.length + ' 个头像待重试'}
        </Button>
      )}
      {task.error}
      {items ? (
        <>
          <div className="peopleGrid">
            {items.map((p) => (
              <Link
                key={p.name}
                className="personCard"
                id={'actor-' + p.name}
                to={personUrl(p.name)}
                state={{ from: loc.pathname + loc.search }}
              >
                <Avatar person={p} />
                <strong>
                  {p.name}
                  {p.favorite ? ' ♥' : ''}
                </strong>
                <small>
                  {p.movie_count} 部作品{p.rating ? ' · ★ ' + p.rating : ''}
                </small>
                {p.portrait_error && !p.portrait && (
                  <span title={p.portrait_error} aria-label={p.portrait_error}>
                    {' '}
                    ⓘ
                  </span>
                )}
              </Link>
            ))}
          </div>
          {!items.length && (
            <p className="hint">
              没有符合条件的演员。
              <Button onPress={() => change({ q: '', favorite: '' })}>
                清除筛选
              </Button>
            </p>
          )}
          <Pager
            total={list!.length}
            offset={offset}
            limit={limit}
            onChange={(n) => change({ offset: String(n) }, false)}
          />
        </>
      ) : (
        result.status
      )}
    </section>
  )
}

export function PersonDetail() {
  const { name } = useParams()
  const people = usePeople()
  const person = people.data?.actors.find((p) => p.name === name)
  if (!person)
    return (
      <section className="sheet">
        {people.data ? (
          <>
            <p>该演员已不存在或身份已合并。</p>
            <ReturnLink fallback="/app/actors">返回演员库</ReturnLink>
          </>
        ) : (
          people.status
        )}
      </section>
    )
  return (
    <PersonView key={person.name} person={person} refresh={people.refresh} />
  )
}
function PersonView({
  person,
  refresh,
}: {
  person: Person
  refresh: () => void
}) {
  const loc = useLocation()
  const { params, change } = useCriteria()
  const { privacy } = useContext(MaterialContext)
  const [editing, setEditing] = useState(false)
  const query = params.get('q') || '',
    offset = Number(params.get('offset')) || 0
  const films = usePageResource<{ items: Movie[]; total: number }>(
    actorFilmsUrl(person.name, params),
  )
  const task = useTask(),
    settings = useFollows()
  function save(payload: object) {
    task.run(async () => {
      await post('/api/actor-edit', { name: person.name, ...payload })
      refresh()
    })
  }
  return (
    <section className="sheet directory">
      <ReturnLink fallback="/app/actors">
        {loc.state?.originFilm ? '← 返回原片' : '返回演员库'}
      </ReturnLink>
      <div className="personHead">
        <Avatar person={person} />
        <div>
          <p className="eyebrow">演员</p>
          <h1>{person.name}</h1>
          {person.identity_aliases.length > 0 && (
            <p className="hint">别名 · {person.identity_aliases.join('、')}</p>
          )}
          <div className="choices">
            <Button
              isDisabled={task.busy}
              aria-pressed={!!person.favorite}
              onPress={() => save({ favorite: person.favorite ? 0 : 1 })}
            >
              {person.favorite ? '取消收藏' : '收藏演员'}
            </Button>
            <FollowAction kind="actor" name={person.name} settings={settings} />
            <select
              aria-label="演员评分"
              value={person.rating}
              disabled={task.busy}
              onChange={(e) => save({ rating: Number(e.target.value) })}
            >
              {[0, 1, 2, 3, 4, 5].map((n) => (
                <option value={n} key={n}>
                  {n ? n + ' 星' : '未评分'}
                </option>
              ))}
            </select>
            <Button isDisabled={privacy} onPress={() => setEditing(true)}>
              编辑头像
            </Button>
            <Link
              className="textLink"
              state={{ from: loc.pathname + loc.search }}
              to={
                '/app/manage/settings/identities?' +
                new URLSearchParams({ source: person.name })
              }
            >
              管理身份
            </Link>
          </div>
          {task.error}
        </div>
      </div>
      {editing && !privacy && (
        <PortraitEditor
          name={person.name}
          revision={person.portrait_revision}
          close={() => setEditing(false)}
          refresh={refresh}
        />
      )}
      <div className="toolLine">
        <strong>
          {films.data ? films.data.total + ' 部作品' : '正在读取作品…'}
        </strong>
        <input
          type="search"
          aria-label="搜索此演员的作品"
          placeholder="在作品中搜索"
          value={query}
          onChange={(e) => change({ q: e.target.value })}
        />
      </div>
      {films.data ? (
        <>
          <div className="movieGrid">
            {films.data.items.map((m) => (
              <FilmCard key={m.id} movie={m} />
            ))}
          </div>
          {!films.data.total && (
            <p className="hint">
              {query ? '没有符合条件的作品' : '暂时没有关联作品'}
            </p>
          )}
          <Pager
            total={films.data.total}
            offset={offset}
            limit={24}
            onChange={(n) => change({ offset: String(n) })}
          />
        </>
      ) : (
        films.status
      )}
    </section>
  )
}
