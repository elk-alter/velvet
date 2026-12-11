# 片库查询：alpha.6开发后端

## Beta.7 关注与新作

本机与局域网所有者可访问，写请求沿用 `X-Velvet-Token`。

| 接口 | 约定 |
|---|---|
| GET `/api/discovery/settings` | 关注项、启用的来源、指定与匹配的主页、每来源最近尝试与成功时间（Unix 秒）、错误、调度与运行状态。 |
| GET `/api/discovery?state=pending&follow=1&offset=0` | `all/pending/owned/ignored`，关注 ID 为 0 时查询全部。每页 40 项，返回状态计数、实际偏移、馆藏视频 ID、命中来源和关注项。 |
| POST `/api/discovery/follow`、`unfollow` | 分别传 `{kind,name}`、`{id}`。kind 为 actor 或 series，同一类型与规范化名称的重复关注幂等。 |
| POST `/api/discovery/link`、`refresh` | 传 `{id,site,url}` 指定对应来源主页，空串恢复自动匹配。刷新可传 `{id}` 或 `{}`，返回 started。运行中的任务合并触发。 |
| POST `/api/discovery/ignore`、`schedule` | 分别传 `{key,enabled}`、`{enabled}`。key 取自发现结果，enabled 为布尔值。 |

发现资料位于主 SQLite 库，随现有备份恢复。作品身份沿用来源适配器的编号归一化。展示时按可见馆藏、手动忽略、待关注的顺序判定。刷新单工执行，抓取期间释放数据库连接。取消关注或改绑主页后，旧任务的结果按关注 ID 和修订号丢弃。

## Beta.5 演员接口

演员目录按片库可见分段、作品标识和人工身份关系统计。演员筛选的影片卡片返回 `actor_credits`，每项包含本地署名 `name` 和 `source`，涵盖当前展示版本的可见分段。手动字段、NFO 和刮削资料保留各自的来源标识。有来源提供演员字段出处时优先使用该值。来源返回的艺名只参与搜索，身份关系由既有合并和拆分操作维护。

`GET /api/actors` 的 `portrait_revision` 表示该身份自己的本地头像版本。管理员使用 `POST /api/actor-portrait` 传入 `name`、上次读取的 `expected` 和 `pixels`。裁剪在浏览器完成，像素为固定 192 × 240 RGBA 的 Base64，清除覆盖传 JSON null。版本失配时刷新后重新编辑。图片由原 `/actor-image/<key>` 路径返回，使用本地头像时 URL 包含其内容摘要。

尚未稳定的内部契约，主片库已使用分页与按需资料；部分旧管理消费者仍保留全量/api/library。接口接入不能单独作为A6-20–22整体验收证据；当前限制见[进度](../ALPHA6-PROGRESS.md)和[性能](../ALPHA6-PERFORMANCE.md)。沿用本机Host及NAS Basic鉴权；GET不绕过访问控制。

## Beta.4 开发接口

片库精确分类支持 `facet_kind=publisher`，资料条件支持 `source=missing_actor`。独立的 `gap=pending|actors|cover` 在当前查询选定版本后按可见分段收窄结果。详情入口使用现有分页查询和同一作品的来源资料。

管理端 `POST /api/metadata-repair/{preview,confirm,status,step}` 使用本机或局域网管理员会话及已有写请求令牌。预览传当前查询 snapshot 与单个 field（actors、tags 或 cover），确认再传预览 digest。作品数按匹配的作品去重，文件范围为当前查询选用版本的可见分段。任务单位为一个文件的一个字段。status 无 batch 返回最近批次，传 batch 返回分类计数与已处理项（offset 分页，每页 50 项）；step 处理一项，页面每轮最多提交 50 项。持久记录位于主库 repair_batches 和 repair_items，旧库及恢复的数据库首次使用时创建。

## GET /api/library/query

alpha.8 增加 domestic、amateur 参数，可取空、yes、no。yes 表示候选版本内至少一个可见文件具有该生效标记，no 表示没有该标记。卡片的标记采用同一范围，返回 reason 与 recognition_conflict。推定结果与人工覆盖均由后端派生，不从原始整数列直接筛选。

source 增加 unidentified，表示候选版本至少一个可见分段的编号为空。刮削中心的编号核对入口使用这一条件。手动归组版本的分段有码／无码结果不同时，版本 censorship 为 mixed，卡片和版本标题显示分段标记不一致，单文件详情仍保留该文件自己的结果。

详情 selected.recognition 按 censorship、domestic、amateur 返回 value、mode、reason、conflict 和 inferred；有码／无码还带来源标签 evidence。domestic/amateur 原整数列继续保存 0 自动、1 显示、-1 隐藏，详情另以对应 override 字段回传。/api/edit 的 expected 对标记比较原始覆盖值，对 category_tags 比较当前生效类别。手改类别存入原 tags 列并增加 category_tags 锁，source_tags 与来源快照保留。

