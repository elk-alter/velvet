import { useContext, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { art, post, request, useResource, type Movie } from './api'
import { MaterialContext } from './material'
import { Button } from './ui'
import { Pager, Sheet, useTask } from './workflow'
import { criteriaChange } from './filters'
import { SavedFilters } from './saved-filters'
import { fileSize } from './film-media'

type Collection = {
  id: string
  title: string
  total_count: number
  custom_cover: number | null
}
type CollectionCardData = Collection & {
  kind: 'collection'
  key: string
  hit_count: number
  previews: number[]
  cover_id: number
}
export type LibraryEntry =
  | CollectionCardData
  | (Movie & {
      kind: 'movie'
      key: string
      part_count: number
      version_count: number
    })
export type LibraryResult = {
  items: LibraryEntry[]
  total: number
  movies: number
  snapshot: string
  collection_info?: Collection
}
export function CollectionCard({ entry }: { entry: CollectionCardData }) {
  const { privacy } = useContext(MaterialContext)
  const loc = useLocation()
  const next = criteriaChange(
    new URLSearchParams(loc.search),
    'collection',
    entry.id,
  )
  const images = entry.custom_cover
    ? [entry.custom_cover]
    : entry.previews.slice(0, entry.previews.length >= 4 ? 4 : 2)
  return (
    <Link
      className="filmCard"
      id={'collection-' + entry.id}
      to={'/app/library?' + next}
      state={{ from: loc.pathname + loc.search }}
    >
      <div className="cover collage" data-count={images.length}>
        {!privacy &&
          images.map((id) => (
            <img key={id} src={art(id)} alt="" loading="lazy" />
          ))}
        <small>合集</small>
      </div>
      <strong>{entry.title}</strong>
      <span>
        {entry.hit_count === entry.total_count
          ? '共 ' + entry.total_count + ' 部'
          : '匹配 ' + entry.hit_count + ' / ' + entry.total_count + ' 部'}
      </span>
    </Link>
  )
}
export function CoverPicker({
  info,
  close,
  saved,
}: {
  info: Collection
  close: () => void
  saved: () => void
}) {
  const [offset, page] = useState(0)
  const { privacy } = useContext(MaterialContext)
  const [chosen, choose] = useState(info.custom_cover)
  const data = useResource<{ items: Movie[]; total: number }>(
    '/api/library/query?collection=' +
      encodeURIComponent(info.id) +
      '&limit=12&offset=' +
      offset,
  )
  const job = useTask()
  const dirty = chosen !== info.custom_cover
  return (
    <Sheet
      title="选择合集封面"
      close={close}
      busy={job.busy}
      footer={
        <>
          <Button onPress={() => choose(null)}>恢复自动封面</Button>
          <Button
            className="apply"
            isDisabled={!dirty || job.busy}
            onPress={() =>
              job.run(async () => {
                await post('/api/library/collection-cover', {
                  collection: info.id,
                  video_id: chosen,
                })
                saved()
              })
            }
          >
            保存封面
          </Button>
        </>
      }
    >
      <p>{info.title} · 只影响合集展示</p>
      <div className="coverPreview">
        {[info.custom_cover, chosen].map((id, i) => (
          <div key={i}>
            <strong>{i ? '新封面' : '当前封面'}</strong>
            {id ? (
              <>
                {!privacy && <img src={art(id)} alt="" />}作品 #{id}
              </>
            ) : (
              '自动拼图'
            )}
          </div>
        ))}
      </div>
      {job.error}
      {data.data ? (
        <>
          <div className="pickerGrid">
            {data.data.items.map((v) => (
              <button
                key={v.id}
                type="button"
                aria-pressed={chosen === v.id}
                onClick={() => choose(v.id)}
              >
                {!privacy && <img src={art(v.id)} alt="" />}
                {v.title}
              </button>
            ))}
          </div>
          <Pager
            total={data.data.total}
            offset={offset}
            limit={12}
            onChange={page}
          />
        </>
      ) : (
        data.status
      )}
    </Sheet>
  )
}
export function CoverMode({
  view,
  setView,
}: {
  view: string
  setView: (v: string) => void
}) {
  return (
    <div className="coverMode" role="group" aria-label="封面布局">
      {[
        ['wide', '横版'],
        ['poster', '海报'],
      ].map(([id, label]) => (
        <Button key={id} aria-pressed={view === id} onPress={() => setView(id)}>
          <svg aria-hidden="true" viewBox="0 0 20 20">
            {id === 'wide' ? (
              <rect x="1.5" y="5" width="17" height="10" rx="2" />
            ) : (
              <rect x="4.5" y="2" width="11" height="16" rx="2" />
            )}
          </svg>
          {label}
        </Button>
      ))}
    </div>
  )
}
export function LibraryTools({
  params,
  apply,
  view,
  setView,
  snapshot,
  select,
  close,
}: {
  params: URLSearchParams
  apply: (next: URLSearchParams) => void
  view: string
  setView: (v: string) => void
  snapshot?: string
  select: () => void
  close: () => void
}) {
  const navigate = useNavigate(),
    loc = useLocation(),
    job = useTask()
  function filter(key: string, value: string) {
    close()
    apply(criteriaChange(params, key, value))
  }
  return (
    <Sheet title="片库工具" close={close} busy={job.busy}>
      <h3>快捷入口</h3>
      <div className="choices">
        <Link className="textLink" to="/app/library?mode=favorite">
          我的收藏
        </Link>
        <Link className="textLink" to="/app/library?mode=recent">
          全部续看
        </Link>
        <Link className="textLink" to="/app/library?mode=missing">
          文件缺失
        </Link>
        <Link className="textLink" to="/app/discovery">
          关注与新作
        </Link>
        <Link className="textLink" to="/app/manage/settings">
          设置
        </Link>
      </div>
      <SavedFilters
        params={params}
        open={(query) => {
          close()
          navigate('/app/library?' + query)
        }}
      />
      <h3>显示</h3>
      <CoverMode view={view} setView={setView} />
      {!params.has('collection') && (
        <label className="checkLine">
          <input
            type="checkbox"
            checked={params.get('collections') !== 'off'}
            onChange={(e) =>
              filter('collections', e.target.checked ? '' : 'off')
            }
          />
          按目录归组合集
        </label>
      )}
      <h3>在当前范围查找</h3>
      <div className="choices">
        <Button onPress={() => filter('mode', 'recent')}>继续观看</Button>
        <Button onPress={() => filter('source', 'pending')}>未刮削</Button>
        <Button onPress={() => filter('quality', 'incomplete')}>
          资料缺项
        </Button>
        <Button
          isDisabled={!snapshot || job.busy}
          onPress={() =>
            job.run(async () => {
              const { id } = await request<{ id: number }>(
                '/api/library/random?snapshot=' + encodeURIComponent(snapshot!),
              )
              close()
              navigate('/app/film/' + id, {
                state: { from: loc.pathname + loc.search },
              })
            })
          }
        >
          随机选片
        </Button>
      </div>
      {job.error}
      <h3>库操作</h3>
      <div className="choices">
        {snapshot && (
          <Link
            className="textLink"
            state={{
              from: loc.pathname + loc.search,
              scope: {
                snapshot,
                label:
                  [...params.entries()]
                    .filter(
                      ([key]) => !['offset', 'limit', 'search'].includes(key),
                    )
                    .map(
                      ([key, value]) =>
                        ((
                          ({
                            q: '搜索',
                            mode: '范围',
                            actor: '演员',
                            studio: '厂商',
                            quality: '质量',
                            tags: '标签',
                            source: '来源',
                            facet_name: '类别',
                          }) as Record<string, string>
                        )[key] || key) +
                        ' · ' +
                        value,
                    )
                    .join('，') || '整库可见作品',
              },
            }}
            to="/app/manage/scrape/repair"
          >
            按筛选修复资料
          </Link>
        )}
        <Button isDisabled={!snapshot} onPress={select}>
          选择视频
        </Button>
        {[
          ['', '媒体库与扫描'],
          ['add', '导入影片目录'],
          ['exclude', '排除目录'],
          ['rules', '目录合集规则'],
        ].map(([action, label]) => (
          <Link
            key={label}
            className="textLink"
            state={{ from: loc.pathname + loc.search }}
            to={'/app/manage/libraries' + (action ? '?action=' + action : '')}
          >
            {label}
          </Link>
        ))}
      </div>
    </Sheet>
  )
}

type SelectionResult = {
  items: { id: number; title: string; code: string; part_count: number }[]
  total: number
  files: number
  bytes: number
  offset: number
  limit: number
}
export function SelectionBar({
  snapshot,
  items,
  picked,
  set,
  exit,
  done,
}: {
  snapshot: string
  items: LibraryEntry[]
  picked: Map<string, string>
  set: (v: Map<string, string>) => void
  exit: () => void
  done: (message: string) => void
}) {
  const [review, show] = useState<SelectionResult>()
  const job = useTask()
  const n = items.filter((i) => picked.has(i.key)).length
  const payload = { keys: [...picked.keys()], snapshot }
  function load(offset = 0) {
    job.run(async () =>
      show(
        await post<SelectionResult>('/api/library/selection', {
          ...payload,
          limit: 24,
          offset,
        }),
      ),
    )
  }
  function commit(value: number) {
    job.run(async () => {
      const r = await post<{ movies: number }>(
        '/api/library/selection-favorite',
        { ...payload, value, confirmed: true },
      )
      done(r.movies + ' 部作品已' + (value ? '加入收藏' : '取消收藏'))
    })
  }
  return (
    <>
      <section className="selectBar" aria-label="批量选择">
        <div className="choices">
          <strong>
            本页 {n} · 跨页 {picked.size}
          </strong>
          <Button onPress={exit}>退出选择</Button>
          <Button
            isDisabled={!items.length || picked.size + items.length - n > 500}
            onPress={() => {
              const next = new Map(picked)
              for (const item of items)
                if (n === items.length) next.delete(item.key)
                else next.set(item.key, item.title)
              set(next)
            }}
          >
            {n === items.length && n ? '取消本页' : '全选本页'}
          </Button>
          <Button isDisabled={!picked.size} onPress={() => set(new Map())}>
            清空
          </Button>
          <Button isDisabled={!picked.size || job.busy} onPress={() => load()}>
            核对所选
          </Button>
        </div>
        {!review && job.error}
      </section>
      {review && (
        <Sheet
          title="核对所选"
          close={() => show(undefined)}
          busy={job.busy}
          footer={
            <>
              <Button isDisabled={job.busy} onPress={() => commit(0)}>
                确认取消收藏
              </Button>
              <Button
                className="apply"
                isDisabled={job.busy}
                onPress={() => commit(1)}
              >
                确认加入收藏
              </Button>
            </>
          }
        >
          <strong>
            {picked.size} 张卡片 · {review.total} 部作品
          </strong>
          <p className="hint">
            当前匹配版本共 {review.files} 个文件，{fileSize(review.bytes)}
            。合集仅含命中的作品，收藏作用于作品的全部可见版本，不改原文件。
          </p>
          {job.error}
          <details>
            <summary>修改所选卡片</summary>
            <div className="choices">
              {[...picked].map(([k, title]) => (
                <Button
                  key={k}
                  onPress={() => {
                    const next = new Map(picked)
                    next.delete(k)
                    set(next)
                    show(undefined)
                  }}
                >
                  移除 {title}
                </Button>
              ))}
            </div>
          </details>
          <ol start={review.offset + 1}>
            {review.items.map((item) => (
              <li key={item.id}>
                {item.title} · {item.part_count} 段
              </li>
            ))}
          </ol>
          <Pager {...review} onChange={load} />
        </Sheet>
      )}
    </>
  )
}
