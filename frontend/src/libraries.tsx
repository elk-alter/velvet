import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { post, useResource } from './api'
import {
  PageTitle,
  Pager,
  ReturnLink,
  Sheet,
  useCriteria,
  useTask,
} from './workflow'
import { Button } from './ui'
import { DirectoryPicker, shortPath } from './directory'
import { type Health, when } from './manage'
import { fileSize } from './film-media'

type Policy = {
  name: string
  path: string
  automation: string
  min_size: number
  settle_seconds: number
  exclude_patterns: string[]
}
type Library = Policy & {
  file_count: number
  indexed_count: number
  missing_count: number
  online: boolean
  last_scan: number
  last_error: string
  total_size: number
}
type Catalog = {
  items: Library[]
  excluded: string[]
  rules: { path: string; mode: string }[]
}
type Editor = {
  close: () => void
  saved: (message: string, scanning?: boolean) => void
}
const automation: Record<string, string> = {
  off: '仅手动扫描',
  monitor: '自动扫描新增文件',
  scrape: '自动扫描并刮削',
}
const modes: Record<string, string> = {
  group: '归为合集',
  ungroup: '禁止归组',
  inherit: '恢复自动',
}
const base = '/app/manage/libraries'
const blank: Policy = {
  name: '',
  path: '',
  automation: 'off',
  min_size: 0,
  settle_seconds: 0,
  exclude_patterns: [],
}

