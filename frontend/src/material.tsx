import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useState,
} from 'react'
import { Button } from './ui'
const GlassLayer = lazy(() => import('./generated/liquid-glass/glass-layer'))
export const MaterialContext = createContext({ privacy: false, mode: 'light' })
export function useMedia(query: string) {
  const [value, set] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const media = matchMedia(query)
    const sync = () => set(media.matches)
    media.addEventListener('change', sync)
    sync()
    return () => media.removeEventListener('change', sync)
  }, [query])
  return value
}
export function usePreference(key: string, initial: string) {
  const [value, set] = useState(
    () => localStorage.getItem('velvet.platform.' + key) ?? initial,
  )
  return [
    value,
    (next: string) => {
      localStorage.setItem('velvet.platform.' + key, next)
      set(next)
    },
  ] as const
}
export function PlayAction({
  label,
  onPress,
}: {
  label: string
  onPress: () => void
}) {
  const { mode, privacy } = useContext(MaterialContext)
  // A click can span graphics warmup or context loss. Keep the native
  // activation target mounted and enhance only its first child.
  return (
    <button
      type="button"
      className="playAction inline-flex shrink-0 cursor-pointer items-center justify-center whitespace-nowrap select-none"
      data-glass-host={mode === 'full' ? '' : undefined}
      disabled={privacy}
      onClick={onPress}
    >
      {mode === 'full' && (
        <Suspense fallback={null}>
          <GlassLayer material="tinted" pull={false} />
        </Suspense>
      )}
      {label}
    </button>
  )
}

const GlassTabs = lazy(() => import('./generated/liquid-glass/glass-tabs'))
export function CategoryPicker({
  value,
  onChange,
}: {
  value: string
  onChange: (v: string) => void
}) {
  const options = [
    { value: 'studio', label: '厂商' },
    { value: 'series', label: '系列' },
    { value: 'tags', label: '题材' },
    { value: 'director', label: '导演' },
    { value: 'user_tags', label: '我的标签' },
    { value: 'technical', label: '媒体属性' },
  ]
  const { mode } = useContext(MaterialContext)
  const plain = (
    <div className="chips" role="group" aria-label="分类方式">
      {options.map((o) => (
        <Button
          key={o.value}
          aria-pressed={value === o.value}
          onPress={() => onChange(o.value)}
        >
          {o.label}
        </Button>
      ))}
    </div>
  )
  return mode === 'full' ? (
    <Suspense fallback={plain}>
      <GlassTabs
        aria-label="分类方式"
        className="categoryOptions"
        options={options}
        value={value}
        onValueChange={onChange}
      />
    </Suspense>
  ) : (
    plain
  )
}

// GlassTabs uses this lens for its animation. The dock keeps actual route
// links, so history changes and clicks drive exactly the same selection.
const GlassLens = lazy(() => import('./generated/liquid-glass/glass-lens'))
export function DockLens({ value }: { value: string }) {
  return (
    <Suspense fallback={null}>
      <GlassLens value={value} />
    </Suspense>
  )
}
export const SearchSurface = lazy(
  () => import('./generated/liquid-glass/glass-search'),
)

export const GlassAction = lazy(
  () => import('./generated/liquid-glass/glass-action-button'),
)

// The official sweep removes its own canvas on finish, including interrupted turns.
// Wait for that signal instead of guessing the wave duration from a timer.
export function afterSweep(done: () => void) {
  const wave = document.querySelector('canvas[data-sweep-band]')
  if (!wave) {
    const frame = requestAnimationFrame(done)
    return () => cancelAnimationFrame(frame)
  }
  const observer = new MutationObserver(() => {
    if (wave.isConnected) return
    observer.disconnect()
    done()
  })
  observer.observe(document.body, { childList: true })
  return () => observer.disconnect()
}

// A theme switch changes inherited colors without changing each glass host.
export function refreshGlassColors() {
  for (const host of document.querySelectorAll('[data-glass-host]')) {
    host.dispatchEvent(new Event('glass-measure'))
  }
}
