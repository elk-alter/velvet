import { useEffect, useState } from 'react'
import { useLocation, useNavigate, Link } from 'react-router-dom'
import { Button } from './ui'
import { post, request } from './api'
import { DirectoryPicker, shortPath } from './directory'
import {
  archive,
  base,
  bytes,
  org,
  PathInfo,
  StorageTitle,
  useDisks,
} from './storage'
import {
  Consent,
  Transfer,
  Capacity,
  PlanReview,
  taskPath,
  type Entry,
  type Space,
} from './plan-review'
import { Pager, ReturnLink, Sheet, useCriteria, useTask } from './workflow'
import type { Inventory, Selection } from './disk-files'

type Scope = { snapshot: string; selected: Selection }
type Summary = {
  total: number
  bytes: number
  devices: { alias: string; files: number; online: boolean }[]
}
type Batch = {
  digest: string
  total: number
  eligible: number
  review: number
  space: Space
  migration: {
    count: number
    same_volume: boolean
    operation: string
    source_root: string
    target_root: string
  }
  items: { relative: string; reason: string; in_migration: boolean }[]
}
type Migration = {
  id: string
  digest: string
  source_root: string
  target_root: string
  source_volume: string
  target_volume: string
  same_volume: boolean
  operation: string
  total: number
  offset: number
  videos: number
  attachments: number
  retained: Entry[]
  items: Entry[]
  deferred: number
}
const auto = org + 'auto-archive/'
function Migrate({
  initial,
  close,
}: {
  initial: Migration
  close: () => void
}) {
  const [d, set] = useState(initial),
    task = useTask(),
    nav = useNavigate()
  return (
    <Sheet
      title="核对本批迁移清单"
      close={() => {
        if (!task.busy) close()
      }}
      footer={
        <Consent
          busy={task.busy}
          back={close}
          label={'确认迁移 ' + d.videos + ' 个视频'}
          submit={() =>
            task.run(async () => {
              const result = await post<{ job: string }>(
                auto + 'migration-approve',
                { id: d.id, digest: d.digest, confirmed: true },
              )
              close()
              nav(taskPath + result.job)
            })
          }
        />
      }
    >
      <h3>
        {d.operation === 'move'
          ? '同盘移动'
          : d.same_volume
            ? '同盘校验迁移'
            : '跨盘校验迁移'}{' '}
        · {d.videos} 个视频移出原目录
      </h3>
      <p>
        {d.attachments} 个附件随迁，{d.retained.length} 项保留原位。
        {d.operation === 'copy' &&
          '复制后须通过校验和后续清理，空间不会立即释放。'}
      </p>
      <PathInfo
        path={d.source_root}
        label={'来源 · ' + shortPath(d.source_root)}
      />
      <PathInfo
        path={d.target_root}
        label={'目标 · ' + shortPath(d.target_root)}
      />
      <p className="hint">
        在整理任务中查看进度和恢复条件。
        {d.deferred > 0 && '另有 ' + d.deferred + ' 项暂缓。'}
      </p>
      {task.error}
      {d.items.map((i) => (
        <Transfer key={i.source} item={i} />
      ))}
      <Pager
        {...d}
        limit={50}
        onChange={(offset) =>
          task.run(async () =>
            set(
              await post<Migration>(auto + 'migration-page', {
                id: d.id,
                offset,
              }),
            ),
          )
        }
      />
      {d.retained.length > 0 && (
        <details>
          <summary>保留原位 · {d.retained.length} 项</summary>
          {d.retained.map((i) => (
            <p key={i.source}>{i.source}</p>
          ))}
        </details>
      )}
      <details>
        <summary>卷标识</summary>
        <p>{d.source_volume}</p>
        <p>{d.target_volume}</p>
      </details>
    </Sheet>
  )
}
function BatchPreview({
  batch,
  args,
  back,
}: {
  batch: Batch
  args: object
  back: () => void
}) {
  const task = useTask(),
    [plan, set] = useState<Migration>(),
    m = batch.migration
  if (plan) return <Migrate initial={plan} close={() => set(undefined)} />
  return (
    <Sheet
      title="本批迁移预览"
      busy={task.busy}
      close={back}
      footer={
        <div className="choices">
          <Button onPress={back} isDisabled={task.busy}>
            返回规则
          </Button>
          <Button
            className="apply"
            isDisabled={!m?.count || task.busy}
            onPress={() =>
              task.run(async () =>
                set(
                  await post<Migration>(auto + 'migration-preview', {
                    ...args,
                    digest: batch.digest,
                  }),
                ),
              )
            }
          >
            核对本批迁移清单
          </Button>
        </div>
      }
    >
      <p>
        仅预览，不移动文件。确认迁移后，视频将移出原目录，原始 NFO
        和共享资源留在原位。
      </p>
      {m && (
        <>
          <h3>
            {m.operation === 'move'
              ? '同盘移动'
              : m.same_volume
                ? '同盘校验迁移'
                : '跨盘校验迁移'}{' '}
            · 本批 {m.count} 个视频
          </h3>
          <PathInfo
            label={'来源 · ' + shortPath(m.source_root)}
            path={m.source_root}
          />
          <PathInfo
            label={'目标 · ' + shortPath(m.target_root)}
            path={m.target_root}
          />
        </>
      )}
      <p>
        共 {batch.total} 个 · 待复核 {batch.review} 个
      </p>
      <Capacity space={batch.space} />
      {task.error}
      {!m?.count && (
        <p role="status">暂无可迁移项目，请检查盘点结果、命名和目标位置。</p>
      )}
      {batch.items.map((i) => (
        <p key={i.relative} className="hint">
          {i.relative} · {i.in_migration ? '纳入本批' : i.reason || '暂不迁移'}
        </p>
      ))}
    </Sheet>
  )
}
const layouts = [
  ['code', '编号'],
  ['actor-code', '演员 / 编号'],
  ['title', '标题'],
  ['preserve', '原目录结构'],
  ['version', '多版本'],
  ['episode', '分集'],
]
type RuleDraft = {
  device: string
  operation: string
  layout: string
  target: string
}
const drafts = new Map<string, RuleDraft>()
export function Storage() {
  const loc = useLocation()
  return <RuleEditor key={loc.key} />
}
function RuleEditor() {
  const loc = useLocation(),
    { params } = useCriteria(),
    disks = useDisks(),
    task = useTask()
  const advanced = loc.pathname.endsWith('/plan'),
    scope: Scope | undefined = loc.state?.scope
  const saved = drafts.get(loc.key)
  const [device, setDevice] = useState(
      saved?.device || params.get('device') || '',
    ),
    [target, setTarget] = useState<string>(
      saved?.target || loc.state?.target || '',
    ),
    [operation, mode] = useState<string>(
      saved?.operation || loc.state?.operation || 'copy',
    ),
    [layout, rule] = useState<string>(
      saved?.layout || loc.state?.layout || 'code',
    )
  const [picker, open] = useState(false),
    [batch, show] = useState<Batch>(),
    [plan, review] = useState(''),
    [summary, set] = useState<Summary>()
  const source = disks.data?.devices.find((i) => i.id === device)
  const args = { device, target, layout, options: {} }
  useEffect(() => {
    if (drafts.size >= 10 && !drafts.has(loc.key))
      drafts.delete(drafts.keys().next().value!)
    drafts.set(loc.key, { device, target, layout, operation })
  }, [loc.key, device, target, layout, operation])
  useEffect(() => {
    if (scope)
      task.run(async () =>
        set(await post<Summary>('/api/storage/selection', scope)),
      )
  }, [scope])
  async function preview() {
    if (operation === 'migrate') {
      show(await post<Batch>(auto + 'preview', args))
      return
    }
    const selection = scope || {
      snapshot: (
        await request<Inventory>(
          '/api/storage/query?device=' +
            encodeURIComponent(device) +
            '&limit=1',
        )
      ).snapshot,
      selected: 'all',
    }
    const p = await post<{ plan: { id: string } }>('/api/storage/query-plan', {
      ...selection,
      target: operation === 'keep' ? '' : target,
      operation,
      layout,
    })
    review(p.plan.id)
  }
  return (
    <section className="sheet workPage">
      <StorageTitle title={advanced ? '制定整理计划' : '归档与整理'} />
      {advanced && (
        <>
          <ReturnLink fallback={archive}>
            {scope ? '返回硬盘文件' : '返回归档与整理'}
          </ReturnLink>
          <p className="hint">1 规则　→　2 预览　→　3 核对</p>
        </>
      )}
      <article className="record">
        <fieldset className="diskRules" disabled={task.busy}>
          <label>
            整理方式
            <select value={operation} onChange={(e) => mode(e.target.value)}>
              <option value="copy">复制并保留源文件</option>
              {advanced ? (
                <>
                  <option value="move">同盘移动（移出原位置）</option>
                  <option value="keep">原位保留</option>
                </>
              ) : (
                <option value="migrate">移动（移出原位置）</option>
              )}
            </select>
          </label>
          {scope ? (
            summary && (
              <div>
                <h3>
                  已选 {summary.total} 个文件 · {bytes(summary.bytes)}
                </h3>
                {summary.devices.map((d) => (
                  <p key={d.alias}>
                    {d.alias} · {d.files} 个 · {d.online ? '在线' : '离线'}
                  </p>
                ))}
              </div>
            )
          ) : (
            <>
              <label>
                来源目录
                <select
                  value={device}
                  onChange={(e) => setDevice(e.target.value)}
                >
                  <option value="">选择已盘点位置</option>
                  {disks.data?.devices.map((d) => (
                    <option
                      key={d.id}
                      value={d.id}
                      disabled={!d.online || !d.files}
                    >
                      {d.alias}
                      {!d.online ? '（离线）' : !d.files ? '（请先盘点）' : ''}
                    </option>
                  ))}
                </select>
              </label>
              {source && (
                <PathInfo path={source.root} label={'来源 · ' + source.alias} />
              )}
            </>
          )}
          {!disks.data && disks.status}
          {operation !== 'keep' && (
            <>
              <div className="choices">
                <Button isDisabled={task.busy} onPress={() => open(true)}>
                  选择目标目录
                </Button>
                {target && (
                  <PathInfo
                    label={'目标 · ' + shortPath(target)}
                    path={target}
                  />
                )}
              </div>
              <label>
                目录规则
                <select value={layout} onChange={(e) => rule(e.target.value)}>
                  {layouts.slice(0, advanced ? 6 : 2).map(([v, t]) => (
                    <option value={v} key={v}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
        </fieldset>
        <p className="hint">
          {operation === 'copy'
            ? '新建副本，原文件留在来源目录。'
            : operation === 'keep'
              ? '仅核对和关联当前位置。'
              : '批准后文件将移出原目录。'}
          预览阶段不会更改源文件。
        </p>
        {task.error}
        <div className="choices">
          <Button
            className="apply"
            isDisabled={
              task.busy ||
              (scope ? !summary?.total : !source?.online || !source.files) ||
              (!target && operation !== 'keep')
            }
            onPress={() => task.run(preview)}
          >
            {task.busy ? '正在核对…' : advanced ? '生成只读预览' : '预览本批'}
          </Button>
          {!advanced && (
            <Link
              className="textLink"
              state={{
                from: loc.pathname,
                target,
                layout,
                operation: operation === 'migrate' ? 'move' : 'copy',
              }}
              to={archive + '/plan?device=' + device}
            >
              高级整理计划
            </Link>
          )}
          <Link
            className="textLink"
            to={base + '/files?device=' + (device || 'all')}
          >
            从硬盘文件中挑选
          </Link>
        </div>
      </article>
      {picker && (
        <Sheet title="选择目标目录" close={() => open(false)}>
          <DirectoryPicker
            initial={target}
            apply={(p) => {
              setTarget(p)
              open(false)
            }}
            cancel={() => open(false)}
          />
        </Sheet>
      )}
      {batch && (
        <BatchPreview batch={batch} args={args} back={() => show(undefined)} />
      )}
      {plan && (
        <PlanReview
          key={plan}
          plan={plan}
          back={() => review('')}
          revise={review}
        />
      )}
    </section>
  )
}
