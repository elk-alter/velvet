import { useBlocker } from 'react-router-dom'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  useSearchParams,
  useLocation,
  useNavigate,
  Link,
} from 'react-router-dom'
import { Button } from './ui'

export function useTask() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const locked = useRef(false)
  async function run(fn: () => Promise<void>) {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请重试')
    } finally {
      locked.current = false
      setBusy(false)
    }
  }
  return {
    busy,
    run,
    error: error ? (
      <p role="alert" className="feedback">
        {error}
      </p>
    ) : null,
  }
}
export function useCriteria() {
  const [params, set] = useSearchParams()
  const loc = useLocation()
  function change(values: Record<string, string>, replace = true) {
    const n = new URLSearchParams(params)
    if (!('offset' in values)) n.delete('offset')
    for (const [key, value] of Object.entries(values))
      value ? n.set(key, value) : n.delete(key)
    set(n, { replace, state: loc.state })
  }
  return { params, change }
}
export function ReturnLink({
  fallback,
  children,
}: {
  fallback: string
  children: ReactNode
}) {
  const loc = useLocation(),
    navigate = useNavigate()
  return loc.state?.from || loc.state?.originFilm ? (
    <Button onPress={() => navigate(-1)}>{children}</Button>
  ) : (
    <Link className="textLink" to={fallback}>
      {children}
    </Link>
  )
}
export function Pager({
  total,
  offset,
  limit,
  onChange,
}: {
  total: number
  offset: number
  limit: number
  onChange: (next: number) => void
}) {
  return total > limit ? (
    <nav aria-label="翻页" className="actions">
      <Button
        isDisabled={offset <= 0}
        onPress={() => onChange(Math.max(0, offset - limit))}
      >
        上一页
      </Button>
      <span>
        {Math.floor(offset / limit) + 1} / {Math.ceil(total / limit)}
      </span>
      <Button
        isDisabled={offset + limit >= total}
        onPress={() => onChange(offset + limit)}
      >
        下一页
      </Button>
    </nav>
  ) : null
}
export function Sheet({
  title,
  close,
  dirty = false,
  busy = false,
  children,
  footer,
}: {
  title: string
  close: () => void
  dirty?: boolean
  busy?: boolean
  children: ReactNode
  footer?: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [requested, setConfirm] = useState(false)
  const blocker = useBlocker(dirty || busy)
  const confirm = requested || (blocker.state === 'blocked' && !busy)
  function stay() {
    blocker.reset?.()
    setConfirm(false)
  }
  function discard() {
    if (blocker.state === 'blocked') blocker.proceed()
    else close()
  }
  const exit = () => {
    if (!busy) dirty ? setConfirm(true) : close()
  }
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      className="browseDialog"
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        if (confirm) stay()
        else exit()
      }}
    >
      <header>
        <h2>{title}</h2>
        <Button isDisabled={busy} onPress={exit}>
          关闭
        </Button>
      </header>
      <div className="dialogBody" hidden={confirm}>
        {children}
      </div>
      {confirm ? (
        <div className="dialogBody">
          <p>放弃尚未保存的修改？</p>
          <div className="choices">
            <Button onPress={stay}>继续编辑</Button>
            <Button onPress={discard}>放弃修改</Button>
          </div>
        </div>
      ) : (
        footer && <footer>{footer}</footer>
      )}
    </dialog>
  )
}
export function PageTitle({
  context,
  title,
  children,
}: {
  context: string
  title: string
  children?: ReactNode
}) {
  return (
    <header className="pageTitle">
      <div>
        <p className="eyebrow">{context}</p>
        <h1>{title}</h1>
      </div>
      <div className="choices">{children}</div>
    </header>
  )
}
