import { useState } from 'react'
import { post, request, useResource, type Movie } from './api'
import { Button } from './ui'
import { Sheet, useTask } from './workflow'
type Source = { movie: { _versions: { _parts: Movie[] }[] } }
type Relation = {
  id: number
  movie_key: string
  version_key: string
  part_no: number
}
type Choice = { key: string; label: string }
const files = (source: Source) =>
  source.movie._versions.flatMap((v) => v._parts)
const original = (items: Movie[]) =>
  items.map((m) => ({
    id: m.id,
    movie_key: m.movie_key,
    version_key: m.version_key,
    part_no: m.part_index,
  }))
export function Relations({
  id,
  close,
  saved,
}: {
  id: number
  close: () => void
  saved: (msg: string) => void
}) {
  const url = '/api/library/movie?id=' + id + '&max_files=100'
  const result = useResource<Source>(url)
  const [draft, setDraft] = useState<Relation[]>()
  const [review, setReview] = useState<'edit' | 'reset' | 'undo'>()
  const [term, setTerm] = useState('')
  const choices = useResource<{ movies: Choice[]; versions: Choice[] }>(
    '/api/library/relationship-options?q=' + encodeURIComponent(term),
  )
  const task = useTask()
  const rows = result.data ? files(result.data) : []
  const base = original(rows)
  const values = draft || base
  const changes = values.filter(
    (row, i) => JSON.stringify(row) !== JSON.stringify(base[i]),
  )
  function update(i: number, data: Partial<Relation>) {
    setDraft(values.map((v, j) => (j === i ? { ...v, ...data } : v)))
  }
  function apply() {
    task.run(async () => {
      if (review === 'undo') {
        await post('/api/relationships-undo', {})
        saved('已撤销关联')
        close()
        return
      }
      const latest = original(files(await request<Source>(url)))
      if (JSON.stringify(base) !== JSON.stringify(latest))
        throw Error('关联已发生变化，请关闭并重新核对。')
      if (review === 'reset')
        await post('/api/relationships-reset', { ids: base.map((v) => v.id) })
      else await post('/api/relationships', { changes })
      saved(review === 'reset' ? '已恢复自动识别' : '关联已保存')
      close()
    })
  }
  return (
    <Sheet
      title="管理版本与分段"
      busy={task.busy}
      close={close}
      dirty={changes.length > 0}
      footer={
        review ? (
          <>
            <Button isDisabled={task.busy} onPress={() => setReview(undefined)}>
              返回编辑
            </Button>
            <Button className="apply" isDisabled={task.busy} onPress={apply}>
              {review === 'undo'
                ? '确认撤销关联'
                : review === 'reset'
                  ? '确认重新识别'
                  : '确认保存关联'}
            </Button>
          </>
        ) : (
          <>
            <Button isDisabled={task.busy} onPress={() => setReview('undo')}>
              撤销上次关联
            </Button>
            <Button
              className="apply"
              isDisabled={!changes.length || task.busy}
              onPress={() => setReview('edit')}
            >
              核对关联
            </Button>
          </>
        )
      }
    >
      <p className="hint">
        只调整片库中的影片、版本和分段顺序，不移动或改名原文件。
      </p>
      {task.error}
      {review === 'undo' ? (
        <p>将撤销整个片库最近一次关联修改，可能涉及其他影片。</p>
      ) : review ? (
        <>
          <p>
            受影响文件 ·{' '}
            {(review === 'reset' ? base : changes)
              .map((row) => '#' + row.id)
              .join('、')}
          </p>
          {review === 'reset' ? (
            <p>按现有文件名和目录重新识别，覆盖这些文件的手工分组。</p>
          ) : (
            changes.map((v) => {
              const old = base.find((b) => b.id === v.id)!
              return (
                <article className="record" key={v.id}>
                  <strong>文件 #{v.id}</strong>
                  <p>
                    {old.movie_key} / {old.version_key} / 第 {old.part_no} 段
                  </p>
                  <p>
                    → {v.movie_key} / {v.version_key} / 第 {v.part_no} 段
                  </p>
                </article>
              )
            })
          )}
        </>
      ) : !result.data ? (
        result.status
      ) : (
        <>
          <details>
            <summary>查找已有影片或版本</summary>
            <input
              type="search"
              aria-label="查找关联"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
            />
          </details>
          {choices.data
            ? (['movies', 'versions'] as const).map((k) => (
                <datalist key={k} id={'rel-' + k}>
                  {choices.data![k].map((o, i) => (
                    <option key={i} value={o.key}>
                      {o.label}
                    </option>
                  ))}
                </datalist>
              ))
            : choices.status}
          {values.map((value, i) => (
            <article className="record" key={value.id}>
              <strong>
                #{value.id} · {rows[i].path.split(/[\\/]/).pop()}
              </strong>
              <details>
                <summary>完整路径</summary>
                <p>{rows[i].path}</p>
              </details>
              <label>
                影片标识
                <input
                  list="rel-movies"
                  value={value.movie_key}
                  onChange={(e) => update(i, { movie_key: e.target.value })}
                />
              </label>
              <label>
                版本标识
                <input
                  list="rel-versions"
                  value={value.version_key}
                  onChange={(e) => update(i, { version_key: e.target.value })}
                />
              </label>
              <label>
                分段序号 #{value.id}
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={value.part_no || ''}
                  onChange={(e) =>
                    update(i, { part_no: Number(e.target.value) })
                  }
                />
              </label>
              <Button
                onPress={() =>
                  update(i, {
                    movie_key: 'user:movie:' + value.id,
                    version_key: 'user:version:' + value.id,
                    part_no: 1,
                  })
                }
              >
                拆为独立影片
              </Button>
            </article>
          ))}
          <div className="actions">
            <Button onPress={() => setDraft(undefined)}>放弃本次调整</Button>
            <Button onPress={() => setReview('reset')}>重新识别</Button>
          </div>
        </>
      )}
    </Sheet>
  )
}
