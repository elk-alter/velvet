import { useEffect, useState } from 'react'
import { request } from './api'

declare const __VELVET_VERSION__: string
type Health = {
  ok: boolean
  draining?: boolean
  version: string
  scan?: { running: boolean }
}

export function ServiceStamp({ viewer }: { viewer: boolean }) {
  const [info, set] = useState({ version: __VELVET_VERSION__, label: '连接中' })
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    let controller: AbortController | undefined
    async function check() {
      clearTimeout(timer)
      controller?.abort()
      if (document.hidden) return
      const active = new AbortController()
      controller = active
      const options = {
        cache: 'no-store' as const,
        signal: AbortSignal.any([active.signal, AbortSignal.timeout(5000)]),
      }
      let delay = 30000
      try {
        // Shared viewers can check their own session, never the host catalog.
        const health: Health = viewer
          ? {
              ok:
                (await request<{ role: string }>('/api/lan/whoami', options))
                  .role === 'viewer',
              version: __VELVET_VERSION__,
            }
          : await request<Health>('/api/health', options)
        if (active.signal.aborted) return
        if (!health.ok) throw Error()
        const label = health.draining
          ? '正在停止'
          : health.scan?.running
            ? '扫描中'
            : '在线'
        if (label !== '在线') delay = 5000
        set({ version: health.version || __VELVET_VERSION__, label })
      } catch {
        if (active.signal.aborted) return
        delay = 5000
        set((prev) => ({ ...prev, label: '连接中断' }))
      }
      timer = setTimeout(check, delay)
    }
    void check()
    document.addEventListener('visibilitychange', check)
    window.addEventListener('online', check)
    window.addEventListener('offline', check)
    return () => {
      clearTimeout(timer)
      controller?.abort()
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('online', check)
      window.removeEventListener('offline', check)
    }
  }, [viewer])
  return (
    <footer className="serviceStamp" aria-label="软件信息">
      <span>© Velvet</span>
      <span>v{info.version}</span>
      <span>GPL-3.0</span>
      <span role="status" data-state={info.label}>
        {info.label}
      </span>
    </footer>
  )
}
