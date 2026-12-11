import { useContext, useEffect, useRef } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { art, post, usePageResource } from './api'
import { CategoryPicker, MaterialContext } from './material'
import { Button } from './ui'
import { Pager, PageTitle, useCriteria, useTask } from './workflow'
import { FollowAction, useFollows } from './discovery'
const labels: Record<string, string> = {
  studio: '厂商',
  series: '系列',
  tags: '题材',
  director: '导演',
  user_tags: '我的标签',
  technical: '媒体属性',
}
const empty: Record<string, string> = {
  studio: '还没有厂商资料',
  series: '还没有系列资料',
  tags: '题材来自影片的类别标签和已匹配的资料。',
  director: '还没有导演资料',
  user_tags: '还没有自定义标签。在影片详情的编辑资料中添加标签。',
  technical:
    '暂无可浏览的媒体属性。扫描文件后，可按已有的画质、格式等自动标签浏览。',
}
type Facet = {
  name: string
  kind: string
  cover_id: number
  movie_count: number
  favorite: number
}
export function Categories() {
  const { params, change } = useCriteria(),
    loc = useLocation()
  const { privacy } = useContext(MaterialContext)
  const type = params.get('kind') || 'studio'
  const kind = Object.hasOwn(labels, type) ? type : 'studio'
  const query = params.get('q') || '',
    starred = params.has('favorite')
  const result = usePageResource<{ items: Facet[] }>('/api/categories')
  const settings = useFollows(),
    task = useTask()
  const items = result.data?.items
    .filter(
      (i) =>
        i.kind === kind &&
        (!starred || i.favorite) &&
        i.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
    )
    .sort(
      (a, b) =>
        b.favorite - a.favorite ||
        b.movie_count - a.movie_count ||
        a.name.localeCompare(b.name, 'zh-CN'),
    )
  const offset = Math.min(
    Math.max(0, Number(params.get('offset')) || 0),
    Math.max(0, Math.floor(((items?.length || 1) - 1) / 24) * 24),
  )
  const picker = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = picker.current!
    function reveal() {
      const item = el.querySelector<HTMLElement>(
        '[aria-checked=true],[aria-pressed=true]',
      )
      if (item)
        el.scrollLeft = Math.max(
          0,
          item.getBoundingClientRect().left -
            el.getBoundingClientRect().left +
            el.scrollLeft -
            el.clientWidth / 2 +
            item.offsetWidth / 2,
        )
    }
    reveal()
    const observer = new MutationObserver(reveal)
    observer.observe(el, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [kind])
  return (
    <section className="sheet directory">
      <PageTitle context="浏览片库" title="分类">
        <Link
          to="/app/manage/settings/tags"
          state={{ from: loc.pathname + loc.search }}
          className="textLink"
        >
          分类规则
        </Link>
      </PageTitle>
      <div ref={picker} className="categoryStrip">
        <CategoryPicker
          value={kind}
          onChange={(k) => change({ kind: k, q: '', favorite: '' }, false)}
        />
      </div>
      <div className="toolLine">
        <input
          aria-label="搜索分类"
          type="search"
          value={query}
          placeholder={'搜索' + labels[kind]}
          onChange={(e) => change({ q: e.target.value })}
        />
        <Button
          aria-pressed={starred}
          onPress={() => change({ favorite: starred ? '' : '1' })}
        >
          {starred ? '取消仅收藏' : '仅收藏'}
        </Button>
      </div>
      {task.error}
      {items ? (
        <>
          {items.length ? (
            <div className="facetGrid">
              {items.slice(offset, offset + 24).map((i) => (
                <article className="facetItem" key={kind + i.name}>
                  <Link
                    className="facet"
                    id={'facet-' + kind + '-' + i.name}
                    state={{ from: loc.pathname + loc.search }}
                    to={
                      '/app/library?' +
                      new URLSearchParams({
                        facet_kind: kind,
                        facet_name: i.name,
                      })
                    }
                  >
                    {i.cover_id && !privacy ? (
                      <img alt="" src={art(i.cover_id)} loading="lazy" />
                    ) : (
                      <div className="blankCover" />
                    )}
                    <strong>{i.name}</strong>
                    <span>{i.movie_count} 部作品 →</span>
                  </Link>
                  <div className="choices">
                    <Button
                      aria-label={(i.favorite ? '取消收藏' : '收藏') + i.name}
                      aria-pressed={!!i.favorite}
                      isDisabled={task.busy}
                      onPress={() =>
                        task.run(async () => {
                          await post('/api/category-favorite', {
                            kind,
                            name: i.name,
                            favorite: i.favorite ? 0 : 1,
                          })
                          result.refresh()
                        })
                      }
                    >
                      {i.favorite ? '♥' : '♡'}
                    </Button>
                    {kind === 'series' && (
                      <FollowAction
                        name={i.name}
                        kind="series"
                        settings={settings}
                      />
                    )}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="record">
              <p>
                {query
                  ? '找不到符合条件的' + labels[kind]
                  : starred
                    ? '还没有收藏的' + labels[kind]
                    : empty[kind]}
              </p>
              {query ? (
                <Button onPress={() => change({ q: '' })}>清除搜索</Button>
              ) : (
                !starred &&
                kind === 'user_tags' && (
                  <Link className="textLink" to="/app/library?collections=off">
                    为影片加标签
                  </Link>
                )
              )}
            </div>
          )}
          <Pager
            total={items.length}
            offset={offset}
            limit={24}
            onChange={(n) => change({ offset: String(n) }, false)}
          />
        </>
      ) : (
        result.status
      )}
    </section>
  )
}