详情 source_summary 增加 score_max。JavDB 为 5、JavLibrary 为 10；未知来源仅在资料明确给出有效 score_scale 时附带量表。个人 rating 的 0–5 星独立保存。

参数：q；mode=all/favorite/unwatched/recent/missing；length=all/short/long（1200秒分界）；censorship空/censored/uncensored/unknown/mixed；vr空/vr/flat；height=0/720/1080/1440/2160/4320；tags为最多50项JSON数组；tag_logic=all/any；exclude_tag；actor；studio；source空/matched/pending/error/partial/unidentified；quality；sort=new/title/duration/rating/size；collections=on/off；collection为集合ID；offset≥0；limit=1–96（默认48）；可选snapshot。

演员、厂商、标签与q的资料搜索检查候选版本的全部可见分段，不只第一段；精确演员/标签不作子串匹配。多标签all可以在同一版本的不同分段满足，不能把不同版本的标签拼为命中；exclude_tag排除含该标签的版本，其它版本仍可命中。排除目录成员不贡献这些条件。q的路径搜索沿用整作品可见路径范围，画质/时长等仍按候选版本计算。criteria中的_match_schema为服务端内部匹配契约标识，客户端不能覆盖；旧语义快照返回409，重新查询不复用旧结果，不改业务字段或人工资料。

quality支持no_cover以及needs_update（或update）、watermark/damaged/replace、suspected_watermark/suspected_black/suspected_freeze、decode_error、below_target/higher_local、auto_pending/auto_error/auto_unchecked、unchecked/active/inspection、pending/metadata_error/incomplete、accepted/ignored。实际封面集合变化会使缺封面查询及选择失效。质量命中与徽标看整作品各版本的文件，不因低质量替代版本而切换默认播放版本。

响应：items、total（归组后卡片数）、movies（命中作品数）、bytes、offset/limit、snapshot、criteria、revision。电影卡片kind=movie及稳定key、默认或命中版本的播放id/作品键/版本键、展示/技术/评分收藏进度、part_count/version_count和质量摘要；不含简介、完整版本/分段、锁或来源原JSON。合集卡片kind=collection及稳定id/key、title、hit_count/total_count、封面候选ID、size。集合筛选可保留其它条件查看命中，也可清条件看全集；独立页面已接，完整返回/并发边界仍待验收。

计数/字节与本次固定查询共用SQL范围，同值排序有稳定卡片键。新页必须传原筛选与snapshot；30分钟到期、超过16份淘汰、源/规则/偏好/关系/质量变化或构建期间上下文变化返回409，客户端重新查询并明确清理过期选择。条件无效400，认证/Host失败401/403。查询缓存不是批量操作授权。

## GET /api/library/movie?id=video_id

返回movie，内容与旧LibraryCore.hierarchy的单作品模型一致，含版本/分段、完整字段、人工锁、偏好与续播信息。按作品查询，不扫描呈现其它作品资料；不存在或排除400。此为保留的兼容响应，未附max_files时仍可能全量；新主详情使用下述detail分页接口。它不触发刮削或物理执行。

## 回归与限制

测试在test_library_query.py、test_library_query_core.py，覆盖SQL列表不构建全图、默认/替代版本、分段续播、归组命中/总数、排除/质量/人工关系和变更失效、按作品保真、重复初始化、并发规则变化及HTTP权限。所有样本隔离且合成。仍待首页客户端、全部筛选、选择、分页详情、大库冷首屏和完整发行验收。

## 第十一批前端接入及补充接口

主片库已切换到本契约；旧/api/library仍给未改造的管理消费者保留。以下新增接口同样沿用Host/NAS认证，POST还需Token。兼容movie及其它旧管理全量接口仍存在，不能据此宣称所有消费者都有大小上限。

- GET /api/library/query-revision?quality=...：源revision；仅quality=no_cover时附实际封面ID集合摘要。不要使用整个数据目录mtime（数据库日志会产生误报）。
- GET /api/library/facets?kind=tags/actors/studio&q=...：最多100项名称与作品数，供可输入筛选建议。
- GET /api/library/lookup?code=...：精确编号的可见本地ID，供未加载作品的任务重试，不靠当前页搜索。
- GET /api/library/relationship-options?q=...：最多100作品/100版本候选，供按需关系编辑；名称歧义不能静默选第一项。
- `POST /api/library/selection-favorite` 接受已预览的 `snapshot`、`keys`、整数 `value`（1 加入、0 取消）与 `confirmed: true`。在同一写事务复查查询和卡片归属，按命中作品修改所有可见版本的收藏状态，返回 `movies` 与 `favorite`。合集只影响冻结条件下命中的作品。快照过期或范围变化后须重新查询，不能自动用新快照重试。不会修改原文件。
- POST /api/library/selection：snapshot、keys（1–500个唯一卡片键）、offset、limit≤100；返回固定成员分页、total（作品）、files（命中版本文件）、bytes及eligible（有编号的作品）。越界卡片400，过期/源变化409。合集只展开冻结查询中的命中作品。它只解析范围，不执行文件或刮削。
- GET /api/library/random?snapshot=...：从有效查询命中作品随机返回一个播放ID。

