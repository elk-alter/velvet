import { useEffect, useState } from 'react'
import { useLoaderData } from 'react-router-dom'
import { Button } from './ui'
export async function request<T>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(url, options)
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || '读取失败，请再试一次')
  return data
}
let session: Promise<{ token: string }> | undefined
export async function post<T>(url: string, data: unknown): Promise<T> {
  const auth = await (session ??= request<{ token: string }>('/api/context').catch(
    (error) => {
      session = undefined
      throw error
    },
  ))
  return request<T>(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Velvet-Token': auth.token,
    },
    body: JSON.stringify(data),
  })
}
type Receipt<T> = { url: string; data?: T; error?: string }
export function usePageResource<T>(url: string, enabled = true) {
  const receipts = useLoaderData() as Receipt<T>[] | null
  return useResource<T>(
    url,
    enabled,
    receipts?.find((item) => item.url === url),
  )
}

export function useResource<T>(
  url: string,
  enabled = true,
  receipt?: Receipt<T>,
) {
  const [result, set] = useState<Receipt<T> | undefined>(receipt)
  const [consumed, consume] = useState(receipt)
  // A new loader receipt belongs to this visit only. Explicit refreshes
  // and retries must never replay it after an edit.
  if (receipt && consumed !== receipt) {
    consume(receipt)
    set(receipt)
  }
  const [revision, retry] = useState(0)
  useEffect(() => {
    if (!enabled || (receipt && result === receipt)) return
    const ctl = new AbortController()
    request<T>(url, { signal: ctl.signal })
      .then((data) => {
        if (!ctl.signal.aborted) set({ url, data })
      })
      .catch((e) => {
        if (!ctl.signal.aborted) set({ url, error: e.message })
      })
    return () => ctl.abort()
  }, [url, revision, enabled, receipt])
  const current = result?.url === url ? result : undefined
  return {
    data: enabled ? current?.data : undefined,
    loading: enabled && !current,
    refresh: () => {
      if (result && result === receipt) set({ ...result })
      retry((n) => n + 1)
    },
    status: current?.error ? (
      <p role="alert">
        {current.error}{' '}
        <Button
          onPress={() => {
            set(undefined)
            retry((n) => n + 1)
          }}
        >
          重试
        </Button>
      </p>
    ) : (
      <p role="status">正在读取…</p>
    ),
  }
}
export type Movie = {
  id: number
  title: string
  code: string
  favorite: number
  watched: number
  position: number
  duration: number
  vr?: boolean | number
  censorship_label?: string
  recognition_conflict?: boolean
  domestic?: boolean
  amateur?: boolean
  needs_update?: boolean | number
  version_count?: number
  part_count?: number
  resolution_label: string
  date: string
  studio: string
  catalog_actors?: string[]
  catalog_series?: string
  path: string
  part_index: number
  movie_key: string
  version_key: string
  size: number
  codec: string
  missing: number
  category_tags: string
  catalog_tags: string[]
  locked_fields: string | string[]
  source: string
  actors: string
  plot: string
  rating: number
  censor_override: string
  domestic_override: number
  amateur_override: number
  source_summary?: {
    series?: string
    directors?: string[]
    score?: number
    score_source?: string
    score_max?: number
  }
}
export type Version = {
  resume_id: number
  resolution_label: string
  size: number
  duration: number
  codec: string
  missing: boolean
  estimated_bitrate: number | null
  version_label: string
  part_count: number
  version_key: string
}
export type MovieDetail = {
  favorite: boolean
  selected: Movie
  versions: { items: Version[]; total: number; limit: number; offset: number }
  default_version_key: string
  revision: string
  parts: { items: Movie[]; total: number; offset: number; limit: number }
  active_version: Version
}
export const art = (id: number) => '/thumb/' + id + '-cover.jpg'
export const duration = (s: number) =>
  s > 0
    ? s < 60
      ? Math.max(1, Math.floor(s)) + ' 秒'
      : Math.round(s / 60) + ' 分钟'
    : ''
export function libraryUrl(key: string, value: string) {
  return '/app/library?' + new URLSearchParams({ [key]: value }).toString()
}
