import { useState } from 'react'
import { legacyView } from './legacy'
import { Button } from './ui'

type Saved = { name: string; query: string }
const key = 'velvet.platform.savedFilters'
const allowed = new Set(
  'q mode length censorship vr height tag_logic tags exclude_tag actor studio source quality sort collections collection facet_kind facet_name gap domestic amateur'.split(
    ' ',
  ),
)
function criteria(params: URLSearchParams) {
  const result = new URLSearchParams()
  for (const [name, value] of params)
    if (allowed.has(name) && value) result.set(name, value)
  return result.toString()
}

function load(): Saved[] {
  const current = localStorage.getItem(key)
  const raw = JSON.parse(
    current ?? localStorage.getItem('velvet-saved-filters') ?? '[]',
  )
  if (!Array.isArray(raw)) throw Error()
  const list: Saved[] = []
  for (const item of raw) {
    if (typeof item?.name !== 'string' || !item.name.trim()) continue
    let query = item.query
    if (current === null && item.view) {
      const dest = legacyView(
        new URLSearchParams({ view: JSON.stringify(item.view) }),
      )
      if (!dest?.startsWith('/app/library')) continue
      query = dest.split('?')[1] || ''
    }
    if (typeof query === 'string')
      list.push({
        name: item.name,
        query: criteria(new URLSearchParams(query)),
      })
  }
  return list
}

export function SavedFilters({
  params,
  open,
}: {
  params: URLSearchParams
  open: (query: string) => void
}) {
  const [items, set] = useState(() => {
    try {
      return load()
    } catch {
      return null
    }
  })
  const [name, rename] = useState('')
  const [message, tell] = useState('')
  const [pending, ask] = useState('')
  const query = criteria(params)
  if (!items) return <p role="alert">本机保存的筛选无法读取，原记录已保留。</p>
  function save(next: Saved[], msg: string) {
    try {
      localStorage.setItem(key, JSON.stringify(next))
      set(next)
      tell(msg)
      ask('')
      rename('')
    } catch {
      tell('无法保存到当前浏览器')
    }
  }
  const title = name.trim()
  const duplicate = items.some((item) => item.name === title)
  return (
    <details className="savedFilters">
      <summary>保存的筛选 · {items.length}</summary>
      <p className="hint">
        仅保存在当前浏览器。打开时替换当前条件，从第一页开始。
      </p>
      <form
        className="choices"
        onSubmit={(e) => {
          e.preventDefault()
          if (!title || !query) return
          if (!duplicate && items.length >= 30) {
            tell('最多保存 30 个筛选')
            return
          }
          save(
            [
              ...items.filter((item) => item.name !== title),
              { name: title, query },
            ],
            '筛选已保存',
          )
        }}
      >
        <input
          aria-label="筛选名称"
          maxLength={60}
          value={name}
          onChange={(e) => rename(e.target.value)}
          placeholder="给当前筛选起个名字"
        />
        <Button type="submit" isDisabled={!query || !title}>
          {duplicate ? '覆盖同名筛选' : '保存当前筛选'}
        </Button>
      </form>
      {!query && <p className="hint">应用搜索或筛选后可保存。</p>}
      {message && <p role="status">{message}</p>}
      {items.map((item) => (
        <div className="choices" key={item.name}>
          <Button onPress={() => open(item.query)}>{item.name}</Button>
          {pending === item.name ? (
            <>
              <Button
                onPress={() =>
                  save(
                    items.filter((s) => s.name !== pending),
                    '筛选已移除',
                  )
                }
              >
                确认移除
              </Button>
              <Button onPress={() => ask('')}>保留</Button>
            </>
          ) : (
            <Button
              aria-label={'移除筛选 ' + item.name}
              onPress={() => ask(item.name)}
            >
              移除
            </Button>
          )}
        </div>
      ))}
    </details>
  )
}
