# 整理接口：alpha.6 开发契约

这些接口服务于[硬盘工作区](../ALPHA6-OPERATIONS.md)，尚不是稳定对外API。app.py校验HTTP权限，organization_service协调存储预览、身份、任务与执行器；路由不直接复制或移动文件。

## 访问约束

GET沿用本机Host检查及NAS Basic认证；POST另需X-Velvet-Token及JSON请求体。列表/详情只读取应用已有记录，不接受任意源文件读取。注册目录和计划目标仍由既有存储接口进行受控解析。没有确认标记不能批准执行；摘要必须与服务端固定内容一致。

403表示Token/Host拒绝，401表示NAS认证失败，409表示资源暂不可用，400表示范围/计划/设备/文件等校验失败。页面应显示可操作错误，不将等待误认为成功。执行线程中错误只在统一任务摘要记录类别，具体路径仅在已授权详情中展示。

## 读接口

- alpha.15 候选支持 `GET /api/storage/scan-batch?id=`，省略 ID 返回最近批次。每个位置给出独立状态、文件数和异常数，服务重启后未完成项显示中断。 `GET /api/storage/query` 的 `device` 也接受逗号分隔的位置 ID，固定同一批快照并在选定范围内去重。整理任务列表可传 `scope=all|active|recovery|history`。可选的 `operation` 按批准操作精确匹配，`source` 按任一来源文件路径子串查询，均在分页前生效。任务行补充 `operation`、`source_root`、`source_count`、`target_root` 和 `paused`，多来源行只展示首个来源简称，完整范围见任务详情。

- `GET /api/storage/directories?path=&offset=0` 返回一次目录列表及 `path`、`parent`、`crumbs`、`next`。省略 `path` 列出可浏览根。浏览 Windows 本地固定或移动卷，限制为目录并拒绝穿越链接。服务模式限制为已配置的媒体位置根 `/media`。

|方法/路径|参数|返回|
|---|---|---|
|GET /api/organization/preview|id、offset、limit|固定盘点预览的分页items，含index、摘要、范围/空间说明|
|GET /api/organization/draft|id、offset、limit、retained_offset|批准草稿分页、视频/资源计数、完整字节、保留资源分页、inverse_of及原预览id|
|GET /api/organization/jobs|offset、limit|任务摘要分页，不附全量执行清单|
|GET /api/organization/job|id、offset、limit|逐项执行分页、总体进度、paused、反向任务关系|
|GET /api/organization/locations|id（video_id）|已有稳定身份的物理位置；旧索引可做单项离线迁移|

limit上限100，offset为非负；未提供时预览/草稿/详情50，任务列表25。完整计划仍由服务端保存，不能用浏览器当前页代替批准范围。资源分页与视频分页独立。

## 写接口

- `POST /api/storage/scan-batch` 接受 1–32 个已登记且不重复的位置 ID。沿用单盘盘点、完整哈希及扫描锁，按提交顺序执行，离线项保留已有快照。

- `POST /api/storage/register-preview` 用 `path` 核对位置。返回 `new`、`registered` 或 `changed`，可附既有 `id` 和别名。预览不登记目录，提交仍使用原登记接口。明确登记为新位置时，保留旧盘点快照。

|方法/路径|关键请求字段|行为|
|---|---|---|
|POST /api/organization/prepare|id（盘点预览）、digest、selected、operation|完整复检并建立不可变执行草稿；operation为copy、move或keep（原位预览）|
|POST /api/organization/approve|id（草稿）、digest、confirmed:true|幂等批准并唤醒队列，返回任务id|
|POST /api/organization/control|id（任务）、action|pause、cancel或resume，控制状态持久化|
|POST /api/organization/undo-preview|id（已停止的移动/复制任务）|移动生成反向文件草稿；复制生成保留文件的绑定撤销草稿；均不执行|
|POST /api/organization/undo-approve|id（原任务）、digest、confirmed:true|批准原任务对应的反向草稿并唤醒队列|
|POST /api/organization/cleanup-preview|id（已停止复制任务）|核对残片并返回固定清理摘要|
|POST /api/organization/cleanup|id、digest、confirmed:true|持有任务/设备/全局互斥后，仅清理已证明归属的残片|
|POST /api/organization/prefer|id（video_id）、location|重新验证并切换播放位置；与物理整理互斥|

selected可以是预览中的index数组、all或eligible；后两者由服务端按这份固定预览展开。重复index、越界、空范围或摘要变化拒绝。eligible仅排除已记录冲突，仍须重新校验实际设备和源文件。

