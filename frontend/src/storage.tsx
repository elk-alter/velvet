import { useEffect, useState } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { Button } from './ui'
import { post, useResource } from './api'
import { DirectoryPicker, shortPath } from './directory'
import { PageTitle, Sheet, useTask, Pager, useCriteria } from './workflow'
import { states, when } from './manage'

export const base = '/app/manage/storage'
export const archive = '/app/manage/archive'
export const org = '/api/organization/'
export const bytes = (n: number) =>
  !Number.isFinite(n)
    ? '未知'
    : n < 1024
      ? n + ' B'
      : n < 1048576
        ? (n / 1024).toFixed(1) + ' KB'
        : n < 1073741824
          ? (n / 1048576).toFixed(1) + ' MB'
          : (n / 1073741824).toFixed(2) + ' GB'
export type Device = {
  id: string
  alias: string
  root: string
  online: boolean
  identity: string
  identity_note: string
  files: number
  capacity?: { free: number; total: number }
  volume?: { filesystem: string }
  latest_snapshot?: {
    state: string
    finished: number
    processed: number
    failed: number
  }
}
export function useDisks() {
  return useResource<{ devices: Device[] }>('/api/storage')
}
export function StorageTitle({ title }: { title: string }) {
  return (
    <PageTitle context="管理 · 硬盘与归档" title={title}>
      <nav className="choices diskNav" aria-label="硬盘与归档">
        {[
          [base, '设备与目录'],
          [archive, '归档与整理'],
          [base + '/tasks', '整理任务'],
        ].map(([to, name]) => (
          <NavLink key={to} end={to === base} to={to}>
            {name}
          </NavLink>
        ))}
      </nav>
    </PageTitle>
  )
}
export function PathInfo({ path, label }: { path: string; label?: string }) {
  const [note, set] = useState('')
  return (
    <details>
      <summary>{label || shortPath(path)}</summary>
      <p>{path}</p>
      <Button
        onPress={async () => {
          try {
            await navigator.clipboard.writeText(path)
            set('已复制')
          } catch {
            set('请选中路径手动复制')
          }
        }}
      >
        复制完整路径
      </Button>{' '}
      <span role="status">{note}</span>
    </details>
  )
}
type Check = {
  state?: string
  alias: string
  identity?: string
  previous_identity?: string
  manual_required?: boolean
  digest?: string
  directory_matches?: boolean
}
function Register({
  disk,
  close,
  done,
}: {
  disk?: Device
  close: () => void
  done: () => void
}) {
  const task = useTask(),
    [path, pick] = useState(''),
    [alias, edit] = useState(''),
    [check, set] = useState<Check>(),
    [agree, confirm] = useState(false)
  const url = '/api/storage/' + (disk ? 'remap' : 'register')
  const mismatch =
    disk && check?.directory_matches === false && !check.manual_required
  return (
    <Sheet
      title={disk ? '重连盘点位置' : '添加盘点目录'}
      close={close}
      busy={task.busy}
    >
      {disk && (
        <article className="record">
          <h3>{disk.alias} · 原位置</h3>
          <p>{disk.root}</p>
          <small>{disk.identity}</small>
        </article>
      )}
      {task.error}
      {!path ? (
        <DirectoryPicker
          cancel={close}
          apply={(p) =>
            task.run(async () => {
              const c = await post<Check>(url + '-preview', {
                id: disk?.id,
                path: p,
              })
              set(c)
              edit(c.alias)
              pick(p)
              confirm(false)
            })
          }
        />
      ) : (
        check && (
          <>
            <PathInfo path={path} label={'候选目录 · ' + shortPath(path)} />
            {disk ? (
              <>
                <p>{check.identity}</p>
                <p>
                  {mismatch
                    ? '目录身份不匹配，不能重连'
                    : check.manual_required
                      ? '无法自动确认目录身份，请核对卷和目录'
                      : '已通过位置核对'}
                </p>
              </>
            ) : check.state === 'registered' ? (
              <p>该目录已登记为 {check.alias}</p>
            ) : (
              <label className="toolLine">
                位置名称
                <input
                  maxLength={100}
                  value={alias}
                  onChange={(e) => edit(e.target.value)}
                />
              </label>
            )}
            {(disk || check.state === 'changed') && !mismatch && (
              <label className="checkLine">
                <input
                  type="checkbox"
                  checked={agree}
                  onChange={(e) => confirm(e.target.checked)}
                />
                {disk
                  ? '我已核对身份，更新原位置绑定'
                  : '我已核对差异，作为新位置登记'}
              </label>
            )}
            <div className="choices">
              <Button onPress={() => pick('')} isDisabled={task.busy}>
                重新选择
              </Button>
              {!mismatch && check.state !== 'registered' && (
                <Button
                  className="apply"
                  isDisabled={
                    task.busy ||
                    !alias.trim() ||
                    Boolean((disk || check.state === 'changed') && !agree)
                  }
                  onPress={() =>
                    task.run(async () => {
                      await post(
                        url,
                        disk
                          ? {
                              id: disk.id,
                              path,
                              identity: check.previous_identity,
                              digest: check.digest,
                              confirmed: true,
                              manual_confirmed: agree,
                            }
                          : { path, alias, new_location: agree },
                      )
                      done()
                    })
                  }
                >
                  {disk ? '确认重连' : '登记位置'}
                </Button>
              )}
            </div>
          </>
        )
      )}
    </Sheet>
  )
}
type Batch = {
  id: string
  state: string
  items: { device: string; state: string; processed: number; failed: number }[]
}
export function Disks() {
  const disks = useDisks(),
    devices = disks.data?.devices || [],
    [edit, setEdit] = useState<Device | 'add'>(),
    [selected, set] = useState<string[]>([]),
    [hash, hashing] = useState(true),
    task = useTask()
  const [batchId, monitor] = useState(''),
    batch = useResource<{ batch: Batch | null }>(
      '/api/storage/scan-batch?id=' + batchId,
    ),
    b = batch.data?.batch
  const running = b?.state === 'running' || b?.state === 'queued'
  useEffect(() => {
    if (!b) return
    if (running) {
      const id = setTimeout(batch.refresh, 650)
      return () => clearTimeout(id)
    }
    disks.refresh()
  }, [b])
  function scan(ids: string[]) {
    task.run(async () => {
      const { id } = await post<{ id: string }>('/api/storage/scan-batch', {
        ids,
        hashing: hash,
      })
      monitor(id)
    })
  }
  return (
    <section className="sheet workPage">
      <StorageTitle title="硬盘管理" />
      <div className="toolLine">
        <Button className="apply" onPress={() => setEdit('add')}>
          添加盘点目录
        </Button>
        <Link className="textLink" to={archive}>
          整理文件
        </Link>
        <Link className="textLink" to={base + '/compare'}>
          跨盘重复与版本比较
        </Link>
      </div>
      {!disks.data ? (
        disks.status
      ) : !devices.length ? (
        <p>登记一个目录后开始盘点，源文件会保留在原位。</p>
      ) : (
        <>
          <div className="choices">
            <label className="checkLine">
              <input
                type="checkbox"
                checked={hash}
                onChange={(e) => hashing(e.target.checked)}
              />
              计算内容指纹
            </label>
            <Button
              isDisabled={running || task.busy || !selected.length}
              onPress={() => scan(selected)}
            >
              盘点选中位置（{selected.length}）
            </Button>
            <Link
              className="textLink"
              to={base + '/files?device=' + (selected.join(',') || 'all')}
            >
              {selected.length ? '查看选中位置' : '查看全部文件'}
            </Link>
          </div>
          {task.error}
          {!batch.data
            ? batch.status
            : b && (
                <div className="record" role="status">
                  <strong>批量盘点 · {states[b.state] || b.state}</strong>
                  {b.items.map((i) => (
                    <p key={i.device}>
                      {devices.find((d) => d.id === i.device)?.alias} ·{' '}
                      {states[i.state] || i.state} · {i.processed} 个文件 ·{' '}
                      {i.failed} 个错误
                    </p>
                  ))}
                </div>
              )}
          <div className="diskGrid">
            {devices.map((d) => (
              <article className="record" key={d.id}>
                <h3>
                  {d.alias} · {d.online ? '在线' : '离线'}
                </h3>
                <p className="hint">
                  {d.files} 个文件 ·{' '}
                  {d.latest_snapshot
                    ? when(d.latest_snapshot.finished) +
                      ' ' +
                      states[d.latest_snapshot.state]
                    : '尚未盘点'}
                </p>
                <PathInfo path={d.root} />
                <p>
                  {d.volume?.filesystem}{' '}
                  {d.capacity && bytes(d.capacity.free) + ' 可用'}
                </p>
                <small>{d.identity_note}</small>
                <label className="checkLine">
                  <input
                    type="checkbox"
                    checked={selected.includes(d.id)}
                    onChange={(e) =>
                      set(
                        e.target.checked
                          ? [...selected, d.id]
                          : selected.filter((id) => id !== d.id),
                      )
                    }
                  />
                  选中 {d.alias}
                </label>
                <div className="choices">
                  <Button
                    isDisabled={!d.online || running || task.busy}
                    onPress={() => scan([d.id])}
                  >
                    盘点
                  </Button>
                  <Link
                    className="textLink"
                    to={base + '/files?device=' + d.id}
                  >
                    查看本盘文件
                  </Link>
                  <Link className="textLink" to={archive + '?device=' + d.id}>
                    整理此盘
                  </Link>
                  <Button onPress={() => setEdit(d)}>重连位置</Button>
                </div>
              </article>
            ))}
          </div>
        </>
      )}
      {edit && (
        <Register
          disk={edit === 'add' ? undefined : edit}
          close={() => setEdit(undefined)}
          done={() => {
            setEdit(undefined)
            disks.refresh()
          }}
        />
      )}
    </section>
  )
}
type Compared = {
  path: string
  device_id: string
  relative_path: string
  size: number
  subtitles: string[]
  preference: { preferred: number; note: string }
  video_id?: number
  metadata: { code?: string; resolution?: string }
}
function Preference({
  file,
  refresh,
}: {
  file: Compared
  refresh: () => void
}) {
  const task = useTask(),
    [note, set] = useState(file.preference.note),
    preferred = !!file.preference.preferred
  return (
    <div className="record">
      <PathInfo path={file.path} />
      <p>
        {file.metadata.code} · {bytes(file.size)} ·{' '}
        {file.subtitles.join(' / ') || '未发现独立字幕'}
      </p>
      <div className="toolLine">
        <input
          aria-label="保留理由"
          placeholder="保留理由（可选）"
          value={note}
          onChange={(e) => set(e.target.value)}
        />
        <Button
          aria-pressed={preferred}
          isDisabled={task.busy}
          onPress={() =>
            task.run(async () => {
              await post('/api/storage/prefer', {
                id: file.device_id,
                relative: file.relative_path,
                preferred: !preferred,
                note,
              })
              refresh()
            })
          }
        >
          {preferred ? '取消优先保留' : '优先保留'}
        </Button>
        {file.video_id && (
          <Link
            className="textLink"
            state={{ from: true }}
            to={base + '/video?id=' + file.video_id}
          >
            物理位置
          </Link>
        )}
      </div>
      {task.error}
    </div>
  )
}
export function DiskCompare() {
  const { params, change } = useCriteria(),
    list = useResource<{
      groups: { kind: string; key: string; files: Compared[] }[]
      total: number
      offset: number
    }>(
      '/api/storage/comparisons?offset=' + (Number(params.get('offset')) || 0),
    ),
    d = list.data
  return (
    <section className="sheet workPage">
      <StorageTitle title="跨盘重复与版本比较" />
      <p className="hint">
        对比最近一次盘点结果。相同指纹仅代表盘点时内容一致。保留偏好不会删除或移动文件。
      </p>
      {!d ? (
        list.status
      ) : (
        <>
          <p>{d.total} 组</p>
          {d.groups.map((g) => (
            <article key={g.kind + g.files[0].path} className="record">
              <h3>
                {g.kind === 'exact' ? '历史指纹相同' : g.key + ' · 同编号候选'}{' '}
                · {g.files.length} 个位置
              </h3>
              {g.files.map((f) => (
                <Preference file={f} key={f.path} refresh={list.refresh} />
              ))}
            </article>
          ))}
          <Pager
            {...d}
            limit={100}
            onChange={(o) => change({ offset: String(o) })}
          />
        </>
      )}
    </section>
  )
}
