import { Link, Navigate, useLocation } from 'react-router-dom'

const paths: Record<string, string> = {
  overview: '',
  libraries: 'libraries',
  'library-new': 'libraries?action=add',
  'library-files': 'libraries/files',
  duplicates: 'quality/duplicates',
  review: 'quality',
  storage: 'storage',
  'storage-files': 'storage/files',
  'storage-file': 'storage/file',
  'storage-video': 'storage/video',
  'auto-archive': 'archive',
  'organization-plan': 'archive/plan',
  'organization-tasks': 'storage/tasks',
  tasks: 'scrape',
  ledger: 'jobs',
  sources: 'scrape/sources',
  priorities: 'scrape/sources?order=1',
  sites: 'scrape/credentials',
  connection: 'scrape/transport',
  network: 'scrape/network',
  people: 'settings/identities',
  general: 'settings',
  rules: 'settings/tags',
  backups: 'settings/backups',
  lan: 'settings/access',
}
const filters: Record<string, string> = {
  q: 'q',
  length: 'length',
  vrFilter: 'vr',
  censorFilter: 'censorship',
  domesticFilter: 'domestic',
  amateurFilter: 'amateur',
  resolution: 'height',
  tagLogic: 'tag_logic',
  excludeTag: 'exclude_tag',
  actor: 'actor',
  studio: 'studio',
  scrapeState: 'source',
  reviewFilter: 'quality',
  metadataGap: 'gap',
  sort: 'sort',
}
function str(v: unknown) {
  return typeof v === 'string' ? v : ''
}
function url(path: string, q: URLSearchParams) {
  return path + (q.size ? '?' + q.toString() : '')
}
export function legacyView(old: URLSearchParams) {
  const raw = old.get('view') || '{}'
  if (raw.length > 20000) return
  const data = JSON.parse(raw)
  if (!data || typeof data !== 'object' || Array.isArray(data)) return
  const q = new URLSearchParams()
  const group = data.categoryView || (data.actorsView && data.actorFilters)
  if (group) {
    if (data.categoryView && str(group.kind)) q.set('kind', group.kind)
    if (data.actorsView && str(group.sort)) q.set('sort', group.sort)
    if (group.favorite) q.set('favorite', '1')
    if (str(group.q)) q.set('q', group.q)
    if (Number.isSafeInteger(group.page) && group.page > 1)
      q.set('offset', String((group.page - 1) * 24))
    return url(data.categoryView ? '/app/categories' : '/app/actors', q)
  }
  const v = data.filters || {}
  for (const [from, to] of Object.entries(filters)) {
    const value = str(v[from])
    if (
      !value ||
      ((to === 'length' || to === 'tag_logic') && value === 'all') ||
      (to === 'height' && value === '0') ||
      (to === 'sort' && value === 'new')
    )
      continue
    q.set(to, to === 'vr' && value === 'nonvr' ? 'flat' : value)
  }
  if (str(data.mode) && data.mode !== 'all') q.set('mode', data.mode)
  if (str(data.actor)) q.set('actor', data.actor)
  const tags = new Set(
    [...(Array.isArray(data.tags) ? data.tags : []), v.tag]
      .map(str)
      .filter(Boolean),
  )
  if (tags.size) q.set('tags', JSON.stringify([...tags]))
  if (str(data.facet?.kind) && str(data.facet.name)) {
    q.set('facet_kind', data.facet.kind)
    q.set('facet_name', data.facet.name)
  }
  const collection = old.get('collection') || str(data.collection)
  if (collection) q.set('collection', collection)
  if (Number.isSafeInteger(data.page) && data.page > 1) {
    const size = [24, 48, 96].includes(data.pageSize) ? data.pageSize : 24
    q.set('offset', String((data.page - 1) * size))
  }
  return url('/app/library', q)
}
function manage(old: URLSearchParams, route: string) {
  const src = old.get('m_source') || ''
  const q = new URLSearchParams()
  function copy(map: Record<string, string>) {
    for (const [from, to] of Object.entries(map)) {
      const raw = old.get('m_' + from)
      if (
        raw &&
        (!(to === 'offset' || to === 'resource_offset') ||
          /^\d{1,8}$/.test(raw))
      )
        q.set(to, raw)
    }
  }
  if (route === 'discovery') return '/app/discovery'
  if (
    ['organization-task', 'organization-cleanup', 'organization-skip'].includes(
      route,
    )
  ) {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(src)) return
    copy({ offset: 'offset' })
    return url('/app/manage/jobs/' + src, q)
  }
  if (!Object.hasOwn(paths, route)) return
  const dest = paths[route]
  if (route === 'tasks')
    copy({ status: 'status', reason: 'reason', offset: 'offset' })
  if (route === 'library-files')
    copy({ lib: 'path', q: 'search', status: 'status', offset: 'offset' })
  if (route === 'review')
    copy({ q: 'search', status: 'view', reason: 'issue', offset: 'offset' })
  if (route === 'storage-video') {
    if (!/^[1-9]\d*$/.test(src)) return
    copy({ source: 'id' })
  }
  if (route === 'storage-file') {
    if (
      !(old.get('m_snapshot') && old.get('m_file')) &&
      !(old.get('m_video') && old.get('m_location'))
    )
      return
    if (old.get('m_snapshot')) copy({ snapshot: 'snapshot', file: 'ordinal' })
    else copy({ video: 'id', location: 'location' })
    copy({ resource: 'resource_offset' })
  }
  if (route === 'storage-files')
    copy({
      source: 'device',
      q: 'search',
      directory: 'directory',
      status: 'status',
      sort: 'sort',
      online: 'online',
      quality: 'quality',
      duplicate: 'duplicate',
      snapshot: 'snapshot',
      offset: 'offset',
    })
  if (route === 'organization-tasks')
    copy({ source: 'source', offset: 'offset' })
  if (
    (route === 'organization-plan' || route === 'auto-archive') &&
    /^\d+$/.test(src)
  )
    q.set('device', src)
  if ((route === 'sites' || route === 'network') && src) q.set('site', src)
  if (route === 'organization-plan' && src === 'query') return
  return url('/app/manage' + (dest ? '/' + dest : ''), q)
}
export function Legacy() {
  const loc = useLocation(),
    old = new URLSearchParams(loc.search)
  const route = old.get('manage')
  let target: string | undefined
  try {
    target = route ? manage(old, route) : legacyView(old)
  } catch {
    /* Invalid saved view. Never replay actions from a link. */
  }
  if (target) return <Navigate to={target} replace />
  return (
    <section className="sheet workPage">
      <h1>请重新选择操作范围</h1>
      <p>旧链接中的筛选或临时计划无法安全恢复，未执行任何操作。</p>
      <div className="choices">
        <Link className="textLink" to="/app/library">
          返回片库
        </Link>
        <Link className="textLink" to="/app/manage/libraries">
          媒体库
        </Link>
        <Link className="textLink" to="/app/manage/storage">
          硬盘管理
        </Link>
        <Link className="textLink" to="/app/manage/storage/tasks">
          整理任务
        </Link>
      </div>
    </section>
  )
}