目标修改继续使用POST /api/storage/revise，生成新的盘点预览，再prepare和approve。不存在修改已批准清单的接口。反向移动不是永久删除。复制撤销使用专用unbind_copy草稿，复用undo-preview/undo-approve；普通approve不能批准这种草稿。执行仅解除本任务拥有的绑定，物理文件全部保留。默认目标须有现场验证通过且不在解除范围的替代位置；变化后须从原任务重新预览。见[ADR0004](../adr/0004-copy-binding-undo.md)。

## 状态与现场保护

任务waiting加paused:true表示用户暂停；其它waiting通常等待媒体资源。步骤分别记录暂存/复制、校验、提交、绑定，不能将文件存在当作已绑定。控制请求只改变意图，仍在运行的执行器自行到安全边界停止，不能从路由提前释放文件租约。

ResourceLeases提供跨流程读/写互斥；organization_leases补充设备互斥。未完成物理操作的organize-reconcile保护可以跨暂停和进程重启保留。只有对应任务/批准反向计划可以执行修复；普通修改不能借等待状态绕过保护。恢复备份前另核对文件操作历史，详见[数据规范](DATA.md)。

接口测试在test_organization_http.py使用临时资料库和真实HTTP覆盖，不能据此宣称全部设备、浏览器、迁移及性能验收完成。

## 硬盘查询与管理上下文

GET /api/context返回settings（来源凭据清空及has标记）、folders、collection_rules、excluded_directories、status、ffmpeg/ffprobe、platform/server_mode、amane和变更Token，transport=context-v1；不包含videos/movies/review，不构建片库全图。沿用Host与NAS鉴权，仅供已授权前端。旧/api/library保留，尚未完成主片库分页替换。

GET /api/storage/query参数：device=all或登记位置ID；online=all/online/offline；status=all/identified/unknown；quality=all/issue/no_known_issue；duplicate=all/historical；search；directory（根内相对目录）；sort=path/title/size/mtime；offset≥0；limit=1–100（默认50）；可选snapshot。响应items、total、bytes、offset/limit、criteria、snapshot/snapshot_created和devices别名/在线状态。每项仅当前页元数据白名单、companion_count和最多3项resource_preview；current_content_verified恒为false，历史指纹不伪装成现场校验。

第一次固定盘点范围并存有序标识；翻页必须沿用相同筛选和snapshot。设备/排除/建议/偏好变化、到期或淘汰返回409，条件无效400。新盘点不改变旧快照。有效30分钟、最多16份，不适合作为长期收藏地址或执行清单。数据库恢复后重建查询模块和触发器；查询缓存不是媒体或任务记录。


## 原位保留

POST /api/storage/plan新增operation=copy/move/keep（默认copy）；keep无需target，不创建目标/不计算复制空间，预览source=destination。GET organization/preview返回operation供恢复规则选择。organization/prepare支持keep，但仅接受原位预览；copy/move不可借用keep预览，storage/revise也不能把keep改成重命名。approve仍需confirmed:true和对应摘要。keep任务通过原队列运行，已有默认副本保持，只有源原位是当前播放路径时补齐其验证/可用状态。关联资源沿用身份校验，事件kind=kept_bound，未写物理媒体。取消后保留已完成关联；不提供虚假的文件反向移动入口。


## 复制后单独归档

POST /api/organization/archive-preview：id为已完成copy任务，返回独立草稿id；不移动源、不创建物理归档目录。GET draft返回operation=archive、archive_of、每项源/归档路径及archive_guard保留副本证据。POST archive-approve：id为原copy、draft、digest、confirmed:true；幂等排队返回新任务id。普通approve不能替代该确认。job返回archive_of、source_archives（最近20项）、以及已完成copy的archive_capability（supported/reason）；不支持时界面禁用并说明。

归档使用固定原设备namespace，不允许任意归档根输入。只支持策略确认的可写Windows NTFS/ReFS，实际本批NTFS测试。目标副本变化/外部同内容替换/绑定变化/源为默认等拒绝。控制沿用pause/cancel/resume，archive步骤按move持久化。undo-preview/undo-approve生成并批准恢复原路径的反向move；归档根继续排除。locations增加archived布尔，prefer拒绝归档位置；完整源与目标对账见ADR0005。


## 从固定查询选择到多来源计划

