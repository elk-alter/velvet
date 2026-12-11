import { useEffect, useState } from 'react'

// Keep the first interactive frame independent of a cold graphics driver.
// The worker owns only a temporary 1px offscreen context. The app still
// uses the single shared, unmodified Liquid Glass engine for all surfaces.
let warm: Promise<void> | undefined
let done = false
function prepare() {
  return (warm ??= new Promise<void>((resolve) => {
    let worker: Worker | undefined
    const finish = () => {
      clearTimeout(timeout)
      worker?.terminate()
      done = true
      resolve()
    }
    const timeout = setTimeout(finish, 6000)
    try {
      if (typeof OffscreenCanvas === 'undefined') return finish()
      worker = new Worker('/assets/warm-glass.js')
      worker.onmessage = finish
      worker.onerror = finish
    } catch {
      finish()
    }
  }))
}

export function usePreparedGlass(requested: boolean) {
  const [ready, setReady] = useState(done)
  useEffect(() => {
    if (!requested || ready) return
    let active = true
    function enhance() {
      if (!active) return
      // A native fallback field can already be in use while the GPU warms.
      if (
        document.activeElement?.closest('.librarySearch, .playAction, .chips')
      ) {
        document.addEventListener('focusout', afterBlur, { once: true })
        return
      }
      setReady(true)
    }
    function afterBlur() {
      queueMicrotask(enhance)
    }
    // Software renderers may serialize the compositor with the worker's
    // program link. Let the real index progress and first results paint first.
    let frame = 0
    const observer = new MutationObserver(start)
    function start() {
      if (document.querySelector('.queryProgress')) return
      observer.disconnect()
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          if (active) prepare().then(enhance)
        })
      })
    }
    observer.observe(document.getElementById('content')!, {
      subtree: true,
      childList: true,
    })
    start()
    return () => {
      active = false
      observer.disconnect()
      cancelAnimationFrame(frame)
      document.removeEventListener('focusout', afterBlur)
    }
  }, [requested, ready])
  return requested && ready
}
