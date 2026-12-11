import { useState } from 'react'
import { org, PathInfo } from './storage'
import { Button } from './ui'
import { Sheet, useTask } from './workflow'
import { post, useResource } from './api'
import { Consent } from './plan-review'

type IdentityMap = Record<string, string>
type IdentityReview = {
  digest: string
  roots: IdentityMap
  binding_count?: number
}
export function ReconnectTask({
  id,
  close,
  done,
}: {
  id: string
  close: () => void
  done: () => void
}) {
  const response = useResource<{
    roots: Record<string, { path: string; alias: string }[]>
  }>(org + 'recovery-options?id=' + encodeURIComponent(id))
  const [replacements, change] = useState<IdentityMap>({}),
    [review, set] = useState<IdentityReview>(),
    task = useTask()
  const options = Object.entries(response.data?.roots || {}).filter(
    ([, paths]) => paths.length > 0,
  )
  function preview() {
    task.run(async () =>
      set(
        await post<IdentityReview>(org + 'recovery-map-preview', {
          id,
          replacements,
        }),
      ),
    )
  }
  function confirm() {
    if (review)
      task.run(async () => {
        await post(org + 'recovery-map', {
          id,
          replacements,
          digest: review.digest,
          confirmed: true,
        })
        done()
      })
  }
  return (
    <Sheet
      title="重连任务位置"
      close={close}
      busy={task.busy}
      footer={
        review ? (
          <Consent
            busy={task.busy}
            label="确认重连任务"
            backLabel="重新选择"
            back={() => set(undefined)}
            submit={confirm}
          />
        ) : (
          <div className="choices">
            <Button isDisabled={task.busy} onPress={close}>
              返回任务
            </Button>
            {!!options.length && (
              <Button
                isDisabled={task.busy || !Object.keys(replacements).length}
                onPress={preview}
              >
                核对位置变化
              </Button>
            )}
          </div>
        )
      }
    >
      {task.error}
      {!response.data ? (
        response.status
      ) : review ? (
        <>
          <p>
            将更新 {Object.keys(review.roots).length} 处位置，涉及{' '}
            {review.binding_count || 0}{' '}
            条已有文件关联。确认后请回到原任务继续处理。
          </p>
          {Object.entries(review.roots).map(([original, path]) => (
            <article className="record" key={original}>
              <p>{original}</p>
              <p>→ {path}</p>
            </article>
          ))}
        </>
      ) : !options.length ? (
        <p>
          没有需要替换且通过身份核对的位置。如果盘符已变化，请先在设备与目录中重连盘点位置。
        </p>
      ) : (
        <>
          <p>仅显示卷与目录身份均匹配的新位置。此次核对不会启动文件整理。</p>
          {options.map(([old, paths]) => (
            <article className="record" key={old}>
              <PathInfo path={old} />
              {paths.map((item) => (
                <label className="checkLine" key={item.path}>
                  <input
                    type="checkbox"
                    disabled={task.busy}
                    checked={replacements[old] === item.path}
                    onChange={(e) => {
                      const next = { ...replacements }
                      if (e.target.checked) next[old] = item.path
                      else delete next[old]
                      change(next)
                    }}
                  />
                  {item.alias} · {item.path}
                </label>
              ))}
            </article>
          ))}
        </>
      )}
    </Sheet>
  )
}
