# Velvet 前后端对接手册

适用版本为 Beta.10.1 候选 `a1fdce1f5075745a`。文中路径相对于当前服务的 origin。示例 ID 来自隔离样本，写操作只在隔离库中复现。

## 入口与权限

| 场景 | 入口与约束 |
| --- | --- |
| 本机候选 | 11252 的 `/app/library`。独立安装时将校验过的包放在 `web/candidate`，本机 `/app/*` 支持刷新，`/assets/*` 只读取单层 JS、CSS、TXT。已装候选的主机根路径也读取该包。未放置候选时继续使用原入口。 |
| 本机写入及已授权所有者 | 首次写前 GET `/api/context`，读取 `token`。同源 POST 使用 UTF-8 JSON 和 `X-Velvet-Token`。前端按页面生命周期缓存获取令牌的 Promise，获取失败可重试。令牌、密码、流地址均不得进入日志和地址栏。 |
| 共享登录 | HTTPS 下 POST `/api/lan/session`，表单 `username`、`password` 和可选 `remember=1`，浏览器管理会话 Cookie。登录失败清空密码。POST `/api/lan/logout` 退出。 |
| 共享只读访问 | GET `/api/viewer/catalog?q=&offset=0`、`/api/viewer/detail/{id}`。服务端按共享根目录逐个检查图片、字幕和媒体。只读端不取管理令牌。 |
| 只读选段 | 详情的 `selected.id` 表示授权范围内当前文件。`versions[].parts[]` 按版本分组，组内按段排序。优先采用当前响应里存在的 `?file=`，否则按 `selected.id` 定位。浏览器媒体地址、头显入口与手机播放票据使用同一 ID。服务端逐次核验可见性。 |
| HTTPS 身份 | 正式主机与隔离共享预览共用 [入口处理器](../../velvet/frontend.py)。HTML 的 `data-access` 取 `login`、`owner` 或 `viewer`。GET `/api/lan/whoami` 返回 `role`、`session`，未登录为 401。会话指纹是令牌 SHA-256 的前 24 个十六进制字符，只用于比较，不能用于鉴权。 |
| 登录后定位 | 管理员在原地址登录后刷新，保留查询条件。只读账户进入 `/app/shared`。两种角色都能进入授权的 `/app/headset`。只读账户访问 `/api/context` 得到 404。共享端不提供 `/fixture`。 |

会话角色来自主机校验，前端隐藏入口不承担权限检查。登录前可以获取应用壳与静态资源，媒体和写操作仍逐请求验证。会话切换、过期或断连时停止播放并退出当前内容。

常驻状态栏对本机调用 GET `/api/health`，读取 `ok`、`version`、`draining`、`scan.running`。只读共享端检查自己的会话。页面可见且在线时每 30 秒检查，异常、扫描或停止期间每 5 秒检查，单次超时 5 秒。构建号另读 HTML 的 `meta[name=velvet-build]`，产品版本号不能唯一识别静态包。

安装时可用 `--frontend-bundle` 向 Windows 打包脚本提供前端离线包。程序内的 `windows/frontend.json` 记录构建与资源摘要。部署核对时读取实际响应 HTML 的 `meta[name=velvet-build]` 并与安装槽的 `frontend` 比较。相同产品版本号不能证明加载的是同一份前端。旧包无候选资源和清单时保留旧入口。

## 请求及错误处理

- [api.tsx](../../frontend/src/api.tsx) 提供 JSON 读写与 `Movie`、`Version`、`MovieDetail` 类型。普通写入通常返回 `{"ok":true}`，任务类写入以业务回执为准。媒体、图片、字幕和登录表单走各自的响应处理。
- [navigation.ts](../../frontend/src/navigation.ts) 将路由取消信号传给读取请求。新页面准备好前保留上一次提交的内容。页面只消费匹配完整 URL 的读取结果，显式刷新重新取数。用户取消读取不等于服务器撤销已提交的任务。
- 常见错误为 `{ "error": "可显示的信息" }`，部分鉴权及资源错误返回空对象。400 检查输入或计划，401 重新登录，403 核对权限、来源及令牌，404 检查 ID 和可见范围，409 重新读取快照、修订或占用状态。写入超时先查任务和最新值，避免重复提交。

