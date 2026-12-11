import { PlayerChoices } from './shared'
import { EmptyLibrary } from './libraries'
import { ReturnLink, Pager, useTask } from './workflow'
import { Gallery, Comparison, fileSize } from './film-media'
import { EditFilm } from './film-edit'
import { Relations } from './relations'
import {
  CollectionCard,
  CoverMode,
  CoverPicker,
  LibraryTools,
  SelectionBar,
  type LibraryResult,
} from './library-tools'
import { usePreference } from './material'
import { post, request } from './api'
import { useContext, useEffect, useState } from 'react'
import { criteriaChange, libraryHeading, LibraryFilters } from './filters'
import { ViewingHistory, Favorite } from './history'
import { Button } from './ui'
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
  useLocation,
} from 'react-router-dom'
import {
  usePageResource,
  art,
  duration,
  libraryUrl,
  type Movie,
  type MovieDetail,
} from './api'
import { PlayAction, MaterialContext } from './material'
import { listUrl, recentUrl, detailUrl } from './navigation'
import { PlayerContext } from './player'

// Fill the margins of tall originals with their own low-resolution colors.
// Keep the swatch on the image so privacy removes both in the same render.
function shadeCover(img: HTMLImageElement) {
  if (!img.closest('.movieGrid') || img.naturalWidth >= img.naturalHeight)
    return
  const sample = document.createElement('canvas')
  sample.width = 4
  sample.height = 3
  const ctx = sample.getContext('2d')
  if (!ctx) return
  ctx.drawImage(img, 0, 0, sample.width, sample.height)
  img.style.setProperty('--cover-colors', 'url(' + sample.toDataURL() + ')')
}
function Artwork({
  id,
  className,
  loading,
}: {
  id: number
  className?: string
  loading?: 'lazy'
}) {
  const { privacy } = useContext(MaterialContext)
  return privacy ? (
    <span aria-hidden="true" className={className} />
  ) : (
    <img
      key={id}
      src={art(id)}
      className={className}
      loading={loading}
      alt=""
      onLoad={
        loading === 'lazy' ? (e) => shadeCover(e.currentTarget) : undefined
      }
    />
  )
}
function CardInfo({ movie }: { movie: Movie }) {
  const actors = movie.catalog_actors?.length
    ? movie.catalog_actors
    : (movie.actors || '')
        .split(/[,，、;；|]/)
        .map((name) => name.trim())
        .filter(Boolean)
  const year = movie.date?.match(/^([12]\d{3})/)?.[1]
  const identity = [
    movie.code,
    year,
    (movie.version_count || 0) > 1 && movie.version_count + ' 版',
    (movie.part_count || 0) > 1 && movie.part_count + ' 段',
  ].filter(Boolean)
  const credit = [
    actors.slice(0, 2).join('、') + (actors.length > 2 ? ' 等' : ''),
    movie.studio,
  ]
    .filter(Boolean)
    .join(' · ')
  const state = movie.missing
    ? '文件缺失'
    : movie.watched
      ? '已看完'
      : movie.position > 0
        ? '已看 ' + duration(movie.position)
        : ''
  const size =
    movie.size > 0 &&
    (movie.size < 1048576
      ? Math.ceil(movie.size / 1024) + ' KB'
      : fileSize(movie.size))
  const extra = [
    state,
    movie.rating > 0 && '我的评分 ' + movie.rating + '/5',
    !credit && size,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <>
      <strong>{movie.title}</strong>
      {!!identity.length && (
        <span className="filmFacts">
          {identity.map((item, i) => (
            <span key={i}>{item}</span>
          ))}
        </span>
      )}
      {credit && (
        <span className="filmCredits" title={credit}>
          {credit}
        </span>
      )}
      {extra && (
        <span
          className="filmStatus"
          data-state={movie.missing ? 'missing' : state ? 'watch' : undefined}
        >
          {extra}
        </span>
      )}
    </>
  )
}
export function FilmCard({ movie }: { movie: Movie }) {
  const loc = useLocation()
  return (
    <Link
      id={'film-' + movie.id}
      className="filmCard"
      to={'/app/film/' + movie.id}
      state={{ from: loc.pathname + loc.search, trigger: 'film-' + movie.id }}
    >
      <div className="cover">
        <Artwork id={movie.id} loading="lazy" />
        <div className="mediaMarks">
          {!!movie.favorite && (
            <small className="favoriteMark" aria-label="已收藏">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 21 3.8 13C-2 6 6 0 12 6c6-6 14 0 8.2 7Z" />
              </svg>
            </small>
          )}
          {[
            movie.resolution_label !== '画质待解析' && movie.resolution_label,
            !!movie.vr && 'VR',
            movie.domestic && '国产',
            movie.amateur && '素人',
            movie.recognition_conflict
              ? '待确认'
              : movie.censorship_label !== '未知' && movie.censorship_label,
          ]
            .filter(Boolean)
            .map((mark) => (
              <small key={String(mark)}>{mark}</small>
            ))}
        </div>
        {!!movie.needs_update && <small className="reviewMark">待更新</small>}
        {movie.duration > 0 && (
          <small className="durationMark">{duration(movie.duration)}</small>
        )}
        {movie.position > 0 && movie.duration > 0 && !movie.watched && (
          <progress
            aria-label="观看进度"
            max={movie.duration}
            value={movie.position}
          />
        )}
      </div>
      <CardInfo movie={movie} />
    </Link>
  )
}
type QueryProgress = {
  stage: 'checking' | 'indexing' | 'aggregating' | 'idle'
  processed?: number
  total?: number
}
const stageLabels = {
  checking: '正在检查片库索引',
  indexing: '正在建立索引',
  aggregating: '正在整理影片与合集',
  idle: '正在加载片库',
}
function LibraryProgress() {
  const [progress, show] = useState<QueryProgress>()
  useEffect(() => {
    const controller = new AbortController()
    let timer = setTimeout(poll, 180)
    async function poll() {
      try {
        const result = await request<QueryProgress>(
          '/api/library/query-progress',
          { signal: controller.signal, cache: 'no-store' },
        )
        if (!controller.signal.aborted) show(result)
      } catch {
        /* The query owns errors and retry. Progress is optional. */
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 300)
    }
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [])
  const stage = stageLabels[progress?.stage || 'idle']
  const total = progress?.stage === 'indexing' ? progress.total : undefined
  return (
    <div className="queryProgress" role="status">
      <p>
        {stage}
        {!!total && ' · ' + progress?.processed + ' / ' + total}
      </p>
      <progress
        aria-label={stage}
        max={total || undefined}
        value={total ? progress?.processed : undefined}
      />
    </div>
  )
}
export function Library() {
  const [params] = useSearchParams()
  const scope = new URLSearchParams(params)
  scope.delete('offset')
  return <LibraryView key={scope.toString()} />
}
function LibraryView() {
  const [params, set] = useSearchParams(),
    query = params.toString()
  const [view, setView] = usePreference('view', 'wide')
  const [tools, openTools] = useState(false),
    [cover, openCover] = useState(false)
  const [selection, start] = useState(''),
    [picked, setPicked] = useState(new Map<string, string>()),
    [notice, notify] = useState('')
  const job = useTask()
  const recent = params.get('mode') === 'recent'
  const list = usePageResource<LibraryResult>(listUrl(params, selection))
  const resumed = usePageResource<{ items: Movie[] }>(
    recentUrl,
    !query && !selection,
  )
  const continuing =
    resumed.data?.items.filter(
      (v) => v.position > 0 && !v.watched && !v.missing,
    ) || []
  const [m, nextMovie] = continuing
  const play = useContext(PlayerContext),
    { privacy } = useContext(MaterialContext)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [filterOpen, setFilterOpen] = useState(false)
  const loc = useLocation(),
    navigate = useNavigate()
  const fromFilm = !!loc.state?.originFilm
  const collection = params.has('collection'),
    info = list.data?.collection_info
  function leave() {
    start('')
    setPicked(new Map())
  }
  function resume(id: number) {
    job.run(async () => {
      const { detail } = await request<{ detail: MovieDetail }>(
        '/api/library/detail?id=' + id + '&exact=1',
      )
      play(detail.selected)
    })
  }
  const apply = (next: URLSearchParams) =>
    set(next, {
      state: loc.state,
      replace: fromFilm || collection || !!selection,
      // Crossfade the disappearing or returning hero without a 300px layout jump.
      viewTransition:
        !selection &&
        !privacy &&
        !document.querySelector('.player') &&
        !matchMedia('(prefers-reduced-motion: reduce)').matches &&
        Boolean(query) !== Boolean(next.size),
    })
  function change(key: string, value: string) {
    apply(criteriaChange(params, key, value))
  }
  const context = params.has('actor')
    ? '演员'
    : params.has('studio')
      ? '厂商'
      : params.get('facet_kind') === 'series'
        ? '系列'
        : params.has('facet_name')
          ? '分类'
          : '私人影院'
  return (
    <>
      {!query && !selection && m && (
        <section className="hero homeHero">
          <Artwork className="heroArt" id={m.id} />
          <div className="heroCopy">
            <p className="eyebrow">继续观看</p>
            <h1>{m.title}</h1>
            <p>
              {m.code}　已看 {duration(m.position)}
            </p>
            <div className="actions">
              <PlayAction label="▶　继续播放" onPress={() => resume(m.id)} />
              <Link to={'/app/film/' + m.id} state={{ from: '/app/library' }}>
                影片详情 →
              </Link>
            </div>
          </div>
          {nextMovie && (
            <aside className="alsoWatching" aria-label="上次还看了">
              <Link
                to={'/app/film/' + nextMovie.id}
                state={{ from: '/app/library' }}
                className="nextCover"
              >
                <Artwork id={nextMovie.id} />
                <div>
                  <strong>{nextMovie.title}</strong>
                  <span>已看 {duration(nextMovie.position)}</span>
                </div>
              </Link>
              <Button
                aria-label={'继续播放 ' + nextMovie.title}
                isDisabled={privacy || job.busy}
                onPress={() => resume(nextMovie.id)}
              >
                继续
              </Button>
              {continuing.length > 2 && (
                <Link className="resumeAll" to="/app/library?mode=recent">
                  查看全部
                </Link>
              )}
            </aside>
          )}
        </section>
      )}
      <section className="sheet">
        <header className="titleRow">
          <div>
            <p className="eyebrow">{collection ? '目录合集' : context}</p>
            <h1>
              {collection ? info?.title || '合集' : libraryHeading(params)}
            </h1>
          </div>
          {collection ? (
            <ReturnLink fallback="/app/library">返回片库</ReturnLink>
          ) : fromFilm ? (
            <Button onPress={() => navigate(-1)}>← 返回原片</Button>
          ) : params.has('facet_kind') || params.has('studio') ? (
            <ReturnLink
              fallback={
                '/app/categories?kind=' + (params.get('facet_kind') || 'studio')
              }
            >
              返回分类
            </ReturnLink>
          ) : (
            <Link className="textLink" to="/app/discovery">
              关注与新作 →
            </Link>
          )}
        </header>
        {params.get('quality') === 'incomplete' && (
          <p className="hint">包含缺少演员、厂商或来源标签的影片。</p>
        )}
        {params.get('source') === 'pending' && (
          <p className="hint">尚未从本地 NFO 或在线来源取得资料。</p>
        )}
        {job.error}
        {notice && <p role="status">{notice}</p>}
        {selection ? (
          <SelectionBar
            items={list.data?.items || []}
            snapshot={selection}
            picked={picked}
            set={setPicked}
            exit={leave}
            done={(message) => {
              leave()
              notify(message)
              list.refresh()
            }}
          />
        ) : (
          <>
            {info && (
              <div className="choices">
                <span>合集共 {info.total_count} 部</span>
                <Button
                  onPress={() =>
                    apply(new URLSearchParams({ collection: info.id }))
                  }
                >
                  查看本合集全部
                </Button>
                <Button onPress={() => openCover(true)}>选择合集封面</Button>
              </div>
            )}
            {cover && info && (
              <CoverPicker
                info={info}
                close={() => openCover(false)}
                saved={() => {
                  openCover(false)
                  list.refresh()
                  notify('合集封面已保存')
                }}
              />
            )}
            <LibraryFilters
              open={filterOpen}
              setOpen={setFilterOpen}
              params={params}
              apply={apply}
              onHistory={() => setHistoryOpen(true)}
              onMore={() => openTools(true)}
            />
            {tools && (
              <LibraryTools
                params={params}
                apply={apply}
                view={view}
                setView={setView}
                snapshot={list.data?.total ? list.data.snapshot : undefined}
                close={() => openTools(false)}
                select={() => {
                  openTools(false)
                  notify('')
                  start(list.data!.snapshot)
                }}
              />
            )}
          </>
        )}
        {params.get('source') === 'pending' && (
          <p className="hint">未刮削 · 还没有 NFO 或在线来源资料。</p>
        )}
        {params.get('quality') === 'incomplete' && (
          <p className="hint">资料缺项 · 演员、厂商或来源标签至少缺一项。</p>
        )}
        {historyOpen && (
          <ViewingHistory
            close={() => setHistoryOpen(false)}
            refresh={() => {
              list.refresh()
              resumed.refresh()
            }}
          />
        )}
        {list.data ? (
          <>
            <div className="coverToolbar">
              <p className="count">{list.data.movies} 部作品</p>
              {!!list.data.movies && (
                <CoverMode view={view} setView={setView} />
              )}
            </div>
            <div className="movieGrid" data-view={view}>
              {list.data.items.map((entry) => {
                if (selection)
                  return (
                    <label key={entry.key} className="filmCard selectEntry">
                      <div className="cover">
                        <Artwork
                          id={
                            entry.kind === 'movie'
                              ? entry.id
                              : entry.custom_cover || entry.cover_id
                          }
                          loading="lazy"
                        />
                      </div>
                      <input
                        type="checkbox"
                        checked={picked.has(entry.key)}
                        disabled={picked.size >= 500 && !picked.has(entry.key)}
                        onChange={(e) => {
                          const next = new Map(picked)
                          if (e.target.checked) next.set(entry.key, entry.title)
                          else next.delete(entry.key)
                          setPicked(next)
                        }}
                      />
                      {entry.title}
                      {entry.kind === 'collection'
                        ? ' · ' + entry.hit_count + ' 部'
                        : ''}
                    </label>
                  )
                if (entry.kind === 'collection')
                  return <CollectionCard key={entry.key} entry={entry} />
                if (!recent) return <FilmCard key={entry.key} movie={entry} />
                return (
                  <article key={entry.key} className="resumeCard">
                    <FilmCard movie={entry} />
                    <p className="hint">
                      {entry.version_count} 版 · 当前版本 {entry.part_count} 段
                      · 已看 {duration(entry.position) || '不足 1 分钟'}
                    </p>
                    <Button
                      isDisabled={privacy || job.busy}
                      onPress={() => resume(entry.id)}
                    >
                      继续播放
                    </Button>
                  </article>
                )
              })}
            </div>
            {!list.data.total &&
              (!query ? (
                <EmptyLibrary />
              ) : (
                <div className="record">
                  <h3>没有符合条件的作品</h3>
                  <p className="hint">
                    {params.has('q')
                      ? '可以只清除搜索词，保留其余筛选条件。'
                      : '试试调整筛选条件。'}
                  </p>
                  <div className="choices">
                    {params.has('q') ? (
                      <Button onPress={() => change('q', '')}>
                        清除搜索词
                      </Button>
                    ) : (
                      <Button onPress={() => setFilterOpen(true)}>
                        修改筛选
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            {!!list.data.total && !list.data.items.length && (
              <div className="record">
                <p>当前页没有作品，结果数量可能已变化。</p>
                <Button onPress={() => change('offset', '')}>回到第一页</Button>
              </div>
            )}
            <Pager
              total={list.data.total}
              limit={24}
              offset={Number(params.get('offset')) || 0}
              onChange={(n) => change('offset', String(n))}
            />
          </>
        ) : list.loading ? (
          <LibraryProgress />
        ) : (
          list.status
        )}
      </section>
    </>
  )
}

export function Detail() {
  const { id } = useParams(),
    [params, set] = useSearchParams()
  const result = usePageResource<{ detail: MovieDetail }>(detailUrl(params, id))
  const loc = useLocation(),
    nav = useNavigate(),
    play = useContext(PlayerContext),
    { privacy } = useContext(MaterialContext)
  const creditState = { originFilm: loc.pathname + loc.search }
  const d = result.data?.detail,
    m = d?.selected
  const [overlay, setOverlay] = useState<'edit' | 'links'>()
  const [notice, setNotice] = useState('')
  const [compare, setCompare] = useState(false)
  const [cast, setCast] = useState(false)
  const job = useTask()
  function select(version: number) {
    const next = new URLSearchParams(params)
    next.set('version', String(version))
    next.delete('part_offset')
    set(next, { replace: true, state: loc.state })
  }
  function page(key: string, offset: number) {
    const next = new URLSearchParams(params)
    next.set(key, String(offset))
    set(next, { replace: true, state: loc.state })
  }
  const info = m?.source_summary
  function reload(msg: string) {
    setNotice(msg)
    result.refresh()
  }
  return (
    <>
      {d && m ? (
        <>
          <section className="hero detail">
            <Artwork className="heroArt" id={m.id} />
            <div className="heroCopy">
              <Button
                className="back"
                onPress={() => {
                  if (loc.state?.from) nav(-1)
                  else nav('/app/library')
                }}
              >
                ← 返回
              </Button>
              <h1>{m.title}</h1>
              <p className="filmSpecs">
                {[
                  m.code,
                  m.date?.slice(0, 4),
                  duration(m.duration),
                  m.resolution_label,
                ]
                  .filter(Boolean)
                  .join('  ·  ')}
              </p>
              <div className="actions">
                {!m.missing && (
                  <PlayAction
                    label={m.position ? '▶　继续播放' : '▶　播放'}
                    onPress={() => play(m)}
                  />
                )}
                {!m.missing && (
                  <PlayerChoices key={'players-' + m.id} id={m.id} />
                )}
                <Favorite
                  key={'favorite-' + m.id}
                  id={m.id}
                  favorite={!!d.favorite}
                  refresh={result.refresh}
                />
              </div>
              {!!(
                m.catalog_actors?.length ||
                m.studio ||
                info?.series ||
                info?.directors?.length
              ) && (
                <dl className="credits">
                  {!!m.catalog_actors?.length && (
                    <div className="creditCast">
                      <dt>演员</dt>
                      <dd>
                        {m.catalog_actors
                          .slice(0, cast ? undefined : 4)
                          .map((name) => (
                            <Link
                              key={name}
                              id={'credit-actor-' + name}
                              state={creditState}
                              to={'/app/actors/' + encodeURIComponent(name)}
                            >
                              {name}
                            </Link>
                          ))}
                        {m.catalog_actors.length > 4 && (
                          <button
                            type="button"
                            aria-expanded={cast}
                            onClick={() => setCast(!cast)}
                          >
                            {cast ? '收起演员' : '全部演员'}
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                              <path d="m6 9 6 6 6-6" />
                            </svg>
                          </button>
                        )}
                      </dd>
                    </div>
                  )}
                  {m.studio && (
                    <div>
                      <dt>厂商</dt>
                      <dd>
                        <Link
                          id="credit-studio"
                          state={creditState}
                          to={libraryUrl('studio', m.studio)}
                        >
                          {m.studio}
                        </Link>
                      </dd>
                    </div>
                  )}
                  {info?.series && (
                    <div>
                      <dt>系列</dt>
                      <dd>
                        <Link
                          id={'credit-series-' + info.series}
                          state={creditState}
                          to={
                            '/app/library?' +
                            new URLSearchParams({
                              facet_kind: 'series',
                              facet_name: info.series,
                            })
                          }
                        >
                          {info.series}
                        </Link>
                      </dd>
                    </div>
                  )}
                  {!!info?.directors?.length && (
                    <div>
                      <dt>导演</dt>
                      <dd>
                        {info.directors.map((name) => (
                          <Link
                            key={name}
                            id={'credit-director-' + name}
                            state={creditState}
                            to={
                              '/app/library?' +
                              new URLSearchParams({
                                facet_kind: 'director',
                                facet_name: name,
                              })
                            }
                          >
                            {name}
                          </Link>
                        ))}
                      </dd>
                    </div>
                  )}
                </dl>
              )}
            </div>
          </section>
          <section className="sheet">
            <div className="pageTitle">
              <h2>版本与分段</h2>
              {d.versions.total > 1 && (
                <Button
                  aria-pressed={compare}
                  onPress={() => setCompare(!compare)}
                >
                  {compare ? '收起对比' : '对比版本'}
                </Button>
              )}
            </div>
            <div className="choices">
              {d.versions.items.map((v) => (
                <Button
                  key={v.version_key}
                  aria-pressed={d.active_version.version_key === v.version_key}
                  onPress={() => select(v.resume_id)}
                >
                  {v.resolution_label} · {v.part_count} 段
                </Button>
              ))}
            </div>
            <Pager
              {...d.versions}
              onChange={(offset) => page('version_offset', offset)}
            />
            <div className="actions">
              {d.default_version_key === m.version_key ? (
                <span>当前为默认版本</span>
              ) : (
                <Button
                  isDisabled={job.busy || !!m.missing}
                  onPress={() =>
                    job.run(async () => {
                      await post('/api/preferred-version', { id: m.id })
                      reload('默认版本已更新')
                    })
                  }
                >
                  设为默认版本
                </Button>
              )}
              <Button onPress={() => setOverlay('links')}>
                管理版本与分段
              </Button>
            </div>
            {job.error}
            {notice && (
              <p role="status" className="hint">
                {notice}
              </p>
            )}
            {compare && <Comparison detail={d} select={select} />}
            {d.parts.items.map((p) => (
              <div key={p.id} className="row partRow">
                <button
                  onClick={() => select(p.id)}
                  aria-pressed={m.id === p.id}
                >
                  第 {p.part_index} 段　{p.code}
                </button>
                <Button
                  isDisabled={privacy || !!p.missing}
                  onPress={() => play(p)}
                >
                  {p.missing ? '文件缺失' : '播放此段'}
                </Button>
              </div>
            ))}
            <Pager
              {...d.parts}
              onChange={(offset) => page('part_offset', offset)}
            />
            <Gallery key={'gallery-' + m.id} id={m.id} />
            <section className="filmSection">
              <div className="pageTitle">
                <h2>影片资料</h2>
                <Button onPress={() => setOverlay('edit')}>编辑资料</Button>
              </div>
              <div className="choices">
                {m.catalog_tags?.map((tag) => (
                  <Link
                    className="tagLink"
                    id={'credit-tag-' + tag}
                    key={tag}
                    state={creditState}
                    to={libraryUrl('tags', JSON.stringify([tag]))}
                  >
                    {tag}
                  </Link>
                ))}
              </div>
              {!!info?.score && (
                <p>
                  {info.score_source || '来源评分'} · {info.score}
                  {info.score_max ? ' / ' + info.score_max : ''}
                </p>
              )}
              {!!m.rating && <p>个人评分 · {m.rating} / 5</p>}
              {m.plot && <p>{m.plot}</p>}
              <details>
                <summary>文件与诊断</summary>
                <p>
                  {m.source} · {fileSize(m.size)} · {m.codec || '编码未知'}
                </p>
                <p>{m.path}</p>
                {m.code && (
                  <Button
                    isDisabled={job.busy}
                    onPress={() =>
                      job.run(async () => {
                        const response = await post<{
                          submitted: number
                          skipped: number
                          failures: unknown[]
                        }>('/api/amane-submit', { ids: [m.id] })
                        setNotice(
                          '刮削已提交 ' +
                            response.submitted +
                            ' 项 · 跳过 ' +
                            response.skipped +
                            ' 项 · 失败 ' +
                            response.failures.length +
                            ' 项',
                        )
                      })
                    }
                  >
                    重新刮削此文件
                  </Button>
                )}
                <Link
                  className="textLink"
                  to="/app/manage/scrape?status=all"
                  state={{ from: loc.pathname + loc.search }}
                >
                  查看刮削任务
                </Link>
                <p>
                  <Link
                    className="textLink"
                    state={{ from: loc.pathname + loc.search }}
                    to={'/app/manage/quality?id=' + m.id}
                  >
                    检查文件质量
                  </Link>
                </p>
                <Link
                  className="textLink"
                  state={{ from: loc.pathname + loc.search }}
                  to={'/app/manage/storage/video?id=' + m.id}
                >
                  查看全部物理位置
                </Link>
              </details>
            </section>
            {overlay === 'edit' && (
              <EditFilm
                key={m.id}
                movie={m}
                close={() => setOverlay(undefined)}
                saved={() => reload('资料已保存')}
              />
            )}
            {overlay === 'links' && (
              <Relations
                id={m.id}
                close={() => setOverlay(undefined)}
                saved={reload}
              />
            )}
          </section>
        </>
      ) : (
        result.status
      )}
    </>
  )
}
