import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from './ui'
import { PageTitle, ReturnLink, Sheet, useTask } from './workflow'
import { post, useResource } from './api'

export const access = document.documentElement.dataset.access
type Setup = {
  running: boolean
  address: string
  reason: string
  viewer_enabled: boolean
  isolated?: boolean
  dependencies: boolean
  network_error: string
  interfaces: { address: string; name: string }[]
  libraries: { path: string; name: string }[]
  default_port: number
  fingerprint: string
}

export function Access() {
  const { data, refresh, status } = useResource<Setup>('/api/lan/setup')
  const task = useTask()
  const [sharing, share] = useState(false),
    [roots, choose] = useState<string[]>([]),
    [notice, setNotice] = useState(''),
    [stop, ask] = useState(false)
  async function enable(fields: FormData) {
    setNotice('')
    const body = {
      action: 'start-managed',
      address: fields.get('address'),
      port: data?.isolated ? 0 : Number(fields.get('port')),
      username: fields.get('username'),
      password: fields.get('password'),
      viewer: sharing
        ? {
            username: fields.get('guest'),
            password: fields.get('secret'),
            roots,
          }
        : undefined,
    }
    await post('/api/lan/control', body)
    refresh()
  }
  return (
    <section className="sheet workPage">
      <PageTitle title="隐私与局域网访问" context="常规设置">
        <ReturnLink fallback="/app/manage/settings">返回常规设置</ReturnLink>
      </PageTitle>
      <p className="hint">
        顶栏隐私开关遮住封面和预览，标题仍可见。它不会修改访问权限。
      </p>
      {!data ? (
        status
      ) : (
        <>
          <section className="record">
            <h3>主机访问 · {data.running ? '已启用' : '未启用'}</h3>
            {data.isolated && (
              <p>
                仅本机 HTTPS
                演练，使用临时证书与合成片库。请设置专用测试口令。其他设备无法访问。
              </p>
            )}
            {data.running ? (
              <>
                <p>
                  {data.viewer_enabled
                    ? '管理员与指定媒体库的只读观看者可登录'
                    : '仅管理员可登录'}
                </p>
                <div className="choices">
                  <a
                    className="textLink"
                    href={data.address}
                    rel="noreferrer"
                    target="_blank"
                  >
                    {data.address}
                  </a>
                  <Button
                    onPress={() =>
                      task.run(async () => {
                        await navigator.clipboard.writeText(data.address)
                        setNotice('已复制观看地址')
                      })
                    }
                  >
                    复制地址
                  </Button>
                  <Button onPress={() => ask(true)}>关闭访问</Button>
                </div>
                <p role="status">{notice}</p>
                <details>
                  <summary>核对 HTTPS 指纹</summary>
                  <p>{data.fingerprint}</p>
                </details>
              </>
            ) : (
              <p className="hint">
                {data.reason ||
                  data.network_error ||
                  '启用后会在这里显示访问地址。'}
              </p>
            )}
          </section>
          {!data.running && (
            <form
              className="accessForm"
              onSubmit={(e) => {
                e.preventDefault()
                const fields = new FormData(e.currentTarget)
                void task.run(() => enable(fields))
              }}
            >
              <fieldset className="record" disabled={task.busy}>
                <h3>管理员</h3>
                <p>可管理整个合成片库，包括整理任务。访问管理仅限本机。</p>
                <label>
                  访问地址
                  <select required name="address">
                    {data.interfaces.map((i) => (
                      <option key={i.address} value={i.address}>
                        {i.name} · {i.address}
                      </option>
                    ))}
                  </select>
                </label>
                {!data.isolated && (
                  <label>
                    端口
                    <input
                      type="number"
                      name="port"
                      min={1}
                      max={65535}
                      defaultValue={data.default_port}
                      required
                    />
                  </label>
                )}
                <label>
                  管理员账号
                  <input
                    required
                    name="username"
                    maxLength={64}
                    autoComplete="off"
                  />
                </label>
                <label>
                  管理员密码
                  <input
                    required
                    type="password"
                    name="password"
                    autoComplete="new-password"
                    maxLength={128}
                  />
                </label>
                <p className="hint">6 位数字或 12–128 个字符。</p>
              </fieldset>
              <fieldset className="record" disabled={task.busy}>
                <h3>只读观看者</h3>
                <label className="checkLine">
                  <input
                    type="checkbox"
                    checked={sharing}
                    onChange={(e) => share(e.target.checked)}
                  />
                  启用只读分享
                </label>
                {sharing && (
                  <>
                    <p>
                      只读账号只能浏览和播放选中媒体库的内容。请使用独立密码。
                    </p>
                    <label>
                      观看账号
                      <input
                        name="guest"
                        required
                        maxLength={64}
                        autoComplete="off"
                      />
                    </label>
                    <label>
                      观看密码
                      <input
                        name="secret"
                        type="password"
                        required
                        minLength={12}
                        maxLength={128}
                        autoComplete="new-password"
                      />
                    </label>
                    <p className="hint">12–128 个字符。至少选择一个媒体库。</p>
                    {data.libraries.map((item) => (
                      <label className="checkLine" key={item.path}>
                        <input
                          type="checkbox"
                          checked={roots.includes(item.path)}
                          onChange={(e) =>
                            choose(
                              e.target.checked
                                ? [...roots, item.path]
                                : roots.filter((path) => path !== item.path),
                            )
                          }
                        />
                        {item.name}
                      </label>
                    ))}
                  </>
                )}
              </fieldset>
              {!data.dependencies && (
                <p>请在主机安装 HTTPS 依赖 requirements-lan.txt。</p>
              )}
              <Button
                type="submit"
                isDisabled={
                  !data.dependencies ||
                  !data.interfaces.length ||
                  task.busy ||
                  (sharing && !roots.length)
                }
              >
                启用 HTTPS 访问
              </Button>
            </form>
          )}
          {stop ? (
            <Sheet
              title="关闭访问"
              close={() => ask(false)}
              busy={task.busy}
              footer={
                <Button
                  isDisabled={task.busy}
                  onPress={() =>
                    task.run(async () => {
                      await post('/api/lan/control', { action: 'stop' })
                      ask(false)
                      share(false)
                      choose([])
                      setNotice('')
                      refresh()
                    })
                  }
                >
                  确认关闭访问
                </Button>
              }
            >
              <p>当前管理员和观看者的远程播放都会中断，旧地址将不可用。</p>
              {task.error}
            </Sheet>
          ) : (
            task.error
          )}
        </>
      )}
    </section>
  )
}