function LibraryEditor({
  current,
  close,
  saved,
}: { current?: Library } & Editor) {
  const [form, update] = useState<Policy>(current || blank)
  const [choosing, browse] = useState(false)
  const [patterns, edit] = useState(form.exclude_patterns.join('\n'))
  const [scan, enable] = useState(!current)
  const task = useTask()
  const dirty =
    JSON.stringify(form) !== JSON.stringify(current || blank) ||
    patterns !== form.exclude_patterns.join('\n') ||
    scan !== !current
  function save() {
    task.run(async () => {
      const { path, name, automation, min_size, settle_seconds } = form
      await post('/api/libraries', {
        path,
        name,
        automation,
        min_size,
        settle_seconds,
        create: !current,
        scan,
        exclude_patterns: patterns
          .split('\n')
          .map((v) => v.trim())
          .filter(Boolean),
      })
      saved(scan ? '目录已保存，正在读取扫描状态。' : '媒体库已保存。', scan)
    })
  }
  return (
    <Sheet
      title={
        choosing ? '选择影片目录' : current ? '配置媒体库' : '导入影片目录'
      }
      dirty={dirty}
      close={close}
      busy={task.busy}
      footer={
        !choosing && (
          <>
            <Button
              className="apply"
              onPress={save}
              isDisabled={!form.path || task.busy || !dirty}
            >
              {current ? '保存配置' : scan ? '添加目录并扫描' : '添加目录'}
            </Button>
          </>
        )
      }
    >
      {choosing ? (
        <DirectoryPicker
          initial={form.path}
          apply={(path) => {
            update({ ...form, path })
            browse(false)
          }}
          cancel={() => browse(false)}
        />
      ) : (
        <>
          <label>
            媒体库名称
            <input
              value={form.name}
              maxLength={100}
              placeholder="默认使用目录名"
              onChange={(e) => update({ ...form, name: e.target.value })}
            />
          </label>
          {current ? (
            <details>
              <summary>根目录已锁定 · {shortPath(form.path)}</summary>
              <p>{form.path}</p>
              <p>保存配置不会改变根目录。</p>
            </details>
          ) : (
            <>
              <Button onPress={() => browse(true)}>
                {form.path ? '更换目录' : '选择目录'}
              </Button>
              {form.path && <p className="hint">可读取 · {form.path}</p>}
            </>
          )}
          <label>
            自动化
            <select
              value={form.automation}
              onChange={(e) => update({ ...form, automation: e.target.value })}
            >
              {Object.entries(automation).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <p className="hint">
            {form.automation === 'scrape'
              ? '自动任务可将编号发给启用的资料源。隔离预览仅使用合成数据。'
              : form.automation === 'off'
                ? '以后可在媒体库中手动扫描。'
                : '后台定期检查新增文件。'}
          </p>
          <details>
            <summary>高级设置</summary>
            <label>
              排除规则 · 每行一个相对路径通配符
              <textarea
                rows={3}
                value={patterns}
                onChange={(e) => edit(e.target.value)}
                placeholder="示例　样片/*"
              />
            </label>
            <label>
              最小文件大小（字节）
              <input
                type="number"
                min="0"
                value={form.min_size}
                onChange={(e) =>
                  update({ ...form, min_size: Number(e.target.value) })
                }
              />
            </label>
            <label>
              写入稳定等待（秒）
              <input
                type="number"
                min="0"
                max="86400"
                value={form.settle_seconds}
                onChange={(e) =>
                  update({ ...form, settle_seconds: Number(e.target.value) })
                }
              />
            </label>
          </details>
          <label className="checkLine">
            <input
              type="checkbox"
              checked={scan}
              onChange={(e) => enable(e.target.checked)}
            />
            保存后立即扫描
          </label>
          <p className="hint">扫描并索引目录和子目录中的影片，不移动源文件。</p>
          {task.error}
        </>
      )}
    </Sheet>
  )
}

type Preview = {
  path: string
  files: number
  movies: number
  bytes: number
  digest: string
}
function DirectoryRule({
  catalog,
  rule,
  close,
  saved,
}: { catalog: Catalog; rule: boolean } & Editor) {
  const [path, choose] = useState(''),
    [mode, select] = useState('group')
  const [browsing, browse] = useState(false),
    [preview, check] = useState<Preview>()
  const task = useTask()
  function pick(value: string) {
    choose(value)
    check(undefined)
    browse(false)
  }
  function inspect() {
    task.run(async () =>
      check(
        await post<Preview>(
          rule ? '/api/directory-preview' : '/api/exclusion-preview',
          { path },
        ),
      ),
    )
  }
  function submit() {
    task.run(async () => {
      if (!preview) return
      await post(rule ? '/api/collection-rule' : '/api/excluded-directories', {
        path: preview.path,
        digest: preview.digest,
        mode,
        enabled: true,
      })
      saved(rule ? '合集规则已生效。' : '目录已排除，原文件保留。')
    })
  }
  return (
    <Sheet
      title={rule ? '目录合集规则' : '排除目录'}
      close={close}
      busy={task.busy}
      footer={
        !browsing && (
          <>
            {preview && (
              <Button onPress={() => check(undefined)}>返回修改</Button>
            )}
            <Button
              className="apply"
              isDisabled={!path || task.busy}
              onPress={preview ? submit : inspect}
            >
              {preview ? (rule ? '应用展示规则' : '确认排除') : '预览范围'}
            </Button>
          </>
        )
      }
    >
      {browsing ? (
        <DirectoryPicker
          initial={path}
          cancel={() => browse(false)}
          apply={pick}
        />
      ) : (
        <>
          <p className="hint">
            {rule
              ? '规则覆盖子目录，目录更深的规则优先。只改变展示，不移动文件或改变影片关系。'
              : '整个目录和子目录将从浏览与扫描中隐藏。恢复后可重扫新增文件。'}
          </p>
          {!preview ? (
            <>
              <Button onPress={() => browse(true)}>选择目录</Button>
              <p>{path}</p>
              {rule && (
                <label>
                  展示规则
                  <select value={mode} onChange={(e) => select(e.target.value)}>
                    {Object.entries(modes).map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {rule &&
                catalog.rules.map((r) => (
                  <button
                    type="button"
                    className="folderRow"
                    key={r.path}
                    onClick={() => {
                      pick(r.path)
                      select(r.mode)
                    }}
                  >
                    {r.path} · {modes[r.mode]}
                  </button>
                ))}
              {!rule &&
                catalog.excluded.map((value) => (
                  <div key={value} className="record">
                    <p>{value}</p>
                    <Button
                      isDisabled={task.busy}
                      onPress={() =>
                        task.run(async () => {
                          await post('/api/excluded-directories', {
                            path: value,
                            enabled: false,
                          })
                          saved('目录已恢复。请在所属媒体库重扫新增文件。')
                        })
                      }
                    >
                      恢复显示
                    </Button>
                  </div>
                ))}
            </>
          ) : (
            <div className="record">
              <h3>{rule ? modes[mode] : '排除目录'}</h3>
              <p>{preview.path}</p>
              <p>
                目录内共 {preview.movies} 部作品 · {preview.files} 个文件 ·{' '}
                {fileSize(preview.bytes)}
              </p>
              {rule &&
                catalog.rules
                  .filter(
                    (r) =>
                      r.path !== path &&
                      r.path.startsWith(
                        path + (path.includes('\\') ? '\\' : '/'),
                      ),
                  )
                  .map((r) => (
                    <p className="hint" key={r.path}>
                      保留更深层规则 · {r.path} · {modes[r.mode]}
                    </p>
                  ))}
            </div>
          )}
          {task.error}
        </>
      )}
    </Sheet>
  )
}

export function Libraries() {
  const catalog = useResource<Catalog>('/api/libraries')
  const health = useResource<Health>('/api/health')
  const [notice, notify] = useState(''),
    [scan, watch] = useState(false)
  const { params, change } = useCriteria()
  const [action, setAction] = useState(params.get('action') || '')
  useEffect(() => {
    if (!action && params.has('action')) change({ action: '' })
  }, [action, params])
  const [current, set] = useState<Library>()
  const task = useTask()
  const location = useLocation()
  const running = health.data?.scan.running
  useEffect(() => {
    if (!scan && !running) return
    const delay = setTimeout(() => {
      health.refresh()
      catalog.refresh()
      if (scan && running === false) watch(false)
    }, 1100)
    return () => clearTimeout(delay)
  }, [scan, health.data])
  function show(value: string, lib?: Library) {
    set(lib)
    setAction(value)
    notify('')
  }
  function close() {
    show('')
  }
  function saved(msg: string, scanning = false) {
    close()
    catalog.refresh()
    health.refresh()
    notify(msg)
    if (scanning) watch(true)
  }
  const data = catalog.data
  return (
    <section className="sheet workPage">
      <PageTitle title="媒体库" context="管理">
        <ReturnLink fallback="/app/manage">返回</ReturnLink>
      </PageTitle>
      <div className="choices">
        <Button onPress={() => show('add')}>导入影片目录</Button>
        <Button onPress={() => show('exclude')}>排除目录</Button>
        <Button onPress={() => show('rules')}>目录合集规则</Button>
      </div>
      {notice && (
        <p role="status" className="hint">
          {notice}
        </p>
      )}
      {task.error}
      {health.data && (
        <p className="hint">
          {health.data.scan.message} · 已处理 {health.data.scan.processed} ·
          错误 {health.data.scan.errors}
        </p>
      )}
      {data ? (
        <>
          {!data.items.length && (
            <p>还没有媒体库。导入已有目录即可开始索引。</p>
          )}
          {data.items.map((lib) => (
            <article key={lib.path} className="record">
              <h3>
                {lib.name} · {lib.online ? '在线' : '离线'}
              </h3>
              <p>
                {lib.file_count} 个文件 · {fileSize(lib.total_size)} ·{' '}
                {lib.missing_count} 个缺失
              </p>
              <p className="hint">
                {automation[lib.automation]} · 上次扫描 {when(lib.last_scan)}
              </p>
              {lib.last_error && <p role="alert">{lib.last_error}</p>}
              <div className="choices">
                <Link
                  className="textLink"
                  to={
                    base + '/files?' + new URLSearchParams({ path: lib.path })
                  }
                  state={{ from: location.pathname }}
                >
                  查看文件
                </Link>
                <Button onPress={() => show('edit', lib)}>配置</Button>
                <Button
                  isDisabled={running || task.busy || !lib.online}
                  onPress={() =>
                    task.run(async () => {
                      const result = await post<{ busy?: boolean }>(
                        '/api/library-scan',
                        { path: lib.path },
                      )
                      notify(
                        result.busy ? '已有扫描正在执行。' : '已请求扫描。',
                      )
                      watch(true)
                      health.refresh()
                    })
                  }
                >
                  重新扫描
                </Button>
              </div>
              <details>
                <summary>目录与更多操作</summary>
                <p>{lib.path}</p>
                <Button onPress={() => show('remove', lib)}>移除媒体库</Button>
              </details>
            </article>
          ))}
          {action === 'add' || (action === 'edit' && current) ? (
            <LibraryEditor current={current} close={close} saved={saved} />
          ) : null}
          {(action === 'exclude' || action === 'rules') && (
            <DirectoryRule
              rule={action === 'rules'}
              catalog={data}
              close={close}
              saved={saved}
            />
          )}
          {action === 'remove' && current && (
            <Sheet
              title="移除媒体库"
              close={close}
              busy={task.busy}
              footer={
                <Button
                  isDisabled={task.busy || running}
                  onPress={() =>
                    task.run(async () => {
                      await post('/api/remove-folder', { path: current.path })
                      saved('已从片库隐藏。')
                    })
                  }
                >
                  确认移除
                </Button>
              }
            >
              <h3>{current.name}</h3>
              <p>{current.path}</p>
              <p>
                将 {current.indexed_count}{' '}
                条索引从片库隐藏，保留索引与原文件。自定义媒体库配置将移除。
              </p>
              {task.error}
            </Sheet>
          )}
        </>
      ) : (
        catalog.status
      )}
    </section>
  )
}

type FileRow = {
  id: number
  title: string
  code: string
  path: string
  size: number
  availability: string
  error: string
}
export function LibraryFiles() {
  const { params, change } = useCriteria(),
    loc = useLocation()
  const path = params.get('path') || ''
  const data = useResource<{
    items: FileRow[]
    total: number
    offset: number
    limit: number
  }>('/api/library-files?' + params)
  return (
    <section className="sheet workPage">
      <PageTitle title={shortPath(path)} context="媒体库文件">
        <ReturnLink fallback={base}>返回媒体库</ReturnLink>
      </PageTitle>
      <div className="toolLine">
        <input
          type="search"
          aria-label="搜索库内文件"
          value={params.get('search') || ''}
          onChange={(e) => change({ search: e.target.value })}
          placeholder="片名或编号"
        />
        <select
          aria-label="文件状态"
          value={params.get('status') || 'all'}
          onChange={(e) => change({ status: e.target.value })}
        >
          {Object.entries({
            all: '全部',
            pending: '待匹配',
            matched: '已匹配',
            missing: '缺失',
            error: '错误',
          }).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {data.data ? (
        <>
          <p className="hint">
            共 {data.data.total} 条
            {data.data.items.length
              ? ' · 本页 ' +
                (data.data.offset + 1) +
                '–' +
                (data.data.offset + data.data.items.length)
              : ''}
          </p>
          {data.data.items.map((row) => (
            <article key={row.id} className="record">
              <Link
                className="textLink"
                id={'library-file-' + row.id}
                to={'/app/film/' + row.id}
                state={{ from: loc.pathname + loc.search }}
              >
                {row.title || row.code || shortPath(row.path)}
              </Link>
              <p className="hint">
                {row.code} · {fileSize(row.size)} ·{' '}
                {row.availability === 'library_offline'
                  ? '库离线'
                  : row.availability === 'indexed_missing'
                    ? '已标记缺失'
                    : '已索引'}
              </p>
              {row.error && <p>{row.error}</p>}
              <details>
                <summary>完整路径</summary>
                <p>{row.path}</p>
              </details>
            </article>
          ))}
          <Pager
            {...data.data}
            onChange={(offset) => change({ offset: String(offset) })}
          />
        </>
      ) : (
        data.status
      )}
    </section>
  )
}

export function EmptyLibrary() {
  const catalog = useResource<Catalog>('/api/libraries'),
    health = useResource<Health>('/api/health')
  if (!catalog.data) return catalog.status
  if (!health.data) return health.status
  return (
    <section className="record">
      <h3>
        {health.data.scan.running
          ? '正在扫描片库'
          : catalog.data.items.length
            ? '没有可展示的影片'
            : '导入第一批影片'}
      </h3>
      <p className="hint">
        {health.data.scan.running
          ? health.data.scan.message
          : catalog.data.items.length
            ? '请检查目录连接、排除规则和最近一次扫描结果。'
            : '扫描并索引目录及子目录，不移动源文件。'}
      </p>
      <Link
        className="textLink"
        to={base + (catalog.data.items.length ? '' : '?action=add')}
        state={{ from: '/app/library' }}
      >
        {catalog.data.items.length ? '查看媒体库' : '导入影片目录'}
      </Link>
    </section>
  )
}