query新增facet_kind/facet_name，按实际作品成员判定分类命中；quality支持no_cover，实际封面集合变化使该旧查询及选择失效。响应增加summary（默认版本的一致作品/收藏/字节/未看汇总）、collection_info。同revision/criteria的有效范围可复用；scope缓存只存卡片身份，页内连接当前一致读模型补资料；browse_query_members保存固定归属和命中版本。仍为最多16份/30分钟。

movie响应同时附review，仅查询该作品的文件检查记录，完整证据仍在原质量接口。前端只缓存20个已打开作品，身份合并/拆分会清理交叠作品及孤立质量记录；关系编辑最多100文件，独立加载选择，避免被该缓存上限截断。选择在资料/筛选变化后清空；请求加载期间禁选，离开页面取消旧请求并隔离迟到响应。

批量刮削先捕获snapshot/keys，不随后续筛选改动；每批50个有编号ID沿用原提交接口，跳过无编号，范围失效则停止后续并保留已提交反馈。模拟150任务通过，不代表真实来源刮削成功；当前任务工作台仍显示最近100条。

第二十三批只调整内部身份派生与版本聚合中间列，GET响应字段、固定选择/过期、偏好/质量语义不变。最新五万首次HTTP6.304秒仍不达冷首屏目标；该批单作品版本/分段分页尚未接入；后续第二十四批的契约见下。


## GET /api/library/detail（第二十四批开发候选）

主片库详情已使用此接口，不调用全作品hierarchy。参数id为可见视频文件ID；exact=0（默认）遵循作品首选/续播，exact=1打开该文件。version_offset≥0、version_limit默认10/上限20；part_offset≥0（省略时自动定位所选分段所在页）、part_limit默认20/上限50。后续页带原样revision，不将令牌解析为数字。

响应detail包含movie_key、selected完整当前文件、active_version/default_version摘要、default_version_key、total_files（可见文件）、edit_file_count（全部索引成员）、favorite/mtime、revision，以及versions/parts的items/offset/limit/total。版本摘要无完整分段图；当前和默认版本可固定列在当前页以外。parts按人工part_no与文件ID排序，selected不在正在浏览页时仍单独返回；单次最多呈现50个页内文件加1个当前文件。外层review只覆盖这些文件，跨版本质量依据仍取完整SQL范围。

next是当前版本中紧邻的下一可见分段{id,missing}或null，不依赖当前页，不自动跨过缺失分段。每个版本有可区分的目录/文件提示及最低画质说明；摘要和原始物理文件身份分开。读取不探测原视频、刮削或批准整理。

令牌绑定读取实例和源revision；资料变化、服务重启或HTTP恢复后旧页409，前端保留编辑并提供重新打开。未知/已排除文件、非法参数、越界页400；Host/NAS鉴权沿用403/401，不接受任意路径读取。

旧GET /api/library/movie可附max_files=1–100供关系编辑：后端先按全部索引成员计数，在应用数据库互斥范围内检查后才加载完整图；超过限制400。隐藏成员也计入上限。主详情大作品只编辑当前文件且明确提示；跨页批选过大仍拒绝，不偷偷裁成当前页。旧无参数兼容接口保留，不给新主详情使用。

前端20作品缓存现在可含分页分段；当前文件始终保留。关系编辑显式取得完整小范围或当前ID，不能从部分缓存推导“全部”。详情页取消、关闭/切换与迟到响应隔离；翻页不重建正文，版本页码与键盘焦点保留。默认版本操作使用原API并刷新导航。


第三十一批内部优化不改HTTP契约：卡片聚合在当前连接TEMP browse_cards复用，统计/有序结果由同一完整匹配范围生成；单作品卡片只有一个已选版本成员，因此其cover_id同时是resume_id。合集的MIN电影/版本键仅内部携带，输出仍是合集字段；不将这些值当合集播放身份。全局summary排序不受当前筛选影响。最新数值及浏览器样本见ALPHA6-PERFORMANCE，不再使用早期6.304/5.788秒作为当前结果。

## alpha.10 目录治理

