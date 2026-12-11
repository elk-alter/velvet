import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { post, useResource } from './api'
import { PageTitle, ReturnLink, Pager, Sheet, useTask } from './workflow'
import { Button } from './ui'
type Config = {
  aliases: Record<string, string>
  rules: { tag: string; keywords: string[] }[]
  can_undo: boolean
}
type Changes = {
  config: Config
  changed: number
  movies: number
  digest: string
  samples: { title: string; added: string[]; removed: string[] }[]
}
type Pair = [string, string]
export function TagRules() {
  const config = useResource<Config>('/api/tag-rules')
  const [notice, setNotice] = useState('')
  return (
    <section className="sheet workPage">
      <PageTitle title="分类规则" context="资料治理">
        <ReturnLink fallback="/app/categories">返回</ReturnLink>
      </PageTitle>
      <p role="status">{notice}</p>
      {config.data ? (
        <RulesEditor
          key={JSON.stringify(config.data)}
          config={config.data}
          saved={(msg) => {
            setNotice(msg)
            config.refresh()
          }}
        />
      ) : (
        config.status
      )}
    </section>
  )
}
function RulesEditor({
  config,
  saved,
}: {
  config: Config
  saved: (msg: string) => void
}) {
  const [aliases, setAliases] = useState<Pair[]>(Object.entries(config.aliases))
  const [rules, setRules] = useState<Pair[]>(
    config.rules.map((r) => [r.tag, r.keywords.join(', ')]),
  )
  const [preview, setPreview] = useState<{ changes: Changes; undo: boolean }>()
  const task = useTask()
  function review(undo = false) {
    task.run(async () => {
      if (
        !undo &&
        new Set(aliases.map(([a]) => a.trim())).size !== aliases.length
      )
        throw Error('请合并重复的来源名称')
      const values = {
        aliases: Object.fromEntries(aliases),
        rules: rules.map(([tag, words]) => ({
          tag,
          keywords: words
            .split(/[,，]/)
            .map((x) => x.trim())
            .filter(Boolean),
        })),
      }
      const changes = await post<Changes>(
        '/api/catalog-tags/' + (undo ? 'undo-preview' : 'preview'),
        undo ? {} : values,
      )
      setPreview({ changes, undo })
    })
  }
  function editor(isAlias: boolean) {
    const rows = isAlias ? aliases : rules,
      update = isAlias ? setAliases : setRules
    return (
      <section className="record">
        <h2>{isAlias ? '统一标签名称' : '关键词加标签'}</h2>
        <p className="hint">
          {isAlias
            ? '保留来源原文，筛选统一使用目标名称。'
            : '片名、路径或已有资料命中任一关键词时，添加自动标签。'}
        </p>
        {rows.map((pair, i) => (
          <div key={i} className="toolLine">
            {pair.map((value, j) => (
              <label key={j}>
                {isAlias
                  ? j
                    ? '统一名称'
                    : '来源名称'
                  : j
                    ? '关键词，用逗号分隔'
                    : '自动标签'}
                <input
                  value={value}
                  onChange={(e) => {
                    const next: Pair = [...pair]
                    next[j] = e.target.value
                    update(rows.map((r, k) => (k === i ? next : r)))
                  }}
                />
              </label>
            ))}
            <Button
              aria-label={
                '删除第' + (i + 1) + '条' + (isAlias ? '别名' : '关键词规则')
              }
              onPress={() => update(rows.filter((_, k) => k !== i))}
            >
              删除
            </Button>
          </div>
        ))}
        <Button onPress={() => update([...rows, ['', '']])}>
          {isAlias ? '添加别名' : '添加关键词规则'}
        </Button>
      </section>
    )
  }
  return (
    <>
      <fieldset disabled={task.busy}>
        {editor(true)}
        {editor(false)}
      </fieldset>
      <div className="actions">
        <Button isDisabled={task.busy} onPress={() => review()}>
          预览影响
        </Button>
        {config.can_undo && (
          <Button isDisabled={task.busy} onPress={() => review(true)}>
            预览撤销
          </Button>
        )}
      </div>
      {!preview && task.error}
      {preview && (
        <Sheet
          title={preview.undo ? '撤销影响' : '规则影响'}
          close={() => setPreview(undefined)}
          busy={task.busy}
          footer={
            <>
              <Button
                isDisabled={task.busy}
                onPress={() => setPreview(undefined)}
              >
                取消
              </Button>
              <Button
                isDisabled={task.busy}
                className="apply"
                onPress={() =>
                  task.run(async () => {
                    const { changes, undo } = preview
                    await post(
                      '/api/catalog-tags/' + (undo ? 'undo' : 'apply'),
                      { ...changes.config, digest: changes.digest },
                    )
                    setPreview(undefined)
                    saved(
                      undo
                        ? '规则已撤销'
                        : '已保存规则，更新 ' + changes.changed + ' 个文件',
                    )
                  })
                }
              >
                {preview.undo ? '确认撤销规则' : '确认保存规则'}
              </Button>
            </>
          }
        >
          <p className="hint">
            {preview.changes.movies} 部作品 · {preview.changes.changed} 个文件
          </p>
          {preview.changes.samples.map((s, i) => (
            <div key={i} className="record">
              <strong>{s.title}</strong>
              {s.removed.length > 0 && <p>移除 · {s.removed.join('、')}</p>}
              {s.added.length > 0 && <p>新增 · {s.added.join('、')}</p>}
            </div>
          ))}
          {task.error}
        </Sheet>
      )}
    </>
  )
}
type Profile = {
  rating: number
  favorite: boolean
  saved: boolean
  files: number
}
type Impact = {
  source: string
  target: string
  movies: number
  selected: number
  total: number
  offset: number
  digest: string
  profiles: Record<string, Profile>
  samples: { title: string; id: number }[]
}
export function Identities() {
  const [params] = useSearchParams()
  const people = useResource<{ actors: { name: string }[] }>('/api/actors')
  const result = useResource<{
    can_undo: boolean
    aliases: Record<string, string>
  }>('/api/actor-governance')
  const [source, setSource] = useState(params.get('source') || ''),
    [target, setTarget] = useState(''),
    [mode, setMode] = useState('merge')
  const [ids, setIds] = useState<number[]>([]),
    [impact, setImpact] = useState<Impact>()
  const [checked, setChecked] = useState(false),
    [rating, setRating] = useState(0),
    [favorite, setFavorite] = useState(false)
  const [notice, setNotice] = useState(''),
    [undo, setUndo] = useState(false)
  const task = useTask(),
    payload = { source, target, mode, ids }
  function reset() {
    setIds([])
    setImpact(undefined)
    setNotice('')
  }
  function refresh(msg: string) {
    reset()
    setNotice(msg)
    people.refresh()
    result.refresh()
  }
  function preview(offset = 0) {
    setChecked(false)
    task.run(async () => {
      const next = await post<Impact>('/api/actor-governance/preview', {
        ...payload,
        offset,
      })
      setImpact(next)
      const a = next.profiles[next.source],
        b = next.profiles[next.target]
      setRating(b.saved ? b.rating : a.rating)
      setFavorite(a.favorite || b.favorite)
      setChecked(!!next.selected)
    })
  }
  return (
    <section className="sheet workPage">
      <PageTitle context="资料治理" title="演员身份">
        <ReturnLink fallback="/app/actors">返回</ReturnLink>
      </PageTitle>
      {result.data && people.data ? (
        <>
          <fieldset disabled={task.busy} className="record">
            <div className="toolLine">
              <select
                aria-label="操作"
                value={mode}
                onChange={(e) => {
                  setMode(e.target.value)
                  reset()
                }}
              >
                <option value="merge">合并别名</option>
                <option value="split">拆分同名演员</option>
              </select>
              <label>
                来源演员
                <input
                  list="names"
                  value={source}
                  onChange={(e) => {
                    setSource(e.target.value)
                    reset()
                  }}
                />
              </label>
              <label>
                目标身份
                <input
                  list={mode === 'merge' ? 'names' : undefined}
                  placeholder={mode === 'merge' ? '已有演员' : '新显示名'}
                  value={target}
                  onChange={(e) => {
                    setTarget(e.target.value)
                    reset()
                  }}
                />
              </label>
              <datalist id="names">
                {people.data.actors.map((a) => (
                  <option key={a.name} value={a.name} />
                ))}
              </datalist>
            </div>
            <p className="hint">
              {mode === 'merge'
                ? '合并后使用目标身份检索。'
                : '先预览文件，选择需要拆分的部分文件，再次预览。'}
              原始演职员资料不会改写。
            </p>
            <div className="actions">
              <Button
                isDisabled={task.busy}
                onPress={() => preview(impact?.offset)}
              >
                预览演员变更
              </Button>
              {result.data.can_undo && (
                <Button isDisabled={task.busy} onPress={() => setUndo(true)}>
                  撤销上次变更
                </Button>
              )}
            </div>
          </fieldset>
          {Object.entries(result.data.aliases).map(([a, b]) => (
            <p key={a}>
              {a} → {b}
            </p>
          ))}
          <p role="status">{notice}</p>
          {!undo && task.error}
          {impact && (
            <section className="record">
              <h2>
                {impact.source} → {impact.target}
              </h2>
              {Object.entries(impact.profiles).map(([name, p]) => (
                <p key={name}>
                  {name} · {p.files} 个文件 · {p.rating} 星
                  {p.favorite ? ' · 已收藏' : ''}
                </p>
              ))}
              {impact.samples.map((item) => (
                <label className="checkLine" key={item.id}>
                  {mode === 'split' && (
                    <input
                      type="checkbox"
                      checked={ids.includes(item.id)}
                      disabled={task.busy}
                      onChange={(e) => {
                        setChecked(false)
                        setIds(
                          e.target.checked
                            ? [...ids, item.id]
                            : ids.filter((id) => id !== item.id),
                        )
                      }}
                    />
                  )}
                  #{item.id}　{item.title}
                </label>
              ))}
              <Pager
                limit={25}
                offset={impact.offset}
                total={impact.total}
                onChange={preview}
              />
              {checked ? (
                <>
                  <p className="hint">
                    影响 {impact.movies} 部作品 · {impact.selected} 个文件
                  </p>
                  <div className="toolLine">
                    <select
                      aria-label="目标评分"
                      value={rating}
                      onChange={(e) => setRating(Number(e.target.value))}
                    >
                      {[0, 1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={n}>
                          {n} 星
                        </option>
                      ))}
                    </select>
                    <label className="checkLine">
                      <input
                        type="checkbox"
                        checked={favorite}
                        onChange={(e) => setFavorite(e.target.checked)}
                      />
                      收藏目标身份
                    </label>
                    <Button
                      isDisabled={task.busy}
                      onPress={() =>
                        task.run(async () => {
                          try {
                            await post('/api/actor-governance/apply', {
                              ...payload,
                              rating,
                              favorite,
                              digest: impact.digest,
                            })
                            refresh('演员身份已更新')
                          } finally {
                            setChecked(false)
                          }
                        })
                      }
                    >
                      {mode === 'merge' ? '确认合并' : '确认拆分'}
                    </Button>
                  </div>
                </>
              ) : (
                <Button
                  isDisabled={task.busy}
                  onPress={() => preview(impact.offset)}
                >
                  重新预览
                </Button>
              )}
            </section>
          )}
          {undo && (
            <Sheet
              title="撤销演员身份变更"
              close={() => setUndo(false)}
              busy={task.busy}
              footer={
                <Button
                  isDisabled={task.busy}
                  onPress={() =>
                    task.run(async () => {
                      await post('/api/actor-governance/undo', {})
                      setUndo(false)
                      refresh('身份变更已撤销')
                    })
                  }
                >
                  确认撤销
                </Button>
              }
            >
              <p>恢复最近一次合并或拆分之前的身份关系及保存的目标偏好。</p>
              {task.error}
            </Sheet>
          )}
        </>
      ) : people.data ? (
        result.status
      ) : (
        people.status
      )}
    </section>
  )
}