alpha.9 增加 POST /api/organization/selection-review。请求提交预览 id、digest 以及 selected，沿用操作 Token。selected 可为预览条目索引数组、all、eligible 或 {exclude:[索引]}。索引必须属于固定预览，重复、空范围和失效摘要返回 400。返回 total、bytes、blocked、operation、space、sources 与 conflicts。sources 逐登记位置报告 alias、root、status、files、bytes，conflicts 提供 code、message、files。检查可读取根状态和可用空间，摘要来自固定预览，无资料注册、哈希任务或执行草稿。

/api/organization/prepare 和 /api/storage/revise 接受相同的选择范围。revise 的 summary=true 仅回传新固定预览 id、digest，原响应保留。任务详情 approval 包含 draft_id、preview_id，旧任务无匹配清单时返回 null。已完成且有现存入库关联的媒体行附 bound_video_id。草稿详情 approved_job 指向已批准的任务。

storage/query的每项增加query_ordinal。POST /api/storage/selection：snapshot、selected（ordinal数组/all/{exclude:[ordinal]}），返回total/bytes、各来源位置计数/在线状态、criteria、scope和query_total，不返回全量元数据。POST /api/storage/query-plan使用同样固定选择，加target、layout、operation=copy/move/keep；返回精简plan摘要（id/digest/total/bytes/source_roots/selection/space），具体条目通过原organization/preview分页读取。

过期、设备/排除/建议变化、成员不属于查询返回409；重复/类型错误/空规划400。选中离线项仍进入只读预览并列冲突，prepare拒绝执行；不偷偷缩成在线子集。新盘点不改变固定老成员。source_devices与逐项来源快照/路径属于计划摘要，prepare重新校验所选根/卷/完整内容。选择/规划/prepare请求上限2MB，其余保持原100KB。选中范围不是对后续新增文件的授权。

多来源仍返回一个执行草稿/任务ID；状态/控制/位置、归档/反向接口继续原契约。跨设备move逐项拒绝，使用copy保源。


## 范围调度（开发候选）

整理执行在同一事务登记文件/资产/设备范围和持久写入票号。等待的冲突写任务阻止新冲突读任务插队；已有读任务在文件边界结束后让出，无关文件播放/检查可继续。暂停/取消移除等待票号，不释放尚在执行的租约。队列会尝试被阻塞任务之后的不同设备任务，仍单执行线程及设备写入串行。部分预览/维护/同步接口保持全局，备份恢复全局独占；不是完整资源矩阵已验收的声明。


## 物理文件详情与片库定位（开发候选）

以下GET沿用Host/NAS鉴权，不接受任意路径读取，不批准或执行整理。

|路径|参数|响应与边界|
|---|---|---|
|/api/storage/file|snapshot、ordinal、resource_offset≥0|固定查询成员的原file_snapshot、设备别名/路径、历史大小/mtime/SHA、当前单文件stat、识别候选/锁/建议、当前资产/作品/版本/分段绑定；资源每页50|
|/api/storage/video|id（视频文件ID）、offset、limit≤50（默认20）|此文件的稳定资产和位置分页；尚未迁移的旧索引以indexed位置只读展示，不自动创建资产|
|/api/storage/locate|id、location|仅接受属于该视频的已有位置；有盘点则生成精确成员查询并返回snapshot/ordinal/criteria；无盘点返回indexed:true及video_id/location供索引详情使用|
|/api/storage/indexed-file|id、location、resource_offset|直接读取已有视频/位置记录与当前属性，明确source_type=index，无file_snapshot和盘点时间；不自动登记/盘点/入库，绑定资源每页50|

盘点详情source_type=inventory；名称/候选来自固定历史元数据，当前作品绑定单列，不将目录合集建议改写成版本关系。状态current只代表大小/修改时间匹配，不表示完整内容现场校验；current_content_verified恒false，SHA与校验时间明确为历史。offline、device_changed、changed、missing、permission_denied、linked_or_unsafe、unavailable分别显示；旧索引缺稳定卷记录则identity_unverified，不能当设备验证通过；旧索引沿用秒精度时间及10毫秒属性容差，不当作纳秒指纹证明。

查询到期/设备/排除/建议变化或indexed占位被实际位置替换返回409；未知ID、越界成员、外来位置及不安全相对路径400；资源冲突409。查看期间持路径/资产/视频范围读租约，不打开媒体内容、不触发刮削、不生成执行清单。位置未盘点也可读已有索引；若要完整盘点/整理，需要另行登记和确认。