export function Login() {
  const task = useTask()
  const password = useRef<HTMLInputElement>(null)
  async function login(fields: FormData) {
    const body = new URLSearchParams()
    fields.forEach((v, k) => body.set(k, String(v)))
    const r = await fetch('/api/lan/session', { method: 'POST', body })
    if (!r.ok) {
      if (password.current) {
        password.current.value = ''
        password.current.focus()
      }
      throw new Error(
        '无法登录，请重新输入账号和密码。多次失败请稍后重试，或联系主机拥有者。',
      )
    }
    if (location.pathname === '/app/login' || location.pathname === '/lan-login')
      location.replace('/')
    else location.reload()
  }
  return (
    <div className="shell">
      <main className="sessionPage">
        <form
          className="sheet workPage record accessForm"
          onSubmit={(e) => {
            e.preventDefault()
            const fields = new FormData(e.currentTarget)
            void task.run(() => login(fields))
          }}
        >
          <div className="brand">
            <i>V</i>
            <b>Velvet</b>
          </div>
          <h1>登录片库</h1>
          <p className="hint">请使用 Velvet 主机提供的账号。</p>
          <label>
            账号
            <input
              required
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              maxLength={64}
            />
          </label>
          <label>
            密码
            <input
              required
              type="password"
              name="password"
              ref={password}
              autoComplete="current-password"
              maxLength={128}
            />
          </label>
          <label className="checkLine">
            <input name="remember" type="checkbox" value="1" />
            在此设备保持登录 30 天
          </label>
          <p className="hint">仅在自己的设备上勾选。</p>
          {task.error}
          <Button type="submit" isDisabled={task.busy}>
            {task.busy ? '正在登录…' : '登录'}
          </Button>
        </form>
      </main>
    </div>
  )
}

export function SessionBoundary({ children }: { children: ReactNode }) {
  const [ended, end] = useState('')
  useEffect(() => {
    if (!access || access === 'login') return
    let disposed = false,
      inflight = false
    const check = async () => {
      if (inflight || disposed) return
      inflight = true
      try {
        const r = await fetch('/api/lan/whoami', {
          cache: 'no-store',
          signal: AbortSignal.timeout(4500),
        })
        const session = r.ok ? await r.json() : null
        if (
          !disposed &&
          session?.session !== document.documentElement.dataset.session
        )
          end('登录已失效，请重新登录。')
      } catch {
        if (!disposed) end('主机连接已断开，已停止播放。')
      } finally {
        inflight = false
      }
    }
    const logout = () => {
      end('已停止播放，正在退出。')
      void fetch('/api/lan/logout', { method: 'POST' })
        .then((r) => {
          if (r.ok) location.replace('/app/login')
          else end('退出未完成，请重试。')
        })
        .catch(() => end('网络中断，退出未完成。请恢复连接后重试。'))
    }
    const timer = setInterval(check, 5000)
    window.addEventListener('focus', check)
    window.addEventListener('pageshow', check)
    window.addEventListener('velvet-logout', logout)
    document.addEventListener('visibilitychange', check)
    return () => {
      disposed = true
      clearInterval(timer)
      window.removeEventListener('focus', check)
      window.removeEventListener('pageshow', check)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('velvet-logout', logout)
    }
  }, [])
  if (ended)
    return (
      <div className="shell">
        <main className="sessionPage">
          <section className="record">
            <p role="alert">{ended}</p>
            {ended.includes('未完成') ? (
              <Button onPress={signOut}>重试退出</Button>
            ) : (
              <a className="textLink" href="/">
                重新连接
              </a>
            )}
          </section>
        </main>
      </div>
    )
  return children
}
export function signOut() {
  window.dispatchEvent(new Event('velvet-logout'))
}