## 找片、详情、播放

| 请求 | 输入及返回 | 前端使用 |
| --- | --- | --- |
| GET `/api/library/query` | `q`、`mode=all/favorite/unwatched/recent/missing`、`actor`、`studio`、`facet_kind=series` 搭配 `facet_name`、`offset`、`limit`、可选 `snapshot`。读取 `items`、`total`、`snapshot` 等 | 列表每页 24，搜索建议 5 项，续看 12 项。建议与续看传 `collections=off`。浏览器的 `search` 开关不传后端。 |
| GET `/api/library/suggestions?q=林秋` | 返回 `actor`、`studio`、`series` 三个数组，最多 4、3、3 条。每条含 `name`、`movie_count`。统计可见、未缺失的去重作品，偏好的演员可为 0。索引正在变动时返回 409。 | [搜索框](../../frontend/src/search.tsx) 等待 180 毫秒后，三组共用一次请求。影片建议另走 query。继续输入或按回车取消待执行的建议，回车直接提交列表搜索。 |
| GET `/api/library/query-progress`、`/api/library/facets` | 查询准备进度、筛选项 | 冷加载显示进度，筛选变更从首批重新取数。 |
| GET `/api/actors`、`/api/categories` | 分别读取 `actors` 和 `items` | 演员与分类跳转使用对应条件，保留来源历史项。 |
| GET `/api/library/detail` | `id` 为视频文件 ID，`exact=1`，可传 `version_offset`、`part_offset`。读取 `selected`、`active_version`、`default_version_key`、`favorite`、`revision` | `versions` 和 `parts` 各自带 `items/total/limit/offset`。指定版本使用对应文件 ID，续播使用该版本 `resume_id`。 |
| POST `/api/preferred-version`、`/api/movie-flag` | 前者传 `{id}`，后者传 `{id,field,value}`，值为 0 或 1 | `favorite` 更新整部作品，`watched` 更新所在版本。取消已观看同时清该版本断点。 |
| POST `/api/library/selection`、`/api/library/selection-favorite` | 预览使用 `keys,snapshot,offset`，确认使用 `keys,snapshot,value,confirmed:true` | 跨页选择使用作品键，成功读 `movies`。失效时重新核对范围。 |
| POST `/api/edit` | `id`、仅含修改字段原值的 `expected`，以及同级新值。个人评分 `rating` 为 0 至 5，0 表示未评 | 刷新详情核对 `locked_fields`。来源分数与个人评分分开。 |
| GET `/api/playback-info?id=…`、`/media/{id}`、`/api/playback-subtitle?id=…&track=…` | 播放描述、媒体字节流、指定字幕轨道 | 图像用 `/thumb/{id}-cover.jpg`，详情素材见 `/api/video-artwork/{id}`。播放能力由浏览器决定。 |
| POST `/api/progress` | `{id,position,ended}`，位置单位为秒，结束标记为布尔值 | 按分段记录。正进度或播完会更新历史，播完标记已观看。 |
| GET / POST `/api/playback-history` | GET 读 `items`，POST 传 `{id,action}` | `hide` 移出历史，`reset` 清除该分段进度。 |
| POST `/api/lan/player` | 同源会话及 JSON `{id}`，取 `url` | 仅接受同源 HTTPS 且路径以 `/stream/{id}.` 开始的临时链接。 |

在合成库复现时，先查 `GET /api/library/query?q=DEMO-006&collections=off&limit=24`。取命中项的 `id` 请求详情，再以返回的 `selected.id` 为下例文件 ID。两条写请求分别调用 `/api/movie-flag` 和 `/api/progress`，写后回读详情检查 `favorite` 与 `selected.position`。

```json
{"id":6,"field":"favorite","value":1}
```

```json
{"id":6,"position":37,"ended":false}
```

## 刮削、重试与资料修复