前端地址storage-file保存m_snapshot/m_file或m_video/m_location，资源m_resource；storage-video使用m_source视频ID。文件列表原筛选/偏移及滚动/焦点保存在History状态，刷新详情可返回；查询过期时解释并回原筛选刷新，不扩大旧选择。物理位置与单作品版本/分段、目录合集分别展示。


## 统一预检与原目录移动

prepare/approve及copy/move执行边界都进行只读预检，不再依赖浏览器冲突标记。错误400含可读提示；已领取任务中的预检失败持久保存步骤details.preflight，job响应附preflight_messages。暂存前冲突保持源原位，暂存后继续按日志处理；不得清理移动暂存。

preview.items附conflict_messages；space含required（新增量）、data_bytes（视频+明确归属资源数据量）、reserve、free和operation。共享/不可用资源不计入复制。move新增量0、预留16MiB；copy按同目标设备合并所有选择与资源，保留100MiB/最大单文件/5%中的最大值。draft可附preflight摘要（不含浮动free），旧草稿仍会重检。

copy目标继续独立于全部所选源；move允许原盘点根或其子目录，修正大小写或对调只认本次选中的源。修改目标仍产生新计划/摘要。raw_target在规范化前拒绝链接/重解析点，普通路径可含合法隐藏目录。当前240 UTF-16单位限制同时包含随机暂存名；超过时缩短路径，不能仅看最终文件名长度。此规则不宣称已验证全部旧长路径恢复。

已有源完整证明不能由新检测静默替换；完整校验期间设备变化拒绝，不登记到新卷。所有检查是当时条件，执行时继续核对归属/指纹，不覆盖外部文件。详见ADR0008。


## 备份恢复文件对账（开发候选）

POST /api/restore-preview，正文name（已存在的主库备份名），要求Host/Token及全局恢复写租约。与恢复共用后台静止检查，不跳过任务。响应id、digest、backup、ready、verified_count、retained_count、problem_count，以及最多50个retained_files.path、problems（code/job/path）；完整私有清单、指纹与日志不返回HTTP。预览只读原媒体，并保存私有固定计划。

POST /api/restore沿用name/confirm精确名称，新增reconciliation:{id,digest}。有物理历史须指定已保存且重新全量审计一致的计划；任意布尔值无效。资料/文件/归档变化400，需重新预览；租约冲突409。ready:false不自动修复/清日志。兼容终止纯资料keep/unbind_copy时保留旧无计划入口。恢复前保留完整旧DB及私有回执，恢复不移动/删除视频；返回rollback备份名。前端未通过不显示确认按钮，完整核对后列出留盘副本及数量。

文件位置不符须先在原整理任务审阅/确认反向；绑定未完/暂存存在须从对应任务处理。备份中的物理位置本已匹配时无需撤销。对账不将只读复制输入算作已重新校验对象。私有计划和回执格式见DATA/ADR0009，不能作为公开附件。


## 停止任务后的文件组跳过（第三十二批）

POST /api/organization/skip-preview：id、ordinal（JSON整数，步骤序号）。只读，沿用Host/NAS/Token保护。返回id/ordinal/digest、items（ordinal/source/destination/role/state）、bytes。视频及asset_id关联的字幕等共同列入；不单独遗弃拥有者。任务必须停止，waiting须已暂停；queued/running/维护、已有撤销、archive/unbind_copy及不完整日志拒绝400。

POST /api/organization/skip：id、ordinal、digest、confirmed:true；确认不是布尔真或摘要/状态已变化均400。事务内核对并追加持久skip决定及事件，批准payload不变，不写媒体。copy只允许pending/copying/verified，move/keep只允许pending；任一组成员有暂存移动/提交/绑定/完成则拒绝。返回ok、skipped（本组条目数）、state。不自动启动其余步骤，仍需既有control/resume。

progress新增skipped计数，processed仍仅done；listing新增total/processed/skipped聚合，来自本页任务的步骤，不加载清单全文。全部done或skip且含skip时以cancelled结束，界面“已结束 · 含跳过”，绝不标全批done；此时resume返回400。其它错误仍failed/partial。再次处理跳过文件需新计划。

执行器claim后重读决定；清理复制残片保留skip。旧checkpoint继续供对账/清理使用；详细安全边界见[ADR0011](../adr/0011-explicit-precommit-group-skip.md)。不支持跳过撤销任务或已进入不可安全省略阶段的文件，不把拒绝当作故障已解决。


## 盘点位置重连与替换登记（第三十三批）

