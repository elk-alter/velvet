import { useState, useEffect } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Button } from './ui'
import { post, useResource } from './api'
import { PageTitle, Sheet, useTask, useCriteria, ReturnLink } from './workflow'
import { scrape, ScrapeLinks } from './scrape'
import { when } from './manage'
type Source = { id: string; url: string; native_enabled: boolean }
type Catalog = {
  items: Source[]
  order: string[]
  recommended: string[]
  priorities: Record<string, string[]>
  automatic: boolean
  proxy_enabled: boolean
  strategy: string
}
type Site = {
  id: string
  base_url: string
  timeout: number
  retries: number
  cookie_configured: boolean
  token_configured: boolean
}
type Check = {
  source_id: string
  status: string
  reason: string
  elapsed_ms: number | null
  http_status?: number
}
type Report = {
  running: boolean
  checked_at: number
  items: Check[]
  proxy_enabled: boolean
}
const fields: Record<string, string> = {
  title: '标题',
  actors: '演员',
  tags: '类别',
  studio: '厂商',
  release: '日期',
  plot: '简介',
  poster_urls: '海报',
  thumb_urls: '缩略图',
  runtime: '时长',
  series: '系列',
  directors: '导演',
  publisher: '发行商',
}
const reasons: Record<string, string> = {
  login_required: '需登录',
  disabled: '未启用',
  timeout: '连接超时',
  blocked: '来源拦截',
  unexpected_response: '响应格式异常',
  network_error: '网络错误',
  rate_limited: '来源限流',
  local_mirror: '本地镜像',
  depends_on_studio: '依赖片商',
  unknown_source: '未知来源',
}
const descriptions: Record<string, string> = {
  pending: '等待检测',
  ok: '连接正常，匹配情况未知',
  failed: '连接失败',
  skipped: '未执行检测',
}
function Header({ title }: { title: string }) {
  const loc = useLocation(),
    from = String(loc.state?.from || '')
  return (
    <>
      <PageTitle title={title} context="管理 · 刮削中心">
        <ReturnLink fallback={scrape}>
          {from.includes('/sources')
            ? '返回来源管理'
            : from.includes('/transport')
              ? '返回网络设置'
              : '返回刮削任务'}
        </ReturnLink>
      </PageTitle>
      <ScrapeLinks />
    </>
  )
}
function Order({
  catalog,
  close,
  done,
}: {
  catalog: Catalog
  close: () => void
  done: () => void
}) {
  const [list, set] = useState(catalog.order),
    [priorities, edit] = useState(catalog.priorities),
    [key, field] = useState(''),
    [info, tell] = useState(''),
    task = useTask()
  const order = key ? priorities[key] || [] : list,
    dirty =
      JSON.stringify([list, priorities]) !==
      JSON.stringify([catalog.order, catalog.priorities])
  const remaining = (key ? list : catalog.items.map((s) => s.id)).filter(
    (id) => !order.includes(id),
  )
  function move(id: string, pos: number) {
    const next = order.filter((v) => v !== id)
    if (pos >= 0) next.splice(pos, 0, id)
    if (key) edit({ ...priorities, [key]: next })
    else {
      set(next)
      if (pos < 0)
        edit(
          Object.fromEntries(
            Object.entries(priorities).map(([k, v]) => [
              k,
              v.filter((val) => val !== id),
            ]),
          ),
        )
    }
    tell(id + (pos < 0 ? ' 已移除' : ' 已移至第 ' + (pos + 1) + ' 位'))
  }
  return (
    <Sheet
      title="来源顺序与字段择优"
      close={close}
      dirty={dirty}
      busy={task.busy}
      footer={
        <div className="choices">
          <span>{dirty ? '有未保存的更改' : '尚未修改'}</span>
          <Button
            className="apply"
            isDisabled={!dirty || task.busy || !list.length}
            onPress={() =>
              task.run(async () => {
                await post('/api/scraping-options', {
                  sources: list,
                  field_priority: Object.fromEntries(
                    Object.entries(priorities).filter(([, v]) => v.length),
                  ),
                })
                done()
              })
            }
          >
            保存全部顺序
          </Button>
        </div>
      }
    >
      <p>
        保存后使用自定义顺序。未指定字段按默认顺序处理。移除来源会同时移除它的字段偏好。
      </p>
      <div className="toolLine">
        <select
          aria-label="排序范围"
          value={key}
          onChange={(e) => field(e.target.value)}
        >
          <option value="">默认顺序</option>
          {Object.entries(fields).map(([k, t]) => (
            <option key={k} value={k}>
              字段择优 · {t}
            </option>
          ))}
        </select>
        <select
          aria-label="添加来源"
          value=""
          disabled={!remaining.length || task.busy}
          onChange={(e) => move(e.target.value, order.length)}
        >
          <option value="">添加来源</option>
          {remaining.map((id) => (
            <option key={id}>{id}</option>
          ))}
        </select>
      </div>
      {task.error}
      <p role="status">{info}</p>
      {!order.length && <p>{key ? '沿用默认顺序' : '至少启用一个来源'}</p>}
      {order.map((id, i) => (
        <article key={id} className="record">
          <strong>
            {i + 1} · {id}
          </strong>
          <div className="choices">
            <Button
              isDisabled={i === 0 || task.busy}
              onPress={() => move(id, i - 1)}
            >
              上移
            </Button>
            <Button
              isDisabled={i === order.length - 1 || task.busy}
              onPress={() => move(id, i + 1)}
            >
              下移
            </Button>
            <Button
              isDisabled={i === 0 || task.busy}
              onPress={() => move(id, 0)}
            >
              置顶
            </Button>
            <select
              disabled={task.busy}
              aria-label={'移动 ' + id + ' 到第几位'}
              value={i}
              onChange={(e) => move(id, Number(e.target.value))}
            >
              {order.map((_, n) => (
                <option key={n} value={n}>
                  第 {n + 1} 位
                </option>
              ))}
            </select>
            <Button isDisabled={task.busy} onPress={() => move(id, -1)}>
              移除
            </Button>
          </div>
        </article>
      ))}
    </Sheet>
  )
}
export function Sources() {
  const { params, change } = useCriteria()
  const dismiss = () => {
    open('')
    if (params.has('order')) change({ order: '' })
  }
  const catalog = useResource<Catalog>('/api/source-catalog'),
    d = catalog.data,
    net = useResource<Report>('/api/network'),
    task = useTask()
  const [search, edit] = useState(''),
    [enabled, only] = useState(false),
    [dialog, open] = useState(params.get('order') === '1' ? 'order' : ''),
    [notice, tell] = useState('')
  const from = { from: scrape + '/sources' }
  return (
    <section className="sheet workPage">
      <Header title="来源管理" />
      {!d ? (
        catalog.status
      ) : (
        <>
          <p className="hint">
            已启用 {d.order.length} 个来源 · 最近检测连通{' '}
            {net.data?.items.filter(
              (i) => i.status === 'ok' && d.order.includes(i.source_id),
            ).length || 0}{' '}
            个 · {d.strategy === 'auto' ? '智能调度' : '自定义顺序'}
            。隔离候选仅使用模拟网络。
          </p>
          <div className="choices">
            <Button onPress={() => open('order')}>调整来源与字段</Button>
            <Button onPress={() => open('recommend')}>预览推荐来源</Button>
            <Link className="textLink" state={from} to={scrape + '/transport'}>
              执行与网络
            </Link>
          </div>
          <div className="toolLine">
            <input
              type="search"
              value={search}
              onChange={(e) => edit(e.target.value)}
              placeholder="查找来源或域名"
              aria-label="查找来源"
            />
            <label className="checkLine">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => only(e.target.checked)}
              />
              仅已启用
            </label>
          </div>
          {notice && <p role="status">{notice}</p>}
          <div className="diskGrid">
            {d.items
              .filter(
                (s) =>
                  (!enabled || s.native_enabled) &&
                  (s.id + ' ' + s.url)
                    .toLowerCase()
                    .includes(search.trim().toLowerCase()),
              )
              .sort(
                (a, b) =>
                  (d.order.indexOf(a.id) + 1 || 100) -
                  (d.order.indexOf(b.id) + 1 || 100),
              )
              .map((s) => {
                const c = net.data?.items.find((i) => i.source_id === s.id)
                return (
                  <article key={s.id} className="record">
                    <h3>
                      {s.id} · {s.native_enabled ? '已启用' : '未启用'}
                    </h3>
                    <p className="hint">{s.url || '由来源自动选择'}</p>
                    <p>{c ? descriptions[c.status] : '尚未检测'}</p>
                    <div className="choices">
                      <Link
                        className="textLink"
                        state={from}
                        to={scrape + '/credentials?site=' + s.id}
                      >
                        站点凭据
                      </Link>
                      <Link
                        className="textLink"
                        state={from}
                        to={scrape + '/network?site=' + s.id}
                      >
                        检测此来源
                      </Link>
                    </div>
                  </article>
                )
              })}
          </div>
          {dialog === 'order' && (
            <Order
              catalog={d}
              close={dismiss}
              done={() => {
                dismiss()
                tell('来源顺序已保存')
                catalog.refresh()
              }}
            />
          )}
          {dialog === 'recommend' && (
            <Sheet title="核对推荐来源" close={() => open('')} busy={task.busy}>
              <p>将启用智能调度并恢复推荐默认顺序。</p>
              <p>
                启用 ·{' '}
                {d.recommended
                  .filter((id) => !d.order.includes(id))
                  .join('、') || '无'}
              </p>
              <p>
                停用 ·{' '}
                {d.order
                  .filter((id) => !d.recommended.includes(id))
                  .join('、') || '无'}
              </p>
              <details>
                <summary>推荐顺序</summary>
                {d.recommended.join(' → ')}
              </details>
              {task.error}
              <Button
                isDisabled={task.busy}
                onPress={() =>
                  task.run(async () => {
                    await post('/api/scrape/recommended', {})
                    catalog.refresh()
                    open('')
                    tell('已恢复推荐顺序')
                  })
                }
              >
                应用推荐来源
              </Button>
            </Sheet>
          )}
        </>
      )}
    </section>
  )
}
function Connection({ site, refresh }: { site: Site; refresh: () => void }) {
  const [address, set] = useState(site.base_url),
    [timeout, wait] = useState(site.timeout),
    [retries, retry] = useState(site.retries),
    [cookie, enter] = useState(''),
    [token, auth] = useState(''),
    [clear, ask] = useState(''),
    [notice, tell] = useState(''),
    task = useTask()
  function save(remove = '') {
    task.run(async () => {
      await post('/api/scrape-sites', {
        source: site.id,
        base_url: remove ? site.base_url : address,
        timeout: remove ? site.timeout : timeout,
        retries: remove ? site.retries : retries,
        cookie: remove ? '' : cookie,
        api_token: remove ? '' : token,
        clear_cookie: remove === 'cookie',
        clear_api_token: remove === 'token',
      })
      enter('')
      auth('')
      ask('')
      tell(remove ? '凭据已清除' : '连接设置已保存')
      refresh()
    })
  }
  return (
    <article className="record">
      <h3>{site.id} · 连接设置</h3>
      <fieldset className="diskRules" disabled={task.busy}>
        <label>
          自定义 HTTPS 地址
          <input
            value={address}
            onChange={(e) => set(e.target.value)}
            placeholder="留空使用默认地址"
          />
        </label>
        <div className="toolLine">
          <label>
            超时（秒）
            <input
              type="number"
              min={5}
              max={60}
              value={timeout}
              onChange={(e) => wait(Number(e.target.value))}
            />
          </label>
          <label>
            重试次数
            <input
              type="number"
              min={0}
              max={2}
              value={retries}
              onChange={(e) => retry(Number(e.target.value))}
            />
          </label>
        </div>
        <h3>登录 Cookie</h3>
        <p className="hint">
          只填测试值。留空保留原凭据，已保存的内容不会回显。
        </p>
        <label>
          Cookie · {site.cookie_configured ? '已配置' : '未配置'}
          <input
            aria-label="测试 Cookie"
            type="password"
            autoComplete="off"
            value={cookie}
            onChange={(e) => enter(e.target.value)}
          />
        </label>
        {site.cookie_configured && (
          <Button onPress={() => ask('cookie')}>清除 Cookie</Button>
        )}
        {site.id === 'theporndb' && (
          <>
            <label>
              API Token · {site.token_configured ? '已配置' : '未配置'}
              <input
                autoComplete="off"
                type="password"
                value={token}
                onChange={(e) => auth(e.target.value)}
              />
            </label>
            {site.token_configured && (
              <Button onPress={() => ask('token')}>清除 Token</Button>
            )}
          </>
        )}
      </fieldset>
      {!clear && task.error}
      <p role="status">{notice}</p>
      <Button className="apply" isDisabled={task.busy} onPress={() => save()}>
        保存连接设置
      </Button>
      {clear && (
        <Sheet busy={task.busy} title="清除站点凭据" close={() => ask('')}>
          <p>
            清除 {site.id} 的 {clear === 'cookie' ? 'Cookie' : 'Token'}{' '}
            后需要重新填写。
          </p>
          {task.error}
          <Button onPress={() => ask('')} isDisabled={task.busy}>
            取消
          </Button>
          <Button isDisabled={task.busy} onPress={() => save(clear)}>
            确认清除
          </Button>
        </Sheet>
      )}
    </article>
  )
}
export function Credentials() {
  const { params, change } = useCriteria(),
    list = useResource<{ items: Site[] }>('/api/scrape-sites'),
    items = list.data?.items,
    site = items?.find((i) => i.id === params.get('site')) || items?.[0]
  return (
    <section className="sheet workPage">
      <Header title="站点凭据" />
      {site ? (
        <>
          <div className="toolLine">
            <select
              aria-label="来源站点"
              value={site.id}
              onChange={(e) => change({ site: e.target.value })}
            >
              {items!.map((i) => (
                <option key={i.id}>{i.id}</option>
              ))}
            </select>
          </div>
          <Connection key={site.id} site={site} refresh={list.refresh} />
        </>
      ) : (
        list.status
      )}
    </section>
  )
}
function TransportEditor({
  catalog: d,
  refresh,
}: {
  catalog: Catalog
  refresh: () => void
}) {
  const [mode, change] = useState(d.proxy_enabled ? 'custom' : 'system'),
    [proxy, edit] = useState(''),
    [automatic, auto] = useState(d.automatic),
    [notice, tell] = useState(''),
    task = useTask()
  function save() {
    task.run(async () => {
      tell('')
      await post(
        '/api/amane-settings',
        mode === 'system'
          ? { proxy: '' }
          : proxy.trim()
            ? { proxy: proxy.trim() }
            : { engine: 'builtin' },
      )
      if (automatic !== d.automatic)
        await post('/api/auto-scrape', { enabled: automatic })
      refresh()
      edit('')
      tell('已保存')
    })
  }
  return (
    <article className="record">
      <h3>当前生效 · {d.proxy_enabled ? '自定义代理' : '系统网络'}</h3>
      <fieldset disabled={task.busy} className="diskRules">
        <label className="checkLine">
          <input
            type="checkbox"
            checked={automatic}
            onChange={(e) => auto(e.target.checked)}
          />
          自动刮削
        </label>
        <p className="hint">隔离候选只保存配置，不启动联网调度。</p>
        <label>
          网络方式
          <select value={mode} onChange={(e) => change(e.target.value)}>
            <option value="system">系统网络</option>
            <option value="custom">自定义代理</option>
          </select>
        </label>
        {mode === 'custom' && (
          <label>
            代理地址
            <input
              value={proxy}
              onChange={(e) => edit(e.target.value)}
              placeholder={
                d.proxy_enabled
                  ? '留空保留已保存地址'
                  : '例如 http://127.0.0.1:8080'
              }
            />
          </label>
        )}
      </fieldset>
      {task.error}
      <div className="toolLine">
        <Button
          isDisabled={
            task.busy ||
            (mode === 'custom' && !proxy.trim() && !d.proxy_enabled)
          }
          onPress={save}
        >
          {task.busy ? '保存中…' : '保存网络设置'}
        </Button>
        <span role="status">{notice}</span>
        <Link
          state={{ from: scrape + '/transport' }}
          className="textLink"
          to={scrape + '/network'}
        >
          检测已保存配置
        </Link>
      </div>
    </article>
  )
}
export function Transport() {
  const config = useResource<Catalog>('/api/source-catalog')
  return (
    <section className="sheet workPage">
      <Header title="刮削执行与网络" />
      {config.data ? (
        <TransportEditor catalog={config.data} refresh={config.refresh} />
      ) : (
        config.status
      )}
    </section>
  )
}
export function Network() {
  const { params } = useCriteria(),
    loc = useLocation(),
    site = params.get('site'),
    report = useResource<Report>('/api/network'),
    d = report.data,
    task = useTask()
  useEffect(() => {
    if (!d?.running) return
    const t = setTimeout(report.refresh, 650)
    return () => clearTimeout(t)
  }, [d])
  return (
    <section className="sheet workPage">
      <Header title="网络检测" />
      <p className="hint">
        离线演示 · 结果为合成样本。检测连接只验证来源响应，不保证能匹配到影片。
      </p>
      <div className="toolLine">
        <Button
          className="apply"
          isDisabled={d?.running || task.busy}
          onPress={() =>
            task.run(async () => {
              await post(
                '/api/network/check',
                site ? { source_ids: [site] } : {},
              )
              report.refresh()
            })
          }
        >
          {d?.running ? '正在检测…' : site ? '检测 ' + site : '检测已启用来源'}
        </Button>
        <Link
          className="textLink"
          state={{ from: loc.pathname + loc.search }}
          to={scrape + '/transport'}
        >
          执行与网络
        </Link>
      </div>
      {task.error}
      {!d ? (
        report.status
      ) : !d.items.length ? (
        <p>尚未检测</p>
      ) : (
        <>
          <p>
            上次检测 · {when(d.checked_at)} ·{' '}
            {d.proxy_enabled ? '自定义代理' : '系统网络'}
          </p>
          <div className="diskGrid">
            {d.items.map((i) => (
              <article key={i.source_id} className="record">
                <h3>{i.source_id}</h3>
                <p>
                  {descriptions[i.status]}{' '}
                  {i.reason && (reasons[i.reason] || i.reason)}
                </p>
                <p className="hint">
                  {i.http_status && 'HTTP ' + i.http_status}{' '}
                  {i.elapsed_ms != null && i.elapsed_ms + ' ms'}
                </p>
                {i.reason === 'login_required' && (
                  <Link
                    className="textLink"
                    to={scrape + '/credentials?site=' + i.source_id}
                    state={{ from: loc.pathname }}
                  >
                    站点凭据
                  </Link>
                )}
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  )
}
