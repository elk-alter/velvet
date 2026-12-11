import { useState } from 'react'
import { post, useResource } from './api'
import { Button } from './ui'
import { useTask } from './workflow'

type Folder = { path: string; name: string }
type Listing = {
  path: string
  parent: string | null
  items: Folder[]
  crumbs?: Folder[]
  next: number | null
  native?: boolean
}
export const shortPath = (path: string) =>
  path.split(/[\\/]/).filter(Boolean).at(-1) || path

export function DirectoryPicker({
  initial = '',
  apply,
  cancel,
}: {
  initial?: string
  apply: (path: string) => void
  cancel: () => void
}) {
  const [path, set] = useState(initial),
    [draft, edit] = useState(initial),
    [offset, page] = useState(0)
  const browser = useResource<Listing>(
    '/api/storage/directories?' +
      new URLSearchParams({ path, offset: String(offset) }),
  )
  const task = useTask()
  const data = browser.data
  function open(p: string) {
    set(p)
    edit(p)
    page(0)
    if (path === p && !offset) browser.refresh()
  }
  const valid = !!data?.path && draft === path
  const crumbs = data?.crumbs || []
  return (
    <section className="pathPicker">
      <label>
        服务端目录
        <input
          value={draft}
          placeholder="粘贴完整目录路径"
          onChange={(e) => edit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              open(draft.trim())
            }
          }}
        />
      </label>
      <div className="choices">
        <Button onPress={() => open(draft.trim())}>打开目录</Button>
        <Button onPress={() => open('')}>所有位置</Button>
        {data?.parent != null && (
          <Button onPress={() => open(data.parent!)}>上一级</Button>
        )}
      </div>
      {data?.native ? (
        <Button
          isDisabled={task.busy}
          onPress={() =>
            task.run(async () => {
              const d = await post<{ path: string }>('/api/pick-folder', {})
              if (d.path) open(d.path)
            })
          }
        >
          在服务端用 Windows 选择器
        </Button>
      ) : (
        <p className="hint">此连接只提供网页目录浏览和路径输入。</p>
      )}
      {task.error}
      {data ? (
        <>
          <nav className="choices" aria-label="目录层级">
            {crumbs.map((c, i) =>
              i === 0 || i >= crumbs.length - 2 ? (
                <Button key={c.path} onPress={() => open(c.path)}>
                  {shortPath(c.name)}
                </Button>
              ) : i === 1 ? (
                <span key={c.path}>…</span>
              ) : null,
            )}
          </nav>
          {data.items.map((item) => (
            <button
              type="button"
              className="folderRow"
              key={item.path}
              onClick={() => open(item.path)}
            >
              {item.name}
              <span aria-hidden="true">›</span>
            </button>
          ))}
          {!data.items.length && (
            <p className="hint">
              {path ? '这里没有子目录。' : '没有可用位置。'}
            </p>
          )}
          <div className="choices">
            {offset > 0 && (
              <Button onPress={() => page(offset - 100)}>上一页目录</Button>
            )}
            {data.next != null && (
              <Button onPress={() => page(data.next!)}>下一页目录</Button>
            )}
          </div>
        </>
      ) : (
        browser.status
      )}
      <div className="pickerFooter">
        <p>{valid ? data.path : '请选择或打开目录'}</p>
        <div className="choices">
          <Button onPress={cancel}>返回</Button>
          <Button
            className="apply"
            isDisabled={!valid}
            onPress={() => {
              if (valid) apply(data.path)
            }}
          >
            使用此目录
          </Button>
        </div>
      </div>
    </section>
  )
}