GET /api/storage/device?id=...：只读取已登记ID，返回device，与设备列表的状态/快照摘要一致；未知400，沿用Host/NAS保护。

POST /api/storage/remap-preview：id、path；Token保护。返回id/alias/old_root/root/previous_identity/identity/stable/directory_matches/manual_required/digest/snapshot_files。只核对目录元数据，不创建目录或搬文件；链接、归档、稳定卷/已记录目录身份不符、另一登记或盘点运行均400。

POST /api/storage/remap：id、path、identity（原登记身份）、digest、confirmed:true；manual_required时另须manual_confirmed:true。确认事务重新核对当前登记、候选目录、证明和最新盘点；失效400，需重新预览。保留登记ID、快照与人工建议。此接口现在要求预览和精确确认，旧原生prompt调用已转到新页面；尚无稳定外部API承诺。

POST /api/storage/register新增new_location布尔值，默认false；卷或目录已变化默认拒绝，true明确创建独立登记并保留旧记录。当前对象已有匹配登记则复用，避免重复创建。设备列表新增status（online/offline/identity_changed/directory_changed/permission_denied/linked/not_directory/unavailable）及directory_verified；online为可用状态，不等于完整内容已校验。

storage_root_proofs是新增登记证据，不改变物理任务批准。已批准任务在挂载变化后的路径恢复仍未完成，不能拿此登记接口代替；详见[ADR0012](../adr/0012-recorded-directory-proof-and-reconnection.md)。


## alpha.7 整理根目录校验

新计划将可核验的现存整理根的卷身份与目录文件 ID 保存到批准内容。批准前复查该证明。客户端可以 POST `/api/organization/recovery-roots`，提供任务 `id` 和 `replacements` 对象，键为原批准根目录，值为拟重连的绝对目录。成功返回 `roots` 对象。沿用本机请求令牌和 NAS 鉴权。旧计划、不可验证卷或准备时尚未建立的根目录可能缺少证明，校验请求会明确失败。

该接口仅核验整理根的身份。后续有效路径授权还须验证对应阶段的源、暂存、目标、绑定和撤销证据，再由相应执行器消费。原批准清单和检查点保持原样。


`POST /api/organization/recovery-map-preview` 使用相同参数，要求任务已停止、没有活动租约、等待资源或维护操作。返回批准摘要、检查点摘要、已验证根映射及本次预览摘要。`POST /api/organization/recovery-map` 接受相同参数、预览 `digest` 和 `confirmed: true`，在事务中重新核对任务及根证明后保存独立授权。预览期间任务或检查点改变时必须重新审阅。登记动作本身不排队、不写媒体。复制任务更换源根，或更换已有目录证明且尚未绑定的目标根后，可使用原有继续入口。首次领取事务验证检查点摘要并激活授权，申请原路径和有效路径的资源锁。执行器按原相对路径复核源文件身份及哈希。目标重连时映射暂存及提交路径，复核目录、卷、文件 ID 和内容后继续。待对账的任务会保护原路径与有效路径。清理和复制解绑预览读取生效后的路径。同盘移动及其已批准的反向移动可重连后续跑。移动暂存随源目录映射，绑定保留原清单路径作为任务键。已绑定旧目标、同一任务再次更换已生效目标、归档、复制解绑及原位保留重连仍需核对。备份恢复对账支持当前库与备份持有相同的已生效映射，并能复核对应目录证明的情况。对账以有效路径回放，批准清单仍按原摘要校验。映射不一致或已验证位置不可用时，恢复需先核对，使用重连后的有效备份。

## Beta.6 跨盘关联及恢复

| 方法及路径 | 参数 | 返回及行为 |
|---|---|---|
| GET /api/storage/relink | id | 原条目是否有完整哈希、主位置是否在线、已登记且通过目录身份和属性核对的候选列表。 |
| POST /api/storage/relink | id、snapshot、relative | 在当前片库范围重新核对候选并读取完整哈希。返回 linked 或 restored；候选过期时重新加载。 |
| GET /api/organization/recovery-options | id | roots 按批准清单的原根路径列出已登记候选的 alias、path，仅供选择。后续仍调用 recovery-map-preview、recovery-map，再继续任务或预览撤销。 |

详情查询使用原有 compare=1。每个版本的 parts_evidence 包含已知缺段数量 gap_count、至多五组 gaps、离线分段数 offline、与当前索引相符的盘点段数 inventory_parts 及外挂字幕格式 subtitle_formats。quality_evidence 按人工标记、自动待复核和自动已确认归类并列出影响段数，已忽略及过期发现不计入。数据取自 SQLite，比较请求无需打开媒体文件。