1. GET `/api/amane-jobs?status=failed&reason=&offset=0&limit=15`。任务包含 `id,code,status,can_retry,failure`。部分接口保留历史名称。网络检测只验证连接，验收取回资料还需核对编号和标题等字段。
2. 已选或本页用 POST `/api/amane-retry-preview` 传 `{job_ids,explain:true}`。跨页用 POST `/api/amane-retry-filter-preview` 传 `{reason,explain:true}`。返回 `ready` ID 数组、`manual` 与 `active` 数量及可选 `reasons`。取消停在预览。
3. 确认时 POST `/api/scrape-retry-batch`，传 `{job_ids:ready,confirmed:true}`，保存回执 `id`。服务端按批重检，每批最多 50 项。检查 `submitted/skipped/uncertain`，未确认回执需核对。POST `/api/scrape-retry-stop` 传批次 `id`。
4. 资料修复使用 POST `/api/metadata-repair/preview` 传 `snapshot,field`，`confirm` 加预览返回的 `digest`。同前缀的 `status` 传空对象列批次，或传 `batch,offset` 查明细，`step` 传 `batch` 推进。保留字段锁和人工核对。

## 归档、任务与回退

| 阶段 | 接口及约定 |
| --- | --- |
| 盘点与选择 | GET `/api/storage`。文件范围用 `/api/storage/query`、`/api/storage/selection` 的快照和选区，目录导入与归档迁移分别确认。 |
| 规则预览 | POST `/api/organization/auto-archive/preview` 传 `device,target,layout,options`，读取 `digest,eligible,review,space,migration`。 |
| 确认迁移 | 同前缀 POST `migration-preview` 带原参数和预览摘要，`migration-page` 翻页。展示 `operation,same_volume,source_root,target_root,videos,attachments,retained`。POST `migration-approve` 传本次迁移的 `id,digest,confirmed:true`，用返回的 `job` 跳转。修改目标后重新预览。 |
| 任务跟踪 | GET `/api/organization/jobs`、`/api/organization/job?id=…`，POST `/api/organization/control` 传 `id,action`，按状态提供 `pause/resume/cancel`。 |
| 撤销与恢复 | POST `/api/organization/undo-preview` 传原任务 `id`，核对草稿后 `undo-approve` 传 `id,draft,digest,confirmed:true`，回执为 `id`。目录变化先查看 `recovery-options` 并核对新映射。应用数据恢复另走 `/api/restore-preview` 与 `/api/restore`，物理移动须先对账。 |

## 维护索引与测试

| 功能 | 前端入口 | 服务端路径 |
| --- | --- | --- |
| 库范围、目录、扫描 | [libraries.tsx](../../frontend/src/libraries.tsx) | `/api/libraries`、`/api/directory-preview`、`/api/library-scan`、`/api/excluded-directories` |
| 关注、演员与标签 | [discovery.tsx](../../frontend/src/discovery.tsx)、[governance.tsx](../../frontend/src/governance.tsx) | `/api/discovery/*`、`/api/actor-governance/*`、`/api/tag-rules` |
| 刮削与网络 | [scrape.tsx](../../frontend/src/scrape.tsx)、[sources.tsx](../../frontend/src/sources.tsx) | `/api/source-catalog`、`/api/scrape-sites`、`/api/network/check` |
| 文件质量与整理 | [quality.tsx](../../frontend/src/quality.tsx)、[archive.tsx](../../frontend/src/archive.tsx) | `/api/file-review`、`/api/duplicates`、`/api/organization/*` |
| 设置与备份 | [settings.tsx](../../frontend/src/settings.tsx) | `/api/settings`、`/api/diagnostics`、`/api/backups`、`/api/backup-validate` |

服务端分派见 [app.py](../../app.py)，隔离入口见 [preview_frontend.py](../../scripts/preview_frontend.py)。详细参数见 [片库查询](../development/LIBRARY-QUERY-API.md) 和 [整理服务](../development/ORGANIZATION-API.md)。对应流程测试见 [前端回归](../../frontend/test.mjs)、[底栏回归](../../frontend/test-dock.mjs) 和 [切换验收](CUTOVER.md)。
