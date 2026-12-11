import { useContext, useEffect, useState, useRef } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { access } from './access'
import { duration, request, useResource } from './api'
import { PlayerContext } from './player'
import { MaterialContext } from './material'
import { Button } from './ui'
import {
  PageTitle,
  Pager,
  ReturnLink,
  Sheet,
  useCriteria,
  useTask,
} from './workflow'

type Item = {
  id: number
  title: string
  code: string
  resolution: string
  part: number
  duration: number
  missing: boolean
  poster: string
  actors: string[]
  tags: string[]
}
const base = '/app/shared'
function Poster({ item }: { item: Item }) {
  const { privacy } = useContext(MaterialContext)
  const [broken, fail] = useState(false)
  return (
    <div className="cover sharedCover">
      {!privacy &&
        (broken ? (
          <svg viewBox="0 0 24 24" aria-label="暂无封面">
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M3 9h18M3 15h18M8 4v5m8-5v5M8 15v5m8-5v5" />
          </svg>
        ) : (
          <img
            loading="lazy"
            src={item.poster}
            onError={() => fail(true)}
            alt=""
          />
        ))}
    </div>
  )
}
export function Shared() {
  const { params, change } = useCriteria(),
    loc = useLocation()
  const q = params.get('q') || ''
  const [search, set] = useState(q)
  useEffect(() => set(q), [q])
  const { data, status } = useResource<{
    total: number
    items: Item[]
    limit: number
    offset: number
  }>(
    '/api/viewer/catalog?' +
      new URLSearchParams({ q, offset: params.get('offset') || '0' }),
  )
  return (
    <section className="sheet">
      <PageTitle title="共享片库" context="只读观看">
        {data && <span>{data.total} 部作品</span>}
      </PageTitle>
      <form
        className="toolLine"
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          change({ q: search.trim() }, false)
        }}
      >
        <input
          type="search"
          aria-label="搜索共享片库"
          placeholder="片名、编号或演员"
          value={search}
          maxLength={200}
          onChange={(e) => set(e.target.value)}
        />
        <Button type="submit">搜索</Button>
        {q && <Button onPress={() => change({ q: '' })}>清空</Button>}
      </form>
      {!data ? (
        status
      ) : (
        <>
          {!data.items.length && (
            <p>{q ? '没有符合条件的作品。' : '当前没有可观看的作品。'}</p>
          )}
          <div className="movieGrid">
            {data.items.map((m) => (
              <Link
                className="filmCard"
                id={'shared-' + m.id}
                key={m.id}
                aria-label={'查看作品详情 ' + m.title}
                to={base + '/' + m.id}
                state={{ from: loc.pathname + loc.search }}
              >
                <Poster item={m} />
                <strong>{m.title}</strong>
                <p className="hint">
                  {[
                    m.code,
                    m.resolution,
                    m.missing ? '离线' : duration(m.duration),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </Link>
            ))}
          </div>
          <Pager
            total={data.total}
            offset={data.offset}
            limit={data.limit}
            onChange={(n) => change({ offset: String(n) }, false)}
          />
        </>
      )}
    </section>
  )
}
export function SharedFilm() {
  const { id } = useParams(),
    { params, change } = useCriteria()
  const state = useResource<{ selected: Item; versions: { parts: Item[] }[] }>(
    '/api/viewer/detail/' + encodeURIComponent(id || ''),
  )
  const play = useContext(PlayerContext),
    { privacy } = useContext(MaterialContext)
  const files =
    state.data?.versions.flatMap((v, i) =>
      v.parts.map((m) => ({ ...m, version: i + 1 })),
    ) || []
  const file =
    files.find((m) => m.id === Number(params.get('file'))) ??
    files.find((m) => m.id === state.data?.selected.id) ??
    files[0]
  return (
    <section className="sheet workPage">
      <PageTitle title={file?.title || '作品详情'} context="共享片库">
        <ReturnLink fallback={base}>返回共享片库</ReturnLink>
      </PageTitle>
      {!file ? (
        state.status
      ) : (
        <div className="sharedDetail">
          <Poster key={file.id} item={file} />
          <div>
            <p>
              {[file.code, file.resolution, duration(file.duration)]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {!!file.actors.length && <p>{file.actors.join('、')}</p>}
            <p className="hint">
              当前文件 · 版本 {file.version} · 第 {file.part || 1} 段
            </p>
            {files.length > 1 && (
              <div className="choices">
                {files.map((f) => (
                  <Button
                    key={f.id}
                    aria-pressed={file.id === f.id}
                    onPress={() => change({ file: String(f.id) })}
                  >
                    版本 {f.version} · 第 {f.part || 1} 段 {f.resolution}{' '}
                    {f.missing ? '离线' : ''}
                  </Button>
                ))}
              </div>
            )}
            {file.missing ? (
              <p>此文件已离线，请选择其他文件。</p>
            ) : (
              <div className="toolLine">
                <Button
                  className="apply"
                  isDisabled={privacy}
                  onPress={() =>
                    play({
                      ...file,
                      position: 0,
                      resolution_label: file.resolution,
                      part_no: file.part,
                    })
                  }
                >
                  浏览器播放
                </Button>
                <PlayerChoices key={file.id} id={file.id} />
              </div>
            )}
            <p className="hint">{file.tags.join(' · ')}</p>
          </div>
        </div>
      )}
    </section>
  )
}
export function PlayerChoices({ id }: { id: number }) {
  const [open, show] = useState(false)
  const { privacy } = useContext(MaterialContext)
  return (
    <>
      <a
        className="textLink"
        role="link"
        aria-disabled={privacy}
        title={privacy ? '退出隐私模式后可用' : undefined}
        href={privacy ? undefined : '/app/headset?id=' + id}
      >
        头显观影
      </a>
      {access && (
        <Button isDisabled={privacy} onPress={() => show(true)}>
          用手机播放器打开
        </Button>
      )}
      {open && !privacy && <External id={id} close={() => show(false)} />}
    </>
  )
}
function External({ id, close }: { id: number; close: () => void }) {
  const [link, set] = useState(''),
    [notice, report] = useState('')
  const task = useTask()
  async function ticket() {
    const r = await request<{ url: string }>('/api/lan/player', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    })
    const u = new URL(r.url)
    if (
      u.origin !== location.origin ||
      u.protocol !== 'https:' ||
      !u.pathname.startsWith('/stream/' + id + '.')
    )
      throw Error('播放地址无效')
    set(u.href)
  }
  return (
    <Sheet title="手机播放器" close={close} busy={task.busy}>
      <p>
        需要已安装相应播放器。临时地址只适用于当前设备，请勿分享。无法调起时可关闭此窗口，使用浏览器播放。
      </p>
      {!link ? (
        <Button isDisabled={task.busy} onPress={() => task.run(ticket)}>
          生成临时播放地址
        </Button>
      ) : (
        <div className="choices">
          <a className="textLink" href={'nplayer-' + link}>
            nPlayer
          </a>
          <a
            className="textLink"
            href={
              'infuse://x-callback-url/play?url=' + encodeURIComponent(link)
            }
          >
            Infuse
          </a>
          <a
            className="textLink"
            href={
              'vlc-x-callback://x-callback-url/stream?url=' +
              encodeURIComponent(link)
            }
          >
            VLC
          </a>
          <Button
            onPress={() =>
              task.run(async () => {
                await navigator.clipboard.writeText(link)
                report('已复制临时地址')
              })
            }
          >
            复制播放地址
          </Button>
        </div>
      )}
      {task.error}
      <p role="status">{notice}</p>
    </Sheet>
  )
}

