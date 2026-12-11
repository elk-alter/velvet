import { ServiceStamp } from './service-stamp'
import {
  preparePage,
  prepareLibrary,
  prepareFilm,
  preparePerson,
  usePageMotion,
} from './navigation'
import { usePreparedGlass } from './glass-warmup'
import { Legacy } from './legacy'
import { Access, access, Login, SessionBoundary, signOut } from './access'
import { Headset, Shared, SharedFilm } from './shared'
const viewer = access === 'viewer'
import { Libraries, LibraryFiles } from './libraries'
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createRoot } from 'react-dom/client'
import {
  createBrowserRouter,
  Link,
  Navigate,
  Outlet,
  RouterProvider,
  useLocation,
  useNavigationType,
  useNavigation,
} from 'react-router-dom'
import { Button } from './ui'
import { Library, Detail } from './browse'
import {
  MaterialContext,
  DockLens,
  refreshGlassColors,
  useMedia,
  usePreference,
} from './material'
import { LibrarySearch } from './search'
import { Appearance } from './appearance'
import { PlayerProvider } from './player'
// Feature bundles load on first entry without replacing the dock or playback provider.
const Settings = lazy(() =>
  import('./settings').then((module) => ({ default: module.Settings })),
)
const Backups = lazy(() =>
  import('./settings').then((module) => ({ default: module.Backups })),
)
const ScrapeJobs = lazy(() =>
  import('./scrape').then((module) => ({ default: module.ScrapeJobs })),
)
const Repair = lazy(() =>
  import('./repair').then((module) => ({ default: module.Repair })),
)
const Sources = lazy(() =>
  import('./sources').then((module) => ({ default: module.Sources })),
)
const Network = lazy(() =>
  import('./sources').then((module) => ({ default: module.Network })),
)
const Credentials = lazy(() =>
  import('./sources').then((module) => ({ default: module.Credentials })),
)
const Transport = lazy(() =>
  import('./sources').then((module) => ({ default: module.Transport })),
)
const Quality = lazy(() =>
  import('./quality').then((module) => ({ default: module.Quality })),
)
const Duplicates = lazy(() =>
  import('./quality').then((module) => ({ default: module.Duplicates })),
)
const Management = lazy(() =>
  import('./manage').then((module) => ({ default: module.Management })),
)
const Jobs = lazy(() =>
  import('./manage').then((module) => ({ default: module.Jobs })),
)
const TagRules = lazy(() =>
  import('./governance').then((module) => ({ default: module.TagRules })),
)
const Identities = lazy(() =>
  import('./governance').then((module) => ({ default: module.Identities })),
)
const People = lazy(() =>
  import('./people').then((module) => ({ default: module.People })),
)
const PersonDetail = lazy(() =>
  import('./people').then((module) => ({ default: module.PersonDetail })),
)
const Categories = lazy(() =>
  import('./categories').then((module) => ({ default: module.Categories })),
)
const Discovery = lazy(() =>
  import('./discovery').then((module) => ({ default: module.Discovery })),
)
const FollowManager = lazy(() =>
  import('./discovery').then((module) => ({ default: module.FollowManager })),
)
const Storage = lazy(() =>
  import('./archive').then((module) => ({ default: module.Storage })),
)
const Disks = lazy(() =>
  import('./storage').then((module) => ({ default: module.Disks })),
)
const DiskCompare = lazy(() =>
  import('./storage').then((module) => ({ default: module.DiskCompare })),
)
const DiskFiles = lazy(() =>
  import('./disk-files').then((module) => ({ default: module.DiskFiles })),
)
const PhysicalFile = lazy(() =>
  import('./disk-files').then((module) => ({ default: module.PhysicalFile })),
)
const VideoPositions = lazy(() =>
  import('./disk-files').then((module) => ({ default: module.VideoPositions })),
)
const StorageTasks = lazy(() =>
  import('./storage-tasks').then((module) => ({
    default: module.StorageTasks,
  })),
)
const Task = lazy(() =>
  import('./storage-tasks').then((module) => ({ default: module.Task })),
)
const sections = [
  ['library', '片库', 'M3 4h7v7H3z M14 4h7v7h-7z M3 15h7v6H3z M14 15h7v6h-7z'],
  ['actors', '演员', 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 21a8 8 0 0 1 16 0'],
  ['categories', '分类', 'M3 4h9l9 9-8 8-10-10z M7 8h.1'],
  ['manage', '管理', 'M3 5h18v13H3z M7 14h.1 M11 14h6'],
] as const
const positions = new Map<string, { y: number; focus: string }>()
function Shell() {
  const loc = useLocation(),
    type = useNavigationType()
  const [tone, setTone] = usePreference('tone', 'dark'),
    [privacy, setPrivate] = usePreference('privacy', 'no'),
    [material, setMaterial] = usePreference('material', 'full'),
    [override, setOverride] = usePreference(
      'forceEffects',
      material === 'force' ? 'yes' : 'no',
    )
  const narrow = useMedia('(max-width:720px)'),
    reduce = useMedia('(prefers-reduced-motion: reduce)'),
    opaque = useMedia('(prefers-reduced-transparency: reduce)')
  const systemDark = useMedia('(prefers-color-scheme: dark)')
  const effectiveTone =
    tone === 'system' ? (systemDark ? 'dark' : 'light') : tone
  const appearance = useRef<HTMLDialogElement>(null)
  const [lost, setLost] = useState(false)
  const forced = override === 'yes'
  const baseMaterial =
    material === 'auto' || material === 'force' ? 'full' : material
  const mode =
    (baseMaterial === 'solid' || opaque) && !forced
      ? 'solid'
      : lost || ((baseMaterial === 'light' || reduce) && !forced)
        ? 'light'
        : 'full'
  const dockLens = usePreparedGlass(mode === 'full')
  const renderedMode = mode === 'full' && !dockLens ? 'light' : mode
  const [searchOpen, setSearchOpen] = useState(false)
  const searchDialog = useRef<HTMLDialogElement>(null)
  const dragOrigin = useRef<number | null>(null)
  useLayoutEffect(() => {
    searchDialog.current?.close()
    setSearchOpen(false)
  }, [loc.key, narrow])
  const main = useRef<HTMLElement>(null)
  const navigation = useNavigation()
  usePageMotion(main, reduce)
  const detail = loc.pathname.startsWith('/app/film/')
  const section =
    detail || loc.pathname.startsWith('/app/discovery')
      ? 'library'
      : loc.pathname.split('/')[2]
  const selected = Math.max(
    0,
    sections.findIndex((s) => s[0] === section),
  )
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = effectiveTone
    document.documentElement.classList.toggle('dark', effectiveTone === 'dark')
    refreshGlassColors()
  }, [effectiveTone, forced])
  useEffect(() => {
    function degrade() {
      setLost(true)
    }
    window.addEventListener('webglcontextlost', degrade, true)
    return () => window.removeEventListener('webglcontextlost', degrade, true)
  }, [])
  useLayoutEffect(() => {
    const root = main.current!
    const saved = positions.get(loc.key)
    root.scrollTop = 0
    function restore() {
      if (type === 'POP' && saved) {
        root.scrollTop = saved.y
        const el = saved.focus && document.getElementById(saved.focus)
        if (el) el.focus({ preventScroll: true })
      }
    }
    restore()
    // Follow history only if focus still belongs to the dock. An existing
    // card or form restoration always takes precedence.
    if (type === 'POP') {
      const track = document.activeElement?.closest('.dock .track')
      track
        ?.querySelector<HTMLAnchorElement>('a[aria-current="page"]')
        ?.focus({ preventScroll: true })
    }
    let observer: MutationObserver | undefined
    if (type === 'POP' && saved) {
      observer = new MutationObserver(() => {
        restore()
        if (
          root.scrollTop >= saved.y &&
          (!saved.focus || document.getElementById(saved.focus))
        )
          observer?.disconnect()
      })
      observer.observe(root, { childList: true, subtree: true })
    }
    const syncHeader = () =>
      root.toggleAttribute('data-scrolled', root.scrollTop > 4)
    syncHeader()
    const record = () => {
      syncHeader()
      const active = document.activeElement
      positions.set(loc.key, {
        y: root.scrollTop,
        focus:
          root.contains(active) && active?.id
            ? active.id
            : positions.get(loc.key)?.focus || '',
      })
    }
    root.addEventListener('focusin', record)
    root.addEventListener('scroll', record)
    return () => {
      observer?.disconnect()
      root.removeEventListener('focusin', record)
      root.removeEventListener('scroll', record)
    }
  }, [loc.key])
  return (
    <MaterialContext.Provider
      value={{ privacy: privacy === 'yes', mode: renderedMode }}
    >
      <div
        className="shell"
        data-session-role={access}
        data-private={privacy === 'yes'}
        data-material={renderedMode}
        data-preparing-glass={mode !== renderedMode || undefined}
        data-crimson={forced}
        data-library={loc.pathname === '/app/library' || undefined}
      >
        <div className="stage">
          <header className="shellTop">
            <Link
              className="brand"
              to={viewer ? '/app/shared' : '/app/library'}
              aria-label={viewer ? 'Velvet 共享片库' : 'Velvet 片库'}
            >
              <i>V</i>
              <b>Velvet</b>
            </Link>
            {!viewer && !narrow && <LibrarySearch floating={false} />}
            <div className="toolbarSpace" />
            <div className="toolbarActions" role="group" aria-label="显示选项">
              <Appearance
                dialog={appearance}
                tone={tone}
                setTone={setTone}
                material={baseMaterial}
                setMaterial={setMaterial}
                forced={forced}
                onForce={(on) => setOverride(on ? 'yes' : 'no')}
                lost={lost}
              />
              <Button
                className="privacyToggle"
                aria-label={privacy === 'yes' ? '退出隐私' : '隐私'}
                aria-pressed={privacy === 'yes'}
                onPress={() => setPrivate(privacy === 'yes' ? 'no' : 'yes')}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  {privacy === 'yes' ? (
                    <path d="m3 3 18 18M10 5.3a9 9 0 0 1 2-.3c5.8 0 9.5 6.1 9.5 7a15 15 0 0 1-2.4 3.4M6 6.9A17 17 0 0 0 2.5 12c1.6 3 5.1 7 9.5 7a10 10 0 0 0 5.1-1.4" />
                  ) : (
                    <>
                      <path d="M2 12s3.7-7 10-7 10 7 10 7-3.7 7-10 7S2 12 2 12Z" />
                      <circle cx="12" cy="12" r="3" />
                    </>
                  )}
                </svg>
                隐私
              </Button>
            </div>
            {access && <Button onPress={signOut}>退出登录</Button>}
          </header>
          <PlayerProvider readOnly={viewer}>
            <main ref={main} id="content">
              <Suspense
                fallback={
                  <section className="sheet" role="status">
                    正在打开页面…
                  </section>
                }
              >
                <Outlet
                  context={{
                    tone,
                    effectiveTone,
                    mode,
                    forced,
                    openAppearance: () => appearance.current?.showModal(),
                  }}
                />
              </Suspense>
            </main>
          </PlayerProvider>
        </div>
        <ServiceStamp viewer={viewer} />
        {navigation.state === 'loading' && (
          <div className="navigationPending" role="status">
            {navigation.location.pathname === '/app/library'
              ? '正在更新片库…'
              : '正在打开页面…'}
          </div>
        )}
        {!viewer && (
          <nav className="dock" aria-label="底部导航">
            <div
              className="track"
              data-glass-host={dockLens ? '' : undefined}
              onPointerDownCapture={(e) => {
                if (e.isPrimary) dragOrigin.current = e.clientX
              }}
              onClickCapture={(e) => {
                // Touch capture may send a second click to the starting link
                // after GlassLens has already clicked the drop target.
                if (
                  dockLens &&
                  e.detail > 0 &&
                  dragOrigin.current !== null &&
                  Math.abs(e.clientX - dragOrigin.current) >= 4
                ) {
                  e.preventDefault()
                  e.stopPropagation()
                }
              }}
            >
              {dockLens ? (
                <DockLens value={section} />
              ) : (
                <i
                  aria-hidden="true"
                  style={{ transform: 'translateX(' + selected * 100 + '%)' }}
                />
              )}
              {sections.map(([key, label, path]) => (
                <Link
                  key={key}
                  to={'/app/' + key}
                  aria-label={label}
                  draggable={false}
                  onClick={(event) => {
                    // The lens activates the drop face with click(), which skips
                    // the browser's pointer-down focus on its parent link.
                    if (event.detail === 0)
                      event.currentTarget.focus({ preventScroll: true })
                  }}
                  aria-current={section === key ? 'page' : undefined}
                >
                  {/* The lens measures tab faces and clicks the nearest on release.
                      The accessible, keyboard-operable destination stays a link. */}
                  <span
                    className="dockFace"
                    role={dockLens ? 'tab' : undefined}
                    aria-hidden="true"
                  >
                    {dockLens && key === section && (
                      <span data-glass-highlight="" />
                    )}
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.7}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d={path} />
                    </svg>
                    <span>{label}</span>
                  </span>
                </Link>
              ))}
            </div>
            {narrow && (
              <button
                type="button"
                className="searchSlot"
                aria-label="搜索"
                aria-haspopup="dialog"
                onClick={() => {
                  searchDialog.current?.showModal()
                  setSearchOpen(true)
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="10" cy="10" r="6" />
                  <path d="m15 15 6 6" />
                </svg>
              </button>
            )}
          </nav>
        )}
        <dialog
          className="searchOverlay"
          aria-label="搜索片库"
          ref={searchDialog}
          onClose={() => setSearchOpen(false)}
          onClick={(e) => {
            if (e.target === e.currentTarget) e.currentTarget.close()
          }}
        >
          {narrow && searchOpen && (
            <LibrarySearch
              floating
              onDismiss={() => searchDialog.current?.close()}
            />
          )}
        </dialog>
      </div>
    </MaterialContext.Provider>
  )
}
const routes = createBrowserRouter(
  access === 'login'
    ? [{ path: '*', element: <Login /> }]
    : [
        { path: '/app/headset', element: <Headset /> },
        {
          path: '/',
          element: <Shell />,
          errorElement: (
            <section className="sheet" role="alert">
              <h1>暂时无法打开此页</h1>
              <p>请检查与本机服务的连接，再重新载入。</p>
              <Button onPress={() => location.reload()}>重新载入</Button>{' '}
              <Link to="/app/library">返回片库</Link>
            </section>
          ),
          children: viewer
            ? [
                { path: 'app/shared', element: <Shared /> },
                { path: 'app/shared/:id', element: <SharedFilm /> },
                { path: '*', element: <Navigate to="/app/shared" replace /> },
              ]
            : [
                {
                  index: true,
                  element: <Legacy />,
                },
                {
                  id: 'library',
                  path: 'app/library',
                  element: <Library />,
                  loader: prepareLibrary,
                  shouldRevalidate: ({ currentUrl, nextUrl }) => {
                    // Pagination may be tied to a local selection snapshot.
                    const scope = (u: URL) => {
                      const params = new URLSearchParams(u.search)
                      params.delete('offset')
                      return params.toString()
                    }
                    return scope(currentUrl) !== scope(nextUrl)
                  },
                },
                {
                  id: 'actors',
                  path: 'app/actors',
                  element: <People />,
                  loader: preparePage('/api/actors'),
                  shouldRevalidate: () => false,
                },
                {
                  id: 'categories',
                  path: 'app/categories',
                  element: <Categories />,
                  loader: preparePage('/api/categories'),
                  shouldRevalidate: () => false,
                },
                {
                  id: 'person',
                  path: 'app/actors/:name',
                  element: <PersonDetail />,
                  loader: preparePerson,
                  shouldRevalidate: ({ currentUrl, nextUrl }) =>
                    currentUrl.pathname !== nextUrl.pathname,
                },
                { path: 'app/discovery', element: <Discovery /> },
                { path: 'app/discovery/follows', element: <FollowManager /> },
                {
                  id: 'film',
                  path: 'app/film/:id',
                  element: <Detail />,
                  loader: prepareFilm,
                },
                { path: 'app/manage/settings/access', element: <Access /> },
                { path: 'app/manage/settings', element: <Settings /> },
                { path: 'app/manage/settings/backups', element: <Backups /> },
                { path: 'app/manage/settings/tags', element: <TagRules /> },
                {
                  path: 'app/manage/settings/identities',
                  element: <Identities />,
                },
                {
                  id: 'manage',
                  path: 'app/manage',
                  element: <Management />,
                  loader: preparePage('/api/health'),
                },
                { path: 'app/manage/libraries', element: <Libraries /> },
                {
                  path: 'app/manage/libraries/files',
                  element: <LibraryFiles />,
                },
                { path: 'app/manage/jobs', element: <Jobs /> },
                { path: 'app/manage/scrape', element: <ScrapeJobs /> },
                { path: 'app/manage/scrape/repair', element: <Repair /> },
                { path: 'app/manage/scrape/sources', element: <Sources /> },
                {
                  path: 'app/manage/scrape/credentials',
                  element: <Credentials />,
                },
                { path: 'app/manage/scrape/transport', element: <Transport /> },
                { path: 'app/manage/scrape/network', element: <Network /> },
                { path: 'app/manage/quality', element: <Quality /> },
                {
                  path: 'app/manage/quality/duplicates',
                  element: <Duplicates />,
                },
                { path: 'app/manage/storage', element: <Disks /> },
                { path: 'app/manage/storage/files', element: <DiskFiles /> },
                { path: 'app/manage/storage/file', element: <PhysicalFile /> },
                {
                  path: 'app/manage/storage/video',
                  element: <VideoPositions />,
                },
                {
                  path: 'app/manage/storage/compare',
                  element: <DiskCompare />,
                },
                { path: 'app/manage/storage/tasks', element: <StorageTasks /> },
                { path: 'app/manage/archive/plan', element: <Storage /> },
                { path: 'app/manage/archive', element: <Storage /> },
                { path: 'app/manage/jobs/:id', element: <Task /> },
                {
                  path: '*',
                  element: (
                    <section className="sheet">
                      <h1>页面不存在</h1>
                      <Link to="/app/library">返回片库</Link>
                    </section>
                  ),
                },
              ],
        },
      ],
  // Direct visits must mount immediately, including the live index progress UI.
  {
    hydrationData: {
      loaderData: {
        library: null,
        actors: null,
        categories: null,
        person: null,
        film: null,
        manage: null,
      },
    },
  },
)
createRoot(document.getElementById('root')!).render(
  <SessionBoundary>
    <RouterProvider router={routes} />
  </SessionBoundary>,
)
