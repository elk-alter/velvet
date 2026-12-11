import { useEffect, useRef, useState, useLayoutEffect } from 'react'
import { Button } from './ui'
import { Sheet, useTask } from './workflow'
import { post } from './api'

export function PortraitEditor({
  name,
  revision,
  close,
  refresh,
}: {
  name: string
  revision: string
  close: () => void
  refresh: () => void
}) {
  const [photo, setPhoto] = useState<HTMLImageElement>()
  const [invalid, setInvalid] = useState('')
  const [crop, setCrop] = useState([1, 50, 50])
  const ticket = useRef(0),
    canvas = useRef<HTMLCanvasElement>(null)
  const job = useTask()
  useEffect(
    () => () => {
      ticket.current++
    },
    [],
  )
  async function load(file?: File) {
    const seq = ++ticket.current
    setPhoto(undefined)
    setInvalid('')
    if (!file) return
    if (
      !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
      file.size > 20 * 1024 * 1024
    ) {
      setInvalid('请选择 20 MB 以内的 JPEG、PNG 或 WebP 图片')
      return
    }
    const url = URL.createObjectURL(file)
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      if (ticket.current === seq) {
        setCrop([1, 50, 50])
        setPhoto(img)
      }
    } catch {
      if (ticket.current === seq) setInvalid('无法读取图片，请重新选择')
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  useLayoutEffect(() => {
    const c = canvas.current
    if (!photo || !c) return
    const ctx = c.getContext('2d', { willReadFrequently: true })!
    const scale =
      Math.max(c.width / photo.naturalWidth, c.height / photo.naturalHeight) *
      crop[0]
    const width = c.width / scale,
      height = c.height / scale
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.drawImage(
      photo,
      ((photo.naturalWidth - width) * crop[1]) / 100,
      ((photo.naturalHeight - height) * crop[2]) / 100,
      width,
      height,
      0,
      0,
      c.width,
      c.height,
    )
  }, [photo, crop])
  function save(reset: boolean) {
    job.run(async () => {
      let pixels: string | null = null
      if (!reset) {
        const c = canvas.current!
        const bytes = c
          .getContext('2d')!
          .getImageData(0, 0, c.width, c.height).data
        let data = ''
        for (let i = 0; i < bytes.length; i += 8192)
          data += String.fromCharCode(...bytes.subarray(i, i + 8192))
        pixels = btoa(data)
      }
      await post('/api/actor-portrait', { name, expected: revision, pixels })
      refresh()
      close()
    })
  }
  return (
    <Sheet
      title="编辑头像"
      dirty={!!photo}
      busy={job.busy}
      close={close}
      footer={
        <>
          {revision && (
            <Button isDisabled={job.busy} onPress={() => save(true)}>
              恢复自动头像
            </Button>
          )}
          <Button
            isDisabled={job.busy}
            onPress={() => (photo ? setPhoto(undefined) : close())}
          >
            {photo ? '取消裁剪' : '取消'}
          </Button>
          <Button
            className="apply"
            isDisabled={!photo || job.busy}
            onPress={() => save(false)}
          >
            保存头像
          </Button>
        </>
      }
    >
      <p className="hint">为 {name} 选择本地图片。仅保存裁剪后的头像。</p>
      <label>
        选择本地图片
        <input
          disabled={job.busy}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={(e) => load(e.target.files?.[0])}
        />
      </label>
      {invalid && <p role="alert">{invalid}</p>}
      {job.error}
      {photo && (
        <>
          <canvas
            ref={canvas}
            width={192}
            height={240}
            className="cropPreview"
            aria-label="头像预览"
          />
          {['缩放', '水平位置', '垂直位置'].map((label, i) => (
            <label key={label}>
              {label}
              <input
                disabled={job.busy}
                type="range"
                min={i ? 0 : 1}
                max={i ? 100 : 4}
                step={i ? 1 : 0.05}
                value={crop[i]}
                onChange={(e) =>
                  setCrop(
                    crop.map((n, j) => (j === i ? Number(e.target.value) : n)),
                  )
                }
              />
            </label>
          ))}
          <Button onPress={() => setCrop([1, 50, 50])}>重置裁剪</Button>
        </>
      )}
    </Sheet>
  )
}
