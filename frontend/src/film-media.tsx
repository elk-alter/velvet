import { useContext, useEffect, useState } from 'react'
import { MaterialContext } from './material'
import {
  useResource,
  post,
  type MovieDetail,
  type Version,
  duration,
} from './api'
import { Button } from './ui'
import { Sheet, useTask } from './workflow'
type Picture = { url: string; label: string; kind: string }
type Manifest = {
  items: Picture[]
  pending: number
  failed: number
  stills: number
  screenshots: number
}
export function Gallery({ id }: { id: number }) {
  const { privacy } = useContext(MaterialContext)
  const gallery = useResource<Manifest>('/api/video-artwork/' + id)
  const task = useTask()
  const [index, setIndex] = useState<number>()
  const [zoom, setZoom] = useState(false)
  const [broken, setBroken] = useState(false)
  const [retry, setRetry] = useState(0)
  const data = gallery.data
  const items = data?.items || []
  const current = !privacy && index !== undefined ? items[index] : undefined
  function move(shift: number) {
    setZoom(false)
    setIndex(((index ?? 0) + shift + items.length) % items.length)
  }
  useEffect(() => {
    if (privacy || !data?.pending) return
    const timer = setTimeout(gallery.refresh, 1000)
    return () => clearTimeout(timer)
  }, [data, privacy])
  useEffect(() => {
    if (!current) return
    const arrows = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault()
        move(event.key === 'ArrowLeft' ? -1 : 1)
      }
    }
    window.addEventListener('keydown', arrows)
    return () => window.removeEventListener('keydown', arrows)
  }, [current])
  if (!data) return <section>{gallery.status}</section>
  if (!items.length && !data.failed && !data.pending) return null
  return (
    <section className="filmSection">
      <h2>剧照与预览</h2>
      <p className="hint">
        剧照 {data.stills} · 本地截图 {data.screenshots}
        {data.pending ? ' · 正在获取 ' + data.pending + ' 张' : ''}
      </p>
      <div className="stillRail">
        {items.map((item, i) => (
          <button
            type="button"
            key={item.url}
            disabled={privacy}
            aria-label={item.label}
            onClick={() => {
              setIndex(i)
              setZoom(false)
            }}
          >
            {privacy ? (
              <span className="hiddenStill" aria-hidden="true" />
            ) : (
              <img
                loading="lazy"
                alt=""
                src={item.url + '?retry=' + retry}
                onError={() => setBroken(true)}
              />
            )}
            <span>{item.label}</span>
          </button>
        ))}
      </div>
      {!!data.failed && (
        <div className="actions">
          {data.failed} 张剧照加载失败
          <Button
            isDisabled={privacy || task.busy}
            onPress={() =>
              task.run(async () => {
                await post('/api/artwork-retry', { id, failed_only: true })
                gallery.refresh()
              })
            }
          >
            重试失败图片
          </Button>
        </div>
      )}
      {broken && (
        <Button
          isDisabled={privacy}
          onPress={() => {
            setBroken(false)
            setRetry((n) => n + 1)
            gallery.refresh()
          }}
        >
          重新加载图片
        </Button>
      )}
      {task.error}
      {current && (
        <Sheet
          title="查看大图"
          close={() => setIndex(undefined)}
          footer={
            <>
              <Button onPress={() => setZoom(!zoom)}>
                {zoom ? '适应窗口' : '放大'}
              </Button>
              {items.length > 1 && (
                <>
                  <Button onPress={() => move(-1)}>上一张</Button>
                  <Button onPress={() => move(1)}>下一张</Button>
                </>
              )}
            </>
          }
        >
          <p className="hint">
            {current.label} · {Number(index) + 1} / {items.length}
          </p>
          <div className={'lightbox' + (zoom ? ' zoom' : '')} key={current.url}>
            <img alt={current.label} src={current.url + '?retry=' + retry} />
          </div>
        </Sheet>
      )}
    </section>
  )
}
export const fileSize = (size: number) =>
  size > 0
    ? size >= 1073741824
      ? (size / 1073741824).toFixed(2) + ' GB'
      : (size / 1048576).toFixed(1) + ' MB'
    : '体积未知'
type Evidence = Version & {
  representative_path: string
  parts_evidence: {
    gaps: number[]
    gap_count: number
    offline: number
    subtitle_formats: string[]
  }
  quality_evidence: { label: string; parts: number }[]
  checks: { passed: number; errors: number; probe_errors: number }
}
export function Comparison({
  detail,
  select,
}: {
  detail: MovieDetail
  select: (id: number) => void
}) {
  const result = useResource<{ versions: Evidence[] }>(
    '/api/library/detail?' +
      new URLSearchParams({
        id: String(detail.selected.id),
        exact: '1',
        compare: '1',
        version_offset: String(detail.versions.offset),
        revision: detail.revision,
      }),
  )
  if (!result.data) return result.status
  return (
    <div className="versionGrid">
      {result.data.versions.map((v) => (
        <article className="versionCard record" key={v.version_key}>
          <h3>
            {v.resolution_label}
            {v.version_key === detail.default_version_key ? ' · 默认' : ''}
          </h3>
          <p>
            {[v.codec || '编码未知', fileSize(v.size), duration(v.duration)]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <p>
            {v.part_count} 段 ·{' '}
            {v.parts_evidence.subtitle_formats.join('、') || '未发现字幕'}
          </p>
          {v.estimated_bitrate && (
            <p>估算码率 {(v.estimated_bitrate / 1000000).toFixed(2)} Mbps</p>
          )}
          {!!v.parts_evidence.gap_count && (
            <p>缺少 {v.parts_evidence.gap_count} 段</p>
          )}
          {!!v.parts_evidence.offline && (
            <p>{v.parts_evidence.offline} 个文件离线</p>
          )}
          {v.quality_evidence.map((q, i) => (
            <p key={i}>
              {q.label} · {q.parts} 段
            </p>
          ))}
          <details>
            <summary>代表文件</summary>
            <p>{v.representative_path}</p>
          </details>
          <Button
            isDisabled={v.version_key === detail.active_version.version_key}
            onPress={() => select(v.resume_id)}
          >
            {v.version_key === detail.active_version.version_key
              ? '当前版本'
              : '切换到此版本'}
          </Button>
        </article>
      ))}
    </div>
  )
}
