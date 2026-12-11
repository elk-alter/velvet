import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Button } from './ui'
import { post, useResource, type Movie } from './api'
import { MaterialContext } from './material'

type Playable = Pick<Movie, 'id' | 'title' | 'position'> &
  Partial<Pick<Movie, 'part_index' | 'resolution_label'>> & {
    part_no?: number | null
  }
type PlaybackInfo = { state: string; tracks: { id: string; label: string }[] }
type AppleVideo = HTMLVideoElement & {
  webkitPresentationMode?: string
  webkitSetPresentationMode?: (mode: 'picture-in-picture' | 'inline') => void
  webkitSupportsPresentationMode?: (mode: 'picture-in-picture') => boolean
  webkitEnterFullscreen?: () => void
}
export const ResetProgressContext = createContext<(id: number) => void>(
  () => {},
)
export const PlayerContext = createContext<(m: Playable) => void>(() => {})
function leavePip(v: AppleVideo) {
  if (document.pictureInPictureElement === v)
    void document.exitPictureInPicture().catch(() => {})
  else if (v.webkitPresentationMode === 'picture-in-picture')
    v.webkitSetPresentationMode?.('inline')
}
function Session({
  movie,
  mini,
  setMini,
  close,
  save,
}: {
  movie: Playable
  mini: boolean
  setMini: (v: boolean) => void
  close: () => void
  save: (v: HTMLVideoElement) => void
}) {
  const ref = useRef<AppleVideo>(null)
  const info = useResource<PlaybackInfo>('/api/playback-info?id=' + movie.id)
  const [track, select] = useState('')
  const [message, report] = useState('')
  const [state, status] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [pip, setPip] = useState(false)
  const [paused, setPaused] = useState(true)
  const position = useRef(movie.position)
  const canPip =
    pip ||
    !!(
      state === 'ready' &&
      (document.pictureInPictureEnabled ||
        ref.current?.webkitSupportsPresentationMode?.('picture-in-picture'))
    )
  useLayoutEffect(() => {
    const v = ref.current!
    const persist = () => save(v)
    const sync = () =>
      setPip(
        document.pictureInPictureElement === v ||
          v.webkitPresentationMode === 'picture-in-picture',
      )
    const events = [
      'enterpictureinpicture',
      'leavepictureinpicture',
      'webkitpresentationmodechanged',
    ]
    for (const event of events) v.addEventListener(event, sync)
    window.addEventListener('pagehide', persist)
    return () => {
      window.removeEventListener('pagehide', persist)
      for (const event of events) v.removeEventListener(event, sync)
      leavePip(v)
      if (document.fullscreenElement === v)
        void document.exitFullscreen().catch(() => {})
      persist()
      v.pause()
      v.removeAttribute('src')
      v.load()
    }
  }, [])
  useEffect(() => {
    const v = ref.current!
    for (const item of Array.from(v.textTracks))
      item.mode = item.id === track && track ? 'showing' : 'disabled'
  }, [track, info.data, state])
  async function picture() {
    const v = ref.current!
    try {
      report('')
      if (pip) leavePip(v)
      else if (document.pictureInPictureEnabled)
        await v.requestPictureInPicture()
      else v.webkitSetPresentationMode?.('picture-in-picture')
    } catch {
      report('系统暂时无法打开画中画，可使用网页小窗。')
    }
  }
  const part = movie.part_index || movie.part_no
  const title = [
    movie.title,
    movie.resolution_label,
    part ? '第 ' + part + ' 段' : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const tracks = info.data?.tracks || []
  const failure =
    info.data?.state === 'offline'
      ? '文件不在线，请检查媒体目录。'
      : info.data?.state === 'unreadable'
        ? '没有读取文件的权限。'
        : '浏览器无法播放此文件，请检查连接或媒体格式。'
  return (
    <>
      <header>
        <strong title={title}>{title}</strong>
        <div>
          <Button
            onPress={() => {
              leavePip(ref.current!)
              setMini(!mini)
            }}
          >
            {mini ? '还原' : '网页小窗'}
          </Button>
          <Button onPress={close}>关闭</Button>
        </div>
      </header>
      <video
        ref={ref}
        controls
        autoPlay
        playsInline
        disablePictureInPicture={false}
        src={'/media/' + movie.id}
        onError={() => status('failed')}
        onCanPlay={() => status('ready')}
        onWaiting={() => status('loading')}
        onLoadedMetadata={(e) => {
          if (
            position.current > 0 &&
            position.current < e.currentTarget.duration
          )
            e.currentTarget.currentTime = position.current
        }}
        onPlay={() => setPaused(false)}
        onPause={(e) => {
          setPaused(true)
          save(e.currentTarget)
        }}
        onEnded={(e) => save(e.currentTarget)}
        onTimeUpdate={(e) => {
          if (e.currentTarget.currentTime > 0)
            position.current = e.currentTarget.currentTime
        }}
      >
        {tracks.map((t) => (
          <track
            key={t.id}
            id={t.id}
            kind="subtitles"
            label={t.label}
            srcLang="und"
            src={
              '/api/playback-subtitle?id=' +
              movie.id +
              '&track=' +
              encodeURIComponent(t.id)
            }
            onError={() => {
              select('')
              report('无法读取字幕，请重新选择。')
            }}
          />
        ))}
      </video>
      {state === 'loading' && <p role="status">正在加载视频…</p>}
      {state === 'failed' ? (
        <div className="choices">
          <p role="alert">{failure}</p>
          <Button
            onPress={() => {
              status('loading')
              report('')
              info.refresh()
              ref.current!.load()
            }}
          >
            重试播放
          </Button>
        </div>
      ) : mini ? (
        <Button
          onPress={() => {
            const v = ref.current!
            if (v.paused) void v.play().catch(() => report('请还原后重试'))
            else v.pause()
          }}
        >
          {paused ? '继续' : '暂停'}
        </Button>
      ) : (
        <div className="playerTools">
          {canPip && (
            <Button onPress={picture}>
              {pip ? '退出画中画' : '系统画中画'}
            </Button>
          )}
          {(document.fullscreenEnabled ||
            ref.current?.webkitEnterFullscreen) && (
            <Button
              onPress={() => {
                const v = ref.current!
                if (v.requestFullscreen)
                  void v
                    .requestFullscreen()
                    .catch(() => report('请使用视频控制条进入全屏'))
                else v.webkitEnterFullscreen?.()
              }}
            >
              全屏
            </Button>
          )}
          {tracks.length > 0 && (
            <label>
              字幕
              <select
                value={track}
                onChange={(e) => {
                  report('')
                  select(e.target.value)
                }}
              >
                <option value="">关闭字幕</option>
                {tracks.map((t) => (
                  <option value={t.id} key={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!info.data && info.status}
        </div>
      )}
      {message && <p role="alert">{message}</p>}
    </>
  )
}

export function PlayerProvider({
  children,
  readOnly = false,
}: {
  children: ReactNode
  readOnly?: boolean
}) {
  const [movie, setMovie] = useState<Playable>()
  const [mini, setMini] = useState(false)
  const [error, setError] = useState('')
  const last = useRef<{ id: number; position: number } | undefined>(undefined)
  function forget(id: number) {
    if (last.current?.id === id) last.current = undefined
  }
  const { privacy } = useContext(MaterialContext)
  useLayoutEffect(() => {
    if (privacy) setMovie(undefined)
  }, [privacy])
  function open(next: Playable) {
    if (privacy) return
    if (next.id !== movie?.id)
      setMovie(
        last.current?.id === next.id
          ? { ...next, position: last.current.position }
          : next,
      )
    setMini(false)
    setError('')
  }
  function save(v: HTMLVideoElement) {
    if (!movie || v.readyState < 1 || (!v.currentTime && !v.ended)) return
    const tick = { id: movie.id, position: v.ended ? 0 : v.currentTime }
    last.current = tick
    if (readOnly) return
    void post('/api/progress', { ...tick, ended: v.ended }).catch(() =>
      setError('播放进度保存失败'),
    )
  }
  return (
    <PlayerContext.Provider value={open}>
      <ResetProgressContext.Provider value={forget}>
        {children}
      </ResetProgressContext.Provider>
      {movie && !privacy && (
        <section
          aria-label="播放器"
          className={'player ' + (mini ? 'mini' : 'theater')}
        >
          <Session
            key={movie.id}
            movie={movie}
            mini={mini}
            setMini={setMini}
            close={() => setMovie(undefined)}
            save={save}
          />
          {error && <p role="alert">{error}</p>}
        </section>
      )}
    </PlayerContext.Provider>
  )
}
