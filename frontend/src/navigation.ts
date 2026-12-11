import { useLayoutEffect, useRef, type RefObject } from 'react'
import { useLocation, type LoaderFunctionArgs } from 'react-router-dom'
import { request } from './api'

export const recentUrl =
  '/api/library/query?mode=recent&collections=off&limit=12'
export function listUrl(params: URLSearchParams, snapshot = '') {
  const values = new URLSearchParams(params)
  values.delete('search')
  values.set('limit', '24')
  if (values.get('mode') === 'recent') values.set('collections', 'off')
  if (snapshot) values.set('snapshot', snapshot)
  return '/api/library/query?' + values
}
export function detailUrl(params: URLSearchParams, id = '') {
  return (
    '/api/library/detail?id=' +
    encodeURIComponent(params.get('version') || id) +
    '&exact=1&version_offset=' +
    encodeURIComponent(params.get('version_offset') || '0') +
    (params.has('part_offset')
      ? '&part_offset=' + encodeURIComponent(params.get('part_offset')!)
      : '')
  )
}

export function actorFilmsUrl(actor: string, params: URLSearchParams) {
  return (
    '/api/library/query?' +
    new URLSearchParams({
      actor,
      collections: 'off',
      q: params.get('q') || '',
      offset: String(Number(params.get('offset')) || 0),
      limit: '24',
    })
  )
}
export function preparePerson(args: LoaderFunctionArgs) {
  return preparePage(
    '/api/actors',
    actorFilmsUrl(
      args.params.name || '',
      new URL(args.request.url).searchParams,
    ),
  )(args)
}

// Each navigation owns its reads. The router keeps the last committed outlet
// visible until the next one is ready and aborts superseded navigations.
export function preparePage(...urls: string[]) {
  return async ({ request: navigation }: LoaderFunctionArgs) => {
    const signal = navigation.signal
    return Promise.all(
      urls.map(async (url) => {
        try {
          return { url, data: await request(url, { signal }) }
        } catch (error) {
          if (signal.aborted) throw error
          return { url, error: (error as Error).message }
        }
      }),
    )
  }
}
export function prepareLibrary(args: LoaderFunctionArgs) {
  const params = new URL(args.request.url).searchParams
  return preparePage(listUrl(params), ...(params.size ? [] : [recentUrl]))(args)
}
export function prepareFilm(args: LoaderFunctionArgs) {
  return preparePage(
    detailUrl(new URL(args.request.url).searchParams, args.params.id),
  )(args)
}

// Never animate the shell, player, dialogs or individual posters. Keeping the
// first frame readable avoids a flash even on a slow compositor.
export function usePageMotion(
  main: RefObject<HTMLElement | null>,
  reduce: boolean,
) {
  const { pathname, search } = useLocation()
  const last = useRef({ pathname, search })
  useLayoutEffect(() => {
    const prev = last.current
    last.current = { pathname, search }
    const page = pathname !== prev.pathname
    if (reduce || !main.current || (!page && search === prev.search)) return
    const library = pathname === '/app/library'
    if (
      !page &&
      !library &&
      pathname !== '/app/categories' &&
      pathname !== '/app/actors'
    )
      return
    const nodes = main.current.querySelectorAll<HTMLElement>(
      page
        ? ':scope > section'
        : library
          ? ':scope > .sheet, :scope > .homeHero'
          : '.facetGrid, .peopleGrid',
    )
    const animations = Array.from(nodes, (el) =>
      el.animate(
        [
          { opacity: 0.76, transform: 'translateY(' + (page ? 8 : 5) + 'px)' },
          { opacity: 1, transform: 'translateY(0)' },
        ],
        {
          id: page ? 'velvet-page' : 'velvet-results',
          duration: page ? 190 : 165,
          easing: 'cubic-bezier(.2,.7,.2,1)',
        },
      ),
    )
    return () => animations.forEach((a) => a.cancel())
  }, [main, pathname, search, reduce])
}
