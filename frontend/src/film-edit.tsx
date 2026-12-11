import { useState } from 'react'
import { post, type Movie } from './api'
import { Button } from './ui'
import { Sheet, useTask } from './workflow'
const labels = {
  title: '片名',
  code: '编号',
  category_tags: '类别标签',
  actors: '演员',
  studio: '厂商',
  date: '发行日期',
  plot: '简介',
  rating: '个人评分',
  censor_override: '版本标记',
  domestic: '国产',
  amateur: '素人',
}
type Key = keyof typeof labels
const keys = Object.keys(labels) as Key[]
const flag = { '0': '自动', '1': '显示', '-1': '隐藏' }
const options: Partial<Record<Key, Record<string, string>>> = {
  rating: {
    '0': '未评分',
    '1': '1 星',
    '2': '2 星',
    '3': '3 星',
    '4': '4 星',
    '5': '5 星',
  },
  domestic: flag,
  amateur: flag,
  censor_override: {
    auto: '自动',
    censored: '有码',
    uncensored: '无码',
    unknown: '待确认',
  },
}
function baseline(m: Movie) {
  return Object.fromEntries(
    keys.map((k) => [
      k,
      String(
        k === 'domestic'
          ? m.domestic_override
          : k === 'amateur'
            ? m.amateur_override
            : k === 'censor_override'
              ? m.censor_override || 'auto'
              : (m[k] ?? ''),
      ),
    ]),
  ) as Record<Key, string>
}
export function EditFilm({
  movie,
  close,
  saved,
}: {
  movie: Movie
  close: () => void
  saved: () => void
}) {
  const [initial] = useState(() => baseline(movie))
  const [draft, setDraft] = useState(initial)
  const [confirm, setConfirm] = useState(false)
  const job = useTask()
  const changed = keys.filter((k) => draft[k] !== initial[k])
  const locks = movie.locked_fields || []
  function submit() {
    if (changed.includes('code') && !confirm) {
      setConfirm(true)
      return
    }
    job.run(async () => {
      const expected = Object.fromEntries(changed.map((k) => [k, initial[k]]))
      const patch = Object.fromEntries(
        changed.map((k) => [
          k,
          ['rating', 'domestic', 'amateur'].includes(k)
            ? Number(draft[k])
            : draft[k],
        ]),
      )
      await post('/api/edit', { id: movie.id, expected, ...patch })
      saved()
      close()
    })
  }
  return (
    <Sheet
      title="编辑资料"
      dirty={!!changed.length}
      close={close}
      busy={job.busy}
      footer={
        <>
          <span>
            {changed.length ? '已改 ' + changed.length + ' 项' : '未更改'}
          </span>
          <Button
            className="apply"
            isDisabled={!changed.length || job.busy}
            onPress={submit}
          >
            {confirm ? '确认更改编号' : '保存更改'}
          </Button>
        </>
      }
    >
      <p className="hint">
        仅修改文件 #{movie.id} 的资料。已手动修正的资料在重新刮削时受到保护。
      </p>
      <fieldset disabled={job.busy}>
        {keys.map((k) => {
          const props = {
            value: draft[k],
            onChange: (e: { target: { value: string } }) => {
              setConfirm(false)
              setDraft({ ...draft, [k]: e.target.value })
            },
            'aria-label': labels[k],
          }
          return (
            <label key={k}>
              {labels[k]}
              {locks.includes(k) ? ' · 已保护' : ''}
              {options[k] ? (
                <select {...props}>
                  {Object.entries(options[k]).map(([value, text]) => (
                    <option key={value} value={value}>
                      {text}
                    </option>
                  ))}
                </select>
              ) : k === 'plot' ? (
                <textarea rows={5} {...props} />
              ) : (
                <input
                  {...props}
                  placeholder={
                    k === 'category_tags' || k === 'actors'
                      ? '用逗号分隔'
                      : undefined
                  }
                />
              )}
            </label>
          )
        })}
      </fieldset>
      {changed.length > 0 && (
        <p role="status">已修改 · {changed.map((k) => labels[k]).join('、')}</p>
      )}
      {confirm && (
        <p role="alert">
          编号从 {initial.code || '空'} 改为 {draft.code || '空'}{' '}
          会清除旧来源资料、缓存海报和封面。请核对后确认。
        </p>
      )}
      {job.error}
    </Sheet>
  )
}
