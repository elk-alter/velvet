import { useLayoutEffect, useRef, useState } from 'react'
import { useNavigation } from 'react-router-dom'
import { useResource } from './api'
import { Button } from './ui'

const modes = {
  '': '全部',
  unwatched: '未观看',
  favorite: '收藏',
  recent: '继续观看',
  missing: '文件缺失',
}
const heights = {
  '': '不限',
  '720': '720p+',
  '1080': '1080p+',
  '1440': '2K+',
  '2160': '4K+',
  '4320': '8K',
}
const more: Record<string, [string, Record<string, string>]> = {
  length: [
    '时长',
    { '': '不限', short: '不足 20 分钟', long: '20 分钟及以上' },
  ],
  vr: ['画面', { '': '不限', vr: 'VR', flat: '普通视频' }],
  censorship: [
    '版本标记',
    {
      '': '不限',
      censored: '有码',
      uncensored: '无码',
      unknown: '待识别',
      mixed: '标记不一致',
    },
  ],
  domestic: ['国产', { '': '不限', yes: '国产', no: '非国产' }],
  amateur: ['素人', { '': '不限', yes: '素人', no: '非素人' }],
  source: [
    '资料',
    {
      '': '不限',
      matched: '已匹配',
      pending: '未刮削',
      error: '刮削失败',
      partial: '部分缺失',
      unidentified: '编号缺失',
      missing_actor: '演员缺失',
    },
  ],
  gap: [
    '资料缺口',
    {
      '': '不限',
      actors: '缺演员资料',
      cover: '缺可用封面',
      pending: '缺来源资料',
    },
  ],
  quality: [
    '质量',
    {
      '': '不限',
      incomplete: '资料缺项',
      needs_update: '待更新',
      damaged: '损坏',
      watermark: '水印',
      below_target: '分辨率偏低',
      no_cover: '缺封面',
      higher_local: '有更高画质',
      replace: '待替换',
      suspected_watermark: '疑似水印',
      suspected_black: '疑似黑屏',
      suspected_freeze: '疑似卡顿',
      decode_error: '解码错误',
      auto_pending: '自动检查待复核',
      auto_error: '自动检查失败',
      auto_unchecked: '未自动检查',
      unchecked: '未检查',
      accepted: '已接受',
      ignored: '已忽略',
    },
  ],
}
const sorts: Record<string, string> = {
  '': '最近更新',
  added: '最近添加',
  title: '片名',
  duration: '时长',
  rating: '评分',
  size: '文件大小',
}
const labels: Record<string, Record<string, string>> = {
  mode: modes,
  height: heights,
  sort: sorts,
  ...Object.fromEntries(
    Object.entries(more).map(([key, [, values]]) => [key, values]),
  ),
}

export function criteriaChange(
  base: URLSearchParams,
  key: string,
  value: string,
) {
  const next = new URLSearchParams(base)
  next.delete('offset')
  next.delete('search')
  if (value) next.set(key, value)
  else next.delete(key)
  if (!value && key === 'facet_name') next.delete('facet_kind')
  if (key === 'tags' && selectedTags(next).length < 2) next.delete('tag_logic')
  return next
}
function selectedTags(params: URLSearchParams): string[] {
  try {
    const tags = JSON.parse(params.get('tags') || '[]')
    return Array.isArray(tags) ? tags.filter((t) => typeof t === 'string') : []
  } catch {
    return []
  }
}
function toggleTag(base: URLSearchParams, tag: string) {
  const tags = selectedTags(base)
  const next = tags.includes(tag)
    ? tags.filter((t) => t !== tag)
    : [...tags, tag]
  return criteriaChange(base, 'tags', next.length ? JSON.stringify(next) : '')
}

