import { Suspense, useContext, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { request, type Movie } from './api'
import { MaterialContext, SearchSurface } from './material'
import { Button } from './ui'

// The fixed toolbar sits directly above scrolling posters. Keep the kit's
// search motion and refraction, with a shorter shadow than the floating field.
const toolbarOptics = { shadow: 0.22, shadowSoftness: 0.85, shadowOffset: 0.35 }

type SuggestionKind = 'actor' | 'studio' | 'series'
type Suggestions = Record<SuggestionKind, { name: string; movie_count: number }[]>

// The control supplies one signal for all layers of a query. Let Enter and
// subsequent keystrokes cancel the whole group before it reaches the server.
function scheduleSuggestions(parent: AbortSignal) {
  const controller = new AbortController()
  const signal = AbortSignal.any([parent, controller.signal])
  const ready = new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, 180)
    signal.addEventListener('abort', () => {
      window.clearTimeout(timer)
      resolve()
    }, { once: true })
  })
  let names: Promise<Suggestions> | undefined
  return {
    parent,
    signal,
    ready,
    cancel: () => controller.abort(),
    names(query: string) {
      return (names ??= request<Suggestions>(
        '/api/library/suggestions?' + new URLSearchParams({ q: query.trim() }),
        { signal },
      ))
    },
  }
}

type SearchProps = {
  floating: boolean
  onDismiss?: () => void
}

function SearchField({ floating, onDismiss }: SearchProps) {
  const loc = useLocation()
  const navigate = useNavigate()
  const params = new URLSearchParams(
    loc.pathname === '/app/library' ? loc.search : '',
  )
  params.delete('search')
  params.delete('offset')
  function onSubmit(query: string) {
    pending.current?.cancel()
    if (query) params.set('q', query)
    else params.delete('q')
    navigate({ pathname: '/app/library', search: params.toString() })
  }
  const container = useRef<HTMLDivElement>(null)
  const keyboardSelection = useRef(false)
  const pending = useRef<ReturnType<typeof scheduleSuggestions> | null>(null)
  function suggestions(parent: AbortSignal) {
    if (pending.current?.parent !== parent) {
      pending.current?.cancel()
      pending.current = scheduleSuggestions(parent)
    }
    return pending.current
  }
  function names(kind: SuggestionKind) {
    return async (query: string, parent: AbortSignal) => {
      const group = suggestions(parent)
      await group.ready
      if (group.signal.aborted) return []
      try {
        const data = await group.names(query)
        return data[kind].map((item) => ({
          value: item.name,
          label: item.name,
          description: item.movie_count + ' 部作品',
        }))
      } catch {
        if (!group.signal.aborted) setFailure(true)
        return []
      }
    }
  }
  const [failure, setFailure] = useState(false)
  const [reset, setReset] = useState(0)
  const { mode } = useContext(MaterialContext)
  useLayoutEffect(() => {
    if (floating)
      container.current?.querySelector('input')?.focus({ preventScroll: true })
  }, [floating, mode])

  useLayoutEffect(() => {
    const field = container.current?.querySelector('input')
    if (!field || floating) return
    if (mode !== 'full') field.value = params.get('q') || ''
    if (document.activeElement === field) field.blur()
    keyboardSelection.current = false
    pending.current?.cancel()
    pending.current = null
  }, [loc.key])

  const facetLayer = (
    kind: 'studio' | 'series',
    label: string,
    path: string,
  ) => ({
    value: kind,
    label,
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d={path} />
      </svg>
    ),
    search: names(kind),
  })
  const layers = [
    {
      value: 'film',
      label: '影片',
      icon: (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="3" />
          <path d="m10 9 5 3-5 3z" />
        </svg>
      ),
      async search(query: string, parent: AbortSignal) {
        const { ready, signal } = suggestions(parent)
        await ready
        if (signal.aborted) return []
        const filters = new URLSearchParams(params)
        filters.set('q', query.trim())
        filters.set('limit', '5')
        filters.set('collections', 'off')
        try {
          const { items } = await request<{ items: Movie[] }>(
            '/api/library/query?' + filters,
            { signal },
          )
          return items.map((movie) => ({
            value: String(movie.id),
            label: movie.title,
            description: movie.code,
          }))
        } catch {
          if (!signal.aborted) setFailure(true)
          return []
        }
      },
    },
    {
      value: 'actor',
      label: '演员',
      icon: (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="7" r="4" />
          <path d="M4 21a8 8 0 0 1 16 0" />
        </svg>
      ),
      search: names('actor'),
    },
    facetLayer(
      'studio',
      '厂商',
      'M3 21h18M5 21V5l10-2v18m0-12h5v12M9 8h2m-2 4h2m-2 4h2',
    ),
    facetLayer('series', '系列', 'M3 9h18v12H3zM5 6h14M8 3h8'),
  ]

  return (
    <div
      ref={container}
      className="librarySearch"
      role="search"
      onBlur={(event) => {
        if (
          !event.currentTarget.contains(event.relatedTarget) &&
          event.currentTarget.querySelector('[data-state="open"]')
        ) {
          keyboardSelection.current = false
          setReset((n) => n + 1)
        }
      }}
      onKeyDownCapture={(e) => {
        if (!(e.target instanceof HTMLInputElement)) return
        if (e.nativeEvent.isComposing || e.keyCode === 229) {
          if (e.key === 'Enter') e.stopPropagation()
          return
        }
        if (
          (e.key === 'ArrowDown' || e.key === 'ArrowUp') &&
          e.target.getAttribute('aria-expanded') === 'true'
        )
          keyboardSelection.current = true
        if (e.key === 'Enter' && !keyboardSelection.current) {
          e.preventDefault()
          e.stopPropagation()
          onSubmit(e.target.value.trim())
        }
      }}
    >
      {mode === 'full' ? (
        <SearchSurface
          arrive={floating}
          optics={floating ? undefined : toolbarOptics}
          key={reset}
          className="w-full max-w-md"
          placeholder={params.get('q') || '片名、编号或演员'}
          label="搜索影片"
          limit={3}
          layers={layers}
          empty={
            failure ? '暂时无法加载，请重新搜索' : '没有符合条件的作品或演员'
          }
          onQueryChange={() => {
            keyboardSelection.current = false
            setFailure(false)
          }}
          onAction={(item, layer) =>
            layer.value === 'film'
              ? navigate('/app/film/' + item.value, {
                  state: { from: loc.pathname + loc.search },
                })
              : layer.value === 'actor'
                ? navigate('/app/actors/' + encodeURIComponent(item.value), {
                    state: { from: loc.pathname + loc.search },
                  })
                : navigate(
                    '/app/library?' +
                      new URLSearchParams({
                        facet_kind: layer.value,
                        facet_name: item.value,
                      }),
                  )
          }
        />
      ) : (
        <input
          type="search"
          aria-label="搜索影片"
          placeholder="片名、编号或演员"
          defaultValue={params.get('q') || ''}
        />
      )}
      {floating && (
        <Button aria-label="关闭搜索" onPress={onDismiss}>
          取消
        </Button>
      )}
    </div>
  )
}

export function LibrarySearch(props: SearchProps) {
  return (
    <Suspense fallback={<div className="librarySearch" aria-busy="true" />}>
      <SearchField {...props} />
    </Suspense>
  )
}