## Beta.10 自动归档扩展

同一管理员入口支持 `jp-actor-film`、`jp-film`、`film-version`、`series-episode`、`series-number`、`original`、`custom` 及既有布局。`options` 可含来源相对目录 `directory`、最低保留字节 `reserve`、序号位数 `padding`，自定义布局还需 `folder` 与 `filename`。后台试算由 `inspect` 返回 ID，`page` 按状态和 offset 取 50 项，`cancel` 撤销试算。返回项中的 `photos` 含写真源相对名与目标，`retained` 含保留的共享文件与原 NFO。容量数值单位为字节。修正接口可补充归档演员、片名、年份和版本。

`migration-preview` 核对试算摘要并固定文件清单，`migration-page` 返回清单分页。`migration-approve` 接受清单 ID、digest 和显式确认。跨卷迁移在任务完成后重新核对文件身份、完整内容、卷与片库绑定。`migration-retry` 仅对已完成复制且可复核的清单重新校验，需要显式确认。恢复备份或源清理中断后须重新核对实际位置。

## Beta.8 自动归档规则

管理员从硬盘管理配置规则。GET /api/organization/auto-archive 返回规则、待处理项和最近任务。POST /api/organization/auto-archive/preview 提交 device、target 和 layout（code 或 actor-code），返回预计文件数、字节、待确认项、去向与摘要。enable 提交相同参数、digest 和 confirmed:true。目标必须是已存在的独立目录。pause 停止生成新任务；已批准任务仍从整理任务页控制。correct 接受 device、relative、code 和可选 part，修正该位置的归档建议。

规则绑定来源与目标的卷及目录身份。后台固定每个复制清单，通过既有执行器校验、发布与绑定。SQLite 持久化规则、固定草稿和原整理任务的关联，重启沿用同一批准。数据库恢复后规则暂停。源文件的后续移动继续通过独立的源文件归档接口。

## Beta.9 存量硬盘

`POST /api/storage/selection` 额外返回 directory_total 和 directories（按视频字节数降序，最多 20 项）。完整目标容量估算保留在 plan.space。

`POST /api/storage/batch-review` 使用 snapshot、selected、kind、collection 和可选 start。返回自然排序的 items、前后建议和 digest。`batch-apply` 使用相同参数、digest 和 confirmed=true，在同一事务保存修改和历史。校验查询范围和该物理文件最近一次完成盘点的版本。每批可处理 1–200 项。分组需要同一目录，独立影片允许跨目录。`GET /api/storage/batch-history?offset=0` 每页返回 20 条。`POST /api/storage/batch-undo` 使用 id 和 confirmed=true；任一文件已变化时整批回滚。

`GET /api/storage/comparisons?offset=0` 返回 groups、total、offset，每页最多 100 组。使用各位置最新的已完成或部分完成盘点，排除隐藏目录，重叠位置去重。各行包含位置、外挂字幕、质量提示及匹配到的片库 ID。历史哈希和偏好用于筛选，核验绑定沿用 storage/relink 的现场校验与片库范围检查。任务 detail.source_outcomes 返回整个批次各来源的统计，与当前页独立。

## Beta.10.1 归档预览与恢复

沿用 /api/organization/auto-archive。分页预览新增 migration、migration-batch 与 review-groups；group 可读取一个作品的全部候选。options.deferred 保存本批暂缓的相对路径，仅用于固定清单，不可用于启用持续复制。migration-preview 遇到无删除权限的成员时返回 blocked，不生成执行清单。

迁移状态按 phase 与 actions 渲染。migration-recheck 仅读取原清单、根目录身份及权限，返回 blocked、剩余文件数、视频数与范围摘要。migration-revise 要求该摘要，重新核验幸存的完整文件组，生成 prepared 清单；迁移仍需 migration-approve 单独确认。migration-dismiss 仅适用于尚未执行、未关联任务的清单。旧记录缺 job 时按同一审批摘要恢复关联，保留 review 状态。已有任务的恢复和源清理继续使用原有接口。

单次迁移可传 options.only 和 options.deferred（各最多 5,000 条相对路径）。only 缺省表示全范围，空数组表示空范围。分页响应含 totals、reasons，可用 category 缩小范围；migration-page 提供与该摘要绑定的卷关系、源目标目录、成员与原位保留项。审批继续校验原摘要及文件身份。
