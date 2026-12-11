import { Link, useLocation } from 'react-router-dom'
import { usePageResource, useResource } from './api'
import { PageTitle, ReturnLink } from './workflow'
import { Button } from './ui'
export type Health = {
  version: string
  platform: string
  ffmpeg: boolean
  ffprobe: boolean
  scan: {
    running: boolean
    finished: boolean
    message: string
    processed: number
    errors: number
  }
}
const entries = [
  ['libraries', '媒体库', '导入目录、扫描和配置媒体库'],
  ['scrape', '刮削中心', '查看任务、补资料与配置来源'],
  ['quality', '文件质量', '核对损坏、水印与画质问题'],
  ['quality/duplicates', '重复检查', '比较文件指纹、版本和分段'],
  ['storage', '硬盘与归档', '预览整理清单，执行迁移或撤销'],
  ['jobs', '后台任务', '查看任务状态与处理结果'],
  ['settings', '常规设置', '外观、扫描间隔、应用备份与诊断'],
  ['settings/tags', '分类规则', '维护标签别名与关键词'],
  ['settings/identities', '演员身份', '核对同名演员和作品归属'],
]
export function Management() {
  const health = usePageResource<Health>('/api/health')
  return (
    <section className="sheet workPage">
      <PageTitle title="管理" context="Velvet">
        <ReturnLink fallback="/app/library">返回片库</ReturnLink>
      </PageTitle>
      <div className="managementGrid">
        {entries.map(([id, title, desc]) => (
          <Link
            className="record"
            key={id}
            to={'/app/manage/' + id}
            state={{ from: '/app/manage' }}
          >
            <h3>{title} →</h3>
            <p className="hint">{desc}</p>
          </Link>
        ))}
      </div>
      {health.data ? (
        <p className="hint">
          Velvet {health.data.version} · {health.data.platform} ·{' '}
          {health.data.scan.running ? '扫描中' : '服务在线'} ·{' '}
          {health.data.ffmpeg && health.data.ffprobe
            ? '媒体工具就绪'
            : '请检查 FFmpeg 和 FFprobe'}
        </p>
      ) : (
        health.status
      )}
    </section>
  )
}
const kinds: Record<string, string> = {
  images: '图片任务',
  organize: '整理文件',
  plan: '整理计划',
  review: '质量检查',
  sync: '资料同步',
  scan: '片库扫描',
  inventory: '硬盘盘点',
  organization: '文件整理',
  scrape: '刮削资料',
  backup: '备份',
  file_review: '文件质量检查',
  duplicates: '重复检查',
  artwork: '图片任务',
}
export const states: Record<string, string> = {
  running: '正在执行',
  pending: '待处理',
  queued: '排队中',
  waiting: '等待处理',
  paused: '已暂停',
  done: '已完成',
  failed: '失败',
  cancelled: '已取消',
  interrupted: '已中断',
  partial: '部分完成',
  completed: '已完成',
  blocked: '受阻',
}
type Job = {
  id: string
  kind: string
  state: string
  updated: number
  object_ref: string
  summary?: Record<string, number>
}
export const when = (value: number) =>
  value ? new Date(value * 1000).toLocaleString('zh-CN') : '暂无记录'
export function Jobs() {
  const jobs = useResource<{ tasks: Job[] }>('/api/tasks')
  const location = useLocation()
  return (
    <section className="sheet workPage">
      <PageTitle title="后台任务" context="管理">
        <ReturnLink fallback="/app/manage">返回管理</ReturnLink>
        <Button onPress={jobs.refresh}>刷新</Button>
      </PageTitle>
      <div className="choices">
        <Link
          className="textLink"
          state={{ from: location.pathname }}
          to="/app/manage/storage/tasks"
        >
          查看整理任务 →
        </Link>
      </div>
      {jobs.data ? (
        jobs.data.tasks.length ? (
          jobs.data.tasks.map((task) => (
            <article className="record" key={task.id}>
              <h3>
                {kinds[task.kind] || task.kind} ·{' '}
                {states[task.state] || task.state}
              </h3>
              <p className="hint">{when(task.updated)}</p>
              {task.summary?.processed != null && (
                <p>
                  已处理 {task.summary.processed} · 失败{' '}
                  {task.summary.failed || 0}
                </p>
              )}
              {['file_review', 'review', 'duplicates'].includes(task.kind) && (
                <Link
                  className="textLink"
                  to={
                    task.kind === 'duplicates'
                      ? '/app/manage/quality/duplicates'
                      : '/app/manage/quality?view=queue'
                  }
                  state={{ from: location.pathname }}
                >
                  查看检查结果
                </Link>
              )}
              {task.kind === 'organize' &&
                /^organize:[0-9a-f-]+$/i.test(task.object_ref) && (
                  <Link
                    className="textLink"
                    to={'/app/manage/jobs/' + task.object_ref.slice(9)}
                    state={{ from: location.pathname }}
                  >
                    查看整理任务详情
                  </Link>
                )}
              <details>
                <summary>任务信息</summary>
                <p>{task.id}</p>
              </details>
            </article>
          ))
        ) : (
          <p className="hint">还没有后台任务。</p>
        )
      ) : (
        jobs.status
      )}
    </section>
  )
}