export function Headset() {
  const video = useRef<HTMLVideoElement>(null)
  const [privacy] = useState(
    () => localStorage.getItem('velvet.platform.privacy') === 'yes',
  )
  const home = access === 'viewer' ? base : '/app/library'
  useEffect(() => {
    if (privacy) return
    const v = video.current!
    const script = document.createElement('script')
    script.src = '/assets/headset.js'
    script.onerror = () => {
      const el = document.getElementById('status')
      if (el) el.textContent = '头显控件加载失败，请刷新重试。'
    }
    // Some OpenXR runtimes never settle the initial capability probe.
    const waiting = document.getElementById('status')!
    const initial = waiting.textContent
    const timeout = setTimeout(() => {
      if (waiting.textContent === initial) {
        waiting.textContent = '沉浸播放检测超时，请使用全屏播放。'
        const enter = document.getElementById(
          'immersive',
        ) as HTMLButtonElement | null
        if (enter) enter.disabled = true
      }
    }, 2500)
    document.body.append(script)
    return () => {
      clearTimeout(timeout)
      script.remove()
      v.pause()
      v.removeAttribute('src')
      v.load()
    }
  }, [privacy])
  return (
    <div className="shell">
      <main className="sessionPage">
        <section className="sheet workPage headsetPage">
          <h1>头显观影</h1>
          {privacy ? (
            <p>请返回片库退出隐私模式后再播放。</p>
          ) : (
            <>
              <video
                ref={video}
                controls
                playsInline
                preload="metadata"
                aria-label="视频"
              />
              <div className="toolLine">
                <label>
                  画面格式{' '}
                  <select id="format">
                    {[
                      [0, '平面'],
                      [13, '180° 左右'],
                      [11, '180° 上下'],
                      [10, '180° 单眼'],
                      [5, '360° 左右'],
                      [3, '360° 上下'],
                      [2, '360° 单眼'],
                    ].map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="button" id="immersive" disabled>
                  进入 VR
                </button>
                <button className="button" id="fullscreen">
                  全屏播放
                </button>
              </div>
              <p id="status" role="status">
                正在检查头显的沉浸播放能力…
              </p>
              <details>
                <summary>画面格式与操作说明</summary>
                <p>
                  按照片源选择平面、180° 或
                  360°。左右、上下分别对应双眼画面排列。沉浸模式中可用扳机暂停或继续，握键退出。
                </p>
              </details>
            </>
          )}
          <a id="back" className="textLink" href={home}>
            返回片库
          </a>
        </section>
      </main>
    </div>
  )
}