export function libraryHeading(params: URLSearchParams) {
  const relation =
    params.get('actor') || params.get('studio') || params.get('facet_name')
  if (relation) return relation + ' 的影片'
  if (!params.has('mode') && !params.has('q')) {
    if (params.get('source') === 'pending') return '未刮削'
    if (params.get('quality') === 'incomplete') return '资料缺项'
    if (params.has('gap') && labels.gap[params.get('gap')!])
      return labels.gap[params.get('gap')!]
  }
  const mode = params.get('mode')
  return (mode && labels.mode[mode]) || (params.has('q') ? '搜索结果' : '片库')
}
type Props = {
  params: URLSearchParams
  apply: (value: URLSearchParams) => void
}
function FilterSheet({ params, apply, close }: Props & { close: () => void }) {
  const [draft, setDraft] = useState(() => new URLSearchParams(params))
  const [term, setTerm] = useState('')
  const tags = useResource<{ items: { name: string; movies: number }[] }>(
    '/api/library/facets?kind=tags&q=' + encodeURIComponent(term),
  )
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  function dismiss() {
    const el = dialog.current
    if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches)
      return close()
    if (el.dataset.closing) return
    el.dataset.closing = 'true'
    el.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(6px)' }], {
      duration: 120,
      easing: 'ease-in',
      fill: 'forwards',
    }).onfinish = close
  }
  const selected = selectedTags(draft)
  const count =
    [...draft.keys()].filter(
      (k) =>
        ![
          'collection',
          'collections',
          'offset',
          'facet_kind',
          'tag_logic',
          'search',
        ].includes(k),
    ).length + Math.max(0, selected.length - 1)
  function choose(key: string, value: string) {
    setDraft(criteriaChange(draft, key, value))
  }
  function choices(key: string, options: Record<string, string>) {
    return (
      <div className="choices">
        {Object.entries(options)
          .sort(([a], [b]) => (!a ? -1 : !b ? 1 : 0))
          .map(([value, name]) => (
            <Button
              key={value}
              aria-pressed={(draft.get(key) || '') === value}
              onPress={() => choose(key, value)}
            >
              {name}
            </Button>
          ))}
      </div>
    )
  }
  return (
    <dialog
      ref={dialog}
      className="browseDialog"
      aria-label="筛选影片"
      onCancel={(event) => {
        event.preventDefault()
        dismiss()
      }}
    >
      <header>
        <h2>筛选影片</h2>
        <Button onPress={dismiss}>关闭</Button>
      </header>
      <div className="dialogBody">
        <fieldset>
          <legend>观看范围</legend>
          {choices('mode', modes)}
        </fieldset>
        <fieldset>
          <legend>最低画质</legend>
          {choices('height', heights)}
        </fieldset>
        <fieldset>
          <legend>类别标签</legend>
          <input
            type="search"
            aria-label="查找标签"
            placeholder="查找标签"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
          {tags.data ? (
            <div className="choices">
              {[
                ...new Set([
                  ...selected,
                  ...tags.data.items.map((t) => t.name),
                ]),
              ].map((name) => (
                <Button
                  key={name}
                  aria-pressed={selected.includes(name)}
                  isDisabled={selected.length >= 50 && !selected.includes(name)}
                  onPress={() => setDraft(toggleTag(draft, name))}
                >
                  {name}
                </Button>
              ))}
              {!tags.data.items.length && <p>没有匹配的标签</p>}
            </div>
          ) : (
            tags.status
          )}
          {selected.length > 1 &&
            choices('tag_logic', { '': '全部符合', any: '任一符合' })}
        </fieldset>
        <label>
          排序
          <select
            value={draft.get('sort') || ''}
            onChange={(e) => choose('sort', e.target.value)}
          >
            {Object.entries(sorts).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <details>
          <summary>更多条件</summary>
          <div className="moreFilters">
            <label>
              排除标签
              <input
                list="excludeTags"
                value={draft.get('exclude_tag') || ''}
                placeholder="输入一个完整标签"
                maxLength={200}
                onChange={(e) => choose('exclude_tag', e.target.value)}
              />
              <datalist id="excludeTags">
                {tags.data?.items.map((t) => (
                  <option key={t.name} value={t.name} />
                ))}
              </datalist>
            </label>
            {Object.entries(more).map(([key, [title, options]]) => (
              <label key={key}>
                {title}
                <select
                  value={draft.get(key) || ''}
                  onChange={(e) => choose(key, e.target.value)}
                >
                  {Object.entries(options).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </details>
        {selected.includes((draft.get('exclude_tag') || '').trim()) && (
          <p role="alert">同一标签不能同时选中和排除。</p>
        )}
      </div>
      <footer>
        <Button
          onPress={() =>
            setDraft(
              params.has('collection')
                ? new URLSearchParams({ collection: params.get('collection')! })
                : new URLSearchParams(),
            )
          }
        >
          重置
        </Button>
        <Button onPress={dismiss}>取消</Button>
        <Button
          className="apply"
          isDisabled={selected.includes(
            (draft.get('exclude_tag') || '').trim(),
          )}
          onPress={() => {
            close()
            draft.delete('offset')
            if (draft.has('exclude_tag')) {
              const tag = draft.get('exclude_tag')!.trim()
              if (tag) draft.set('exclude_tag', tag)
              else draft.delete('exclude_tag')
            }
            apply(draft)
          }}
        >
          {count ? '应用筛选 · ' + count : '应用筛选'}
        </Button>
      </footer>
    </dialog>
  )
}

export function LibraryFilters({
  open,
  setOpen,
  params,
  apply,
  onHistory,
  onMore,
}: Props & {
  open: boolean
  setOpen: (value: boolean) => void
  onHistory: () => void
  onMore: () => void
}) {
  const pending = useNavigation().location
  // A second press may arrive before the previous query has committed.
  const target =
    pending?.pathname === '/app/library'
      ? new URLSearchParams(pending.search)
      : params
  const selected = selectedTags(params)
  const chips = Array.from(params).filter(
    ([key]) =>
      ![
        'collection',
        'collections',
        'offset',
        'facet_kind',
        'tag_logic',
        'tags',
        'search',
        'mode',
      ].includes(key),
  )
  return (
    <>
      <div className="libraryTools">
        <div className="quickModes" role="group" aria-label="片库范围">
          {['', 'unwatched', 'favorite'].map((value) => (
            <Button
              key={value}
              aria-pressed={(params.get('mode') || '') === value}
              onPress={() => apply(criteriaChange(target, 'mode', value))}
            >
              {modes[value as keyof typeof modes]}
            </Button>
          ))}
        </div>
        <div className="toolActions">
          <Button onPress={onHistory}>观看记录</Button>
          <Button onPress={() => setOpen(true)}>筛选</Button>
          <Button onPress={onMore}>更多</Button>
          {(chips.length > 0 || selected.length > 0 || params.has('mode')) && (
            <Button
              onPress={() =>
                apply(
                  params.has('collection')
                    ? new URLSearchParams({
                        collection: params.get('collection')!,
                      })
                    : new URLSearchParams(),
                )
              }
            >
              重置全部
            </Button>
          )}
        </div>
      </div>
      {(chips.length > 0 || selected.length > 0) && (
        <div className="choices applied" aria-label="当前筛选">
          {chips.map(([k, v]) => (
            <Button
              key={k}
              onPress={() => apply(criteriaChange(target, k, ''))}
            >
              {k === 'exclude_tag' ? '排除 · ' + v : labels[k]?.[v] || v} ×
            </Button>
          ))}
          {selected.map((tag) => (
            <Button key={tag} onPress={() => apply(toggleTag(target, tag))}>
              {tag} ×
            </Button>
          ))}
          {selected.length > 1 && (
            <small>
              {params.get('tag_logic') === 'any' ? '任一符合' : '全部符合'}
            </small>
          )}
        </div>
      )}
      {open && (
        <FilterSheet
          params={params}
          apply={apply}
          close={() => setOpen(false)}
        />
      )}
    </>
  )
}