- `GET /api/tag-rules` 返回 `aliases`、`rules`、`can_undo`。向 `/api/catalog-tags/preview` 提交别名映射和规则数组，返回归一化规则、影响文件数、去重作品数 `movies`、样例及 `digest`。保存到 `/api/catalog-tags/apply` 并带回原候选与摘要。撤销通过 `undo-preview` 获取摘要后提交至 `undo`。摘要与当前规则和影响数据不匹配时返回 400。
- `GET /api/actor-governance` 返回别名和撤销状态。向 `/api/actor-governance/preview` 提交 `mode`（`merge` 或 `split`）、`source`、`target`，拆分另提交所选文件 `ids`（最多 100）。预览可分页，每页 25 个文件。向 `apply` 附摘要、0–5 的整数 `rating` 与布尔 `favorite`，撤销提交至 `undo`。目标偏好在变更后被编辑时返回 400。别名指向单一主身份，已有别名的主身份保留现有关系，避免链式合并。
- `POST /api/library/collection-cover` 接受合集 `collection` 及当前可见成员的 `video_id`，传 `null` 恢复自动封面。查询中的合集卡片与 `collection_info` 带 `custom_cover`。详情文件带 `catalog_actors`、`catalog_tags`，原值继续供编辑、对账使用。
- POST 沿用现有认证和变更令牌。持久状态与撤销保存于 `app_state`，应用变更后失效查询投影。浏览器预设和隐私选项使用同一来源的本地存储。

## alpha.12 待处理与补封面

- 待处理工作区通过 `GET /api/library?review=1` 获取 `scrape_failures`。键为当前可见文件的规范化编号，值包含最近失败的类型、处理建议与提示文本。编号有更新的任务时按最新任务状态判断。
- `POST /api/cover-retry` 接受当前可见在线文件的 `id`，沿用应用变更令牌。按保存的来源引擎和图片地址补齐缺失的封面或海报。返回 `fetched` 和 `failed` 图片类型数组。已有图片保留；同步占用时返回 409。

## alpha.13 播放与待处理补充

- `GET /api/playback-info?id=` 返回文件的 `state`、媒体类型、可用字幕标识和本机播放能力。浏览器判断格式可播性，媒体流继续走 `/media/` 的 Range 请求。
- `GET /api/playback-subtitle?id=&track=srt|vtt` 仅按当前片库内文件发现同名相邻字幕。输出 UTF-8 WebVTT，单个字幕上限 2 MB。
- `POST /api/amane-retry-preview` 接受最多 50 个任务 ID，返回 `ready`、`active`、`manual`。重试写接口传 `reviewed:true` 时重新核验整批有效范围。

## Beta.7 内置刮削

- `POST /api/scrape/refill` 开始或复用一次补全，响应包含 `started`、本轮修订的文件数 `updated` 和需核对的冲突数 `ambiguous`。长期自动刮削策略单独保存。
- `POST /api/scrape/recommended` 恢复推荐来源和按编号选源策略。
- `GET /api/identification/{id}` 保留文件名、目录、NFO、当前值及锁定标志，另返回 `conflict` 和可供选择的 `alternatives`。应用候选仍须通过既有编辑接口保存。
- `GET /api/scrape-sites` 返回配置状态。`POST /api/scrape-sites/login` 接受 `source: "javdb"` 及可选 `disable: true`，仅供 Windows 本机管理入口调用。常规站点参数沿用 `POST /api/scrape-sites`，敏感字段仅写入。

## 独立候选的媒体库管理

- `GET /api/libraries` 同时返回媒体库 `items`、目录合集规则 `rules` 和排除清单 `excluded`。匹配计数与文件列表的 matched / pending 按片库资料来源计算，已匹配包括 NFO、在线资料和现有 Amane 记录。
- `POST /api/libraries` 新增可选 `create: true`。新建时若目录已存在，服务端拒绝覆盖该库的设置。配置既有库仍按原方式提交。
- `GET /api/storage/directories` 的 `native` 表示是否提供本机 Windows 选择器。隔离预览只接受临时合成目录。目录显示规则和排除均先预览，再带摘要写入。导入扫描不移动原文件。

### 独立前端的只读摘要

- `GET /api/settings` 仅返回扫描间隔 `interval`，单位秒。保存通过 `POST /api/settings` 传同名字段，范围 30–86400。
- `GET /api/source-catalog` 增加 order、priorities、recommended、automatic、proxy_enabled。仅返回来源标识及启用状态，代理具体地址与站点凭据不进入目录。修复预览的 locked_files 与 missing_files 反映被跳过的文件。
- HTTPS 合成候选专用 `GET /api/lan/whoami` 返回角色和不可用作登录凭证的会话比对值。此路径与 `/fixture` 仅用于隔离验证，正式接入需要部署独立的会话引导接口。
