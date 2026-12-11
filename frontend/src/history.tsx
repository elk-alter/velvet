import { useContext, useLayoutEffect, useRef, useState } from 'react'
import { duration, post, useResource, type Movie } from './api'
import { PlayerContext, ResetProgressContext } from './player'
import { MaterialContext } from './material'
import { Button } from './ui'

type Entry = Pick<
  Movie,
  'id' | 'title' | 'position' | 'duration' | 'resolution_label' | 'watched'
> & { part_no: number | null }
export function ViewingHistory({
  close,
  refresh,
}: {
  close: () => void
  refresh: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const history = useResource<{ items: Entry[] }>('/api/playback-history')
  const play = useContext(PlayerContext),
    forget = useContext(ResetProgressContext)
  const { privacy } = useContext(MaterialContext)
  const [confirm, setConfirm] = useState<number>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  async function update(id: number, action: 'reset' | 'hide') {
    setBusy(true)
    setError('')
    try {
      await post('/api/playback-history', { id, action })
      if (action === 'reset') forget(id)
      setConfirm(undefined)
      history.refresh()
      refresh()
    } catch {
      setError('记录更新失败，请重试')
    } finally {
      setBusy(false)
    }
  }
  return (
    <dialog
      className="browseDialog"
      ref={dialog}
      aria-label="观看记录"
      onCancel={(e) => {
        if (busy || confirm) {
          e.preventDefault()
          if (!busy) setConfirm(undefined)
        } else close()
      }}
    >
      <header>
        <h2>观看记录</h2>
        <Button isDisabled={busy} onPress={close}>
          关闭
        </Button>
      </header>
      <div className="dialogBody">
        {error && <p role="alert">{error}</p>}
        {history.data
          ? history.data.items.map((entry) => (
              <article key={entry.id} className="historyRow">
                <strong>{entry.title}</strong>
                <p>
                  {[
                    entry.resolution_label,
                    entry.part_no ? '第 ' + entry.part_no + ' 段' : '',
                    entry.position > 0
                      ? '已看 ' + duration(entry.position)
                      : entry.watched
                        ? '已看完'
                        : '无断点',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                {confirm === entry.id ? (
                  <div role="group" aria-label="确认清除">
                    <p>清除本段播放进度后，下次将从头播放。</p>
                    <div className="choices">
                      <Button
                        isDisabled={busy}
                        onPress={() => setConfirm(undefined)}
                      >
                        取消
                      </Button>
                      <Button
                        isDisabled={busy}
                        onPress={() => update(entry.id, 'reset')}
                      >
                        确认清除
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <Button
                      isDisabled={privacy || busy}
                      onPress={() => {
                        close()
                        play(entry)
                      }}
                    >
                      {entry.position ? '继续播放' : '播放'}
                    </Button>
                    <details>
                      <summary>更多操作</summary>
                      <div className="choices">
                        <Button
                          isDisabled={busy}
                          onPress={() => update(entry.id, 'hide')}
                        >
                          仅从历史移除
                        </Button>
                        {entry.position > 0 && (
                          <Button
                            isDisabled={busy}
                            onPress={() => setConfirm(entry.id)}
                          >
                            清除该分段进度
                          </Button>
                        )}
                      </div>
                    </details>
                  </>
                )}
              </article>
            ))
          : history.status}
        {history.data?.items.length === 0 && <p>暂无观看记录</p>}
      </div>
    </dialog>
  )
}

export function Favorite({
  id,
  favorite,
  refresh,
}: {
  id: number
  favorite: boolean
  refresh: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function toggle() {
    setBusy(true)
    setError('')
    try {
      await post('/api/movie-flag', {
        id,
        field: 'favorite',
        value: favorite ? 0 : 1,
      })
      refresh()
    } catch {
      setError('收藏更新失败，请重试')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button aria-pressed={favorite} onPress={toggle} isDisabled={busy}>
        {favorite ? '取消收藏' : '收藏'}
      </Button>
      {error && <span role="alert">{error}</span>}
    </>
  )
}
