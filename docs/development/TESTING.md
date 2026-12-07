# 测试与验证规范

## 存量硬盘整理

运行 `python -m unittest tests.test_backlog tests.test_query_planner tests.test_beta6_relink`。使用第二个实际卷时将 `VELVET_TEST_SECOND_VOLUME` 指向可用的临时目录父级，运行 `tests.test_query_planner.QueryPlannerTests.test_two_sources_pause_reconnect_resume_and_undo`；夹具仅在新建子目录内操作。浏览器验收运行 `python scripts/check_backlog_browser.py`，覆盖窄屏批量修正和撤销，以及桌面目录容量、哈希比较和定位。

## 自动归档

Beta.10 发布验收使用 `python scripts/benchmark_auto_archive.py`，在临时目录创建 5 万个一字节文件，并通过 HTTP 验证试算、筛选、取消和每页路径。指定第二个 Windows 测试卷后运行 `python -m unittest tests.test_archive_migration_recovery` 可注入跨卷故障与进程退出。`check_windows_install.py` 支持用 `--baseline` 指定已发布的旧提交，并用 `--archive` 验收成品 ZIP。

用 `python -m unittest tests.test_auto_archive tests.test_media_locations` 覆盖启用摘要、双根身份、补资料、容量错误、编号修正、复制断点和位置迁移。Edge 验收使用 `python scripts/check_auto_archive_browser.py`，在临时实例的 390px 与桌面视口核对启用、刷新、暂停。执行整版进程测试时，Windows 使用能直接终止实际服务进程的 Python 解释器；虚拟环境重定向器可能先退出，留下被子进程持有的临时目录锁。


## PICO 4 头显播放

Windows 上运行 `python scripts/check_lan_browser.py`。隔离 HTTPS 环境使用合成视频验证管理员和观看账号从详情全屏播放当前文件、全屏被拒后的提示和内嵌播放，以及手机播放器的授权串流。模拟 XR 会话与头部姿态，使用真实 WebGL 和双色视频验证左右眼、转身后的 180° 黑边、360° 环绕及退出。头显验收分别记录原生控件全屏、详情快捷按钮和 WebXR 投影的实机表现。

## Beta.7 编号和内置刮削

运行 `python -m unittest tests.test_native_workflow tests.test_native_adapter_fixtures tests.test_source_catalog tests.test_library_query` 校验编号、解析、路由及一键补全。Windows 上执行 `python scripts/check_site_login.py`，用隔离 Edge 配置和本机合成站点验证打开会话、关闭窗口后复用及停用。两种宽度的管理入口由 `python scripts/check_discovery.py` 验证。合成测试不需要真实账号或媒体。

运行 `python scripts/measure_scrape.py` 可在隔离 SQLite 库比较推荐路线的首次获取和缓存命中。使用两个延迟 160 毫秒的合成来源，以及首来源延迟 250 毫秒后报超时的回退场景，各重复五次，记录中位数。该脚本只测调度和缓存。

## Beta.7 关注与发现

`python -m unittest tests.test_discovery -v` 验证两种来源的 HTML、署名和编号核对、同名冲突、跨来源合并、馆藏变化、忽略、定时更新、并发取消、分页及备份恢复。另用局域网观看者用例验证发现接口的访问范围。

`python scripts/check_discovery.py` 在临时片库启动本地服务，用合成来源 HTML 完成实际 HTTP 请求处理和页面交互，覆盖 1280px 与 390px 的 Edge。真实站点连通性和 iPhone Safari 单独记录。

## Beta.5 演员流程

运行 `python scripts/check_actor_profile.py`，使用系统 Edge 和 Playwright。脚本在临时片库和空闲回环端口验证 1280px 与 390px 下的搜索、逐片署名、裁剪像素、刷新及恢复自动头像。服务端的身份、偏好与完整备份回归见 `tests/test_library_governance.py`、`tests/test_people_catalog.py` 和 `tests/test_full_backup.py`。

## 通用命令

```bash
python -m unittest discover -s tests -t .
python scripts/release.py --check
git diff --check
```

从仓库根目录运行命令。定向测试使用 `tests.test_模块名`。旧版本 Git 标签中保留旧目录和当时的命令。

Beta.1 局域网回归使用 `python -m unittest tests.test_lan_owner tests.test_lan_restart`。证书与二维码验证需先安装 `requirements-lan.txt`。Windows Edge 390px 浏览器验收需要 Node.js、带 libx264 的 FFmpeg、OpenSSL（Windows 可使用 Git 自带版本）和 Playwright 1.65.1。设置 `VELVET_BROWSER_CHANNEL=msedge` 后执行 `python scripts/check_lan_browser.py`。浏览器分别覆盖管理员及观看账号，TLS 信任另由回环接口和独立设备核验。 [局域网验收](../LAN-ACCESS-REQUIREMENTS.md)

构建同提交的源码 ZIP 和 Windows ZIP 后，执行 `python scripts/check_windows_install.py --archive <windows-zip>`。使用真实装包入口、新库和 Alpha.16 副本测启动、备份恢复和回滚。`python scripts/soak_beta.py --output <新目录> --port <空闲端口>` 默认运行 24 小时，记录候选提交、健康、片库、详情和原位 Range。发布前读取完整的 `summary.json`，启动或短时通过单独记录。

release.py只检查Git跟踪/暂存文件；新增文件需先加入Git。它检查Python/JS语法、部分隐私模式、文档本地链接、静态资源与Docker、版本记录，不运行后端测试，也不替代人工秘密审查或浏览器验证。无需每次变更重复完整发布流程；按影响选检查，正式发布再完成全套。

## 测试边界

- 后端用临时SQLite、模拟服务和虚构路径，保持测试独立，不依赖个人账号/片库/在线站点。
- OCR规则测试不要求模型或网络；真实OCR验证另装可选依赖，用合成水印/字幕、记录模型版本及误报边界。
- FFmpeg集成用合成短片、截断副本和源文件SHA-256，禁止破坏原媒体。明确探测/抽样/全解码的范围。
- 任务覆盖重复提交、取消、子进程退出、恢复、重试上限、文件变化和人工覆盖。
- 数据变更覆盖空库、旧库、重复迁移、含队列备份恢复；不能只测全新数据库。

## 浏览器验收

相关场景选择验证：列表与空状态、筛选重置、分页/跳转、每页数量、前进后退、详情返回、分集/版本选择、批量范围、异步更新、未保存编辑、隐私遮图及跨标签页、排除/恢复、键盘与窄屏。

截图只用合成资料，保存在独立输出目录；不把私人封面、OCR文字或路径用作公开证据。页面能打开、脚本语法通过、后端测试通过均不代表交互通过。

片库卡片触屏预览：提供 Playwright 和 Edge 后执行 `python scripts/check_card_preview.py`。仅用合成片库和模拟剧照，验证 390px 触屏、预览请求切换、隐私中止与键盘焦点；不是实体设备或外部图片来源验证。可用 `--port` 指定空闲端口；`--privacy` 改跑 390px 键盘焦点及片库文字隐私开关、关闭恢复和刷新。
## 报告格式

环境：系统/Python/浏览器/FFmpeg及相关依赖；命令/场景；通过/失败；验证数据类型；未覆盖项；复现步骤。测试数量是当次结果，新增测试后不要继续复制旧数字。

Windows/Linux CI 随候选提交运行。合并保护、实际 NAS、独立设备及全编码矩阵按交付台账核对。

## alpha.7 专项验收

按 [alpha.7 需求](../ALPHA7-REQUIREMENTS.md) 记录验收 ID、基线提交、候选提交、场景、期望、实测和结论。需求已定，以下场景需要在本轮开发中执行。

- 性能 A7-01–04：复用下文合成样本和基准工具。同机区分保留索引冷启动、首次构建、暖首屏、新查询和重复查询，另测图片与后台负载。进度条用合成延迟与错误验证。
- 任务 A7-05：用合成文件验证正确映射、错误卷与目录、文件变化、阶段恢复和回滚；核对物理日志、绑定及目标不覆盖。
- 功能和 UI A7-06–15：沿真实入口验收筛选、批量范围、失败重试、手动决策、浏览历史、桌面与窄屏。设备验证附实际设备覆盖。
- 发行 A7-16：从 alpha.6 合成数据做升级与回滚，核对运行状态和关键资料，再验证冻结候选的解压源码包。

## alpha.5工具

`python scripts/preview_alpha5.py`提供独立合成UI；`python scripts/benchmark_library.py --counts 10000 50000`量测接口；历史alpha.5验收使用从alpha.4迁移的脚本；该历史命令见ALPHA5-VALIDATION，当前alpha.6脚本见下节，不将旧命令冒充当前可复现入口。源码包不含.git，演练可从开发checkout执行；包内后端测试不依赖Git。不得将HTTP时间写成首屏时间，或把模拟FAT32写成实机验证。


## alpha.6实际跨卷合成演练

Windows可选命令：`python scripts/rehearse_cross_volume.py --target-parent D:/`。来源默认系统临时目录，也可显式--source-parent；两父目录必须已存在且位于不同实际卷。只在两者下各新建唯一临时子目录，写合成字节视频/字幕/哨兵和独立应用库；退出清理这些自有临时目录，不读或整理已有文件。不使用-O，演练依赖断言。

覆盖跨卷copy/完整哈希/提交检查点中断与恢复/绑定/复制解绑/同盘move及反向/选定人工资料与非任务文件保留，输出摘要不含路径/GUID。它不是物理拔盘、真正进程强杀、有效视频解码、exFAT或浏览器测试。仅选已有授权的测试位置，不用生产资料目录。


### alpha.6预检测试

test_organization_preflight使用独立临时文件，覆盖只读预检、大小写/Unicode、暂存名预算与UTF-16、原目录合法名称、所选资源整批容量、源证明及设备变化。Windows NTFS用可用pwsh/Windows PowerShell对自有临时目录/文件设置DACL，验证拒绝创建/读取后恢复原SDDL；输出不含账户SID或安全描述符。优先符号链接，当前机器无该权限时用自有目录junction验证拒绝，结束只移除自建链接。

FAT32/只读卷/空间容量为模拟；实际DACL不等于所有网络ACL通过。rehearse_cross_volume仍独立验证实际C/D NTFS，断点是合成SystemExit，不是物理拔盘。浏览器目标抢占使用自建外部哨兵，修正路径绕开，结束核对哨兵及源/目标哈希、mtime与受保护字段。


### alpha.6恢复与升级

`python -m unittest tests.test_restore_reconciliation tests.test_full_backup tests.test_video_ids tests.test_organization_http -q`覆盖主库/离线对账、完整回执、恢复ID水位、真实HTTP名称确认/鉴权/计划过期。移动六个检查点使用合成SystemExit，保留步骤并通过批准反向后对账；不是物理拔盘或进程强杀。

`python scripts/rehearse_upgrade.py`当前默认从alpha.5发布提交44f7373取源码，重复迁移后复制/移动/反向，恢复前完整对账、保留副本与回执，再启动旧程序核对18类资料、4张内置库表、两份配置及6个图片/OCR证据缓存。核对每一步人工决定，受控模拟执行队列且禁止外部请求，详见[升级验收](../ALPHA6-UPGRADE-VALIDATION.md)。可用--baseline指定兼容alpha.5模式的历史，不承诺任意旧版本；不是实际OCR识别或灾难恢复矩阵。源码包没有Git历史，演练从checkout运行，不能冒充包内测试。默认提交依据本地Git历史，不假设存在版本标签。

`python -m unittest tests.test_upgrade_preservation -q`不依赖Git，覆盖已改变的人工资料/图像/内置缓存完整恢复与重启队列规则，随默认全量测试执行。scripts/upgrade_fixture.py仅用于合成演练，不导入生产数据。


`python -m unittest tests.test_presentation_identity tests.test_features tests.test_library_query_core tests.test_library_query tests.test_server_browse tests.test_location_core tests.test_upgrade_preservation -q`核对身份/展示一致性、人工字段锁与查询/位置/恢复。历史键与聚合比对、同机HTTP计时的实际证据见ALPHA6-PERFORMANCE；没有浏览器绘制时不宣称首屏验收。


`python -m unittest tests.test_movie_details tests.test_movie_detail_view tests.test_server_browse tests.test_library_query tests.test_library_query_core -q`覆盖分页/首选/续播/跨页下一段/隐藏成员编辑上限/NULL旧数据/schema1聚合迁移、鉴权与恢复/重启令牌、缓存适配与关闭后迟到响应。实际媒体解码和全部关闭/导航入口仍需独立验收。

`python scripts/benchmark_movie_details.py --counts 10000 50000 --output report.json`用独立进程覆盖单作品的极多分段和极多版本。每场景先记录索引准备，再测首次详情及20次暖HTTP、响应字节、每请求呈现文件数、进程峰值；禁止全作品hierarchy，超大编辑必须在加载前拒绝。HTTP不是浏览器绘制；较慢压力场景不靠删测或改目标放行。

`python -m unittest tests.test_detail_navigation tests.test_library_query tests.test_movie_details tests.test_movie_detail_view tests.test_server_browse -q`覆盖关闭确认的取消/放弃/Esc、演员/标签跳转、确认过期后不关另一文件，以及非代表分段的演员/标签/厂商/标题命中、跨版本标签隔离、排除目录和旧匹配快照失效。Node用例执行实际内联处理器；不等于真实视频播放或浏览器原生离页提示验证。质量备注等其它表单、全部管理/历史入口仍需分别审计。

`python -m unittest tests.test_presentation_identity tests.test_library_query tests.test_movie_details tests.test_library_query_core -q`还覆盖列表窄投影的384组合与人工标题保护、旧自定义完整展示回调、HTTP主库恢复后重新查询、NULL/缺列升级及匹配/选择结果。完整展示的Git基线差分在开发checkout核对；不是只比较两个同用新helper的实现。benchmark_browse计入首次投影与范围构建，不预热后再冒充冷启动。

`python -m unittest tests.test_review_navigation tests.test_detail_navigation tests.test_server_browse tests.test_movie_detail_view -q`验证取消/迟到结果转发、质量草稿刷新及保存中继续编辑、关闭清理与分段隔离、质量独立离开确认、移除库记录的当前/迟到处理。异步Node场景需显式完成标记，未完成不能仅凭进程exit0通过。浏览器合成样本另验证只改质量表单的切换/物理入口/工作台/关闭、标记刷新、独立保存和丢弃后重开；不是实际视频解码/续播或全部管理/排除入口验收。

### 可播放合成片库与排除确认

`python scripts/preview_alpha6_playback.py --port 9873 --report work/playback-fixture.json`需要PATH上带libvpx的FFmpeg；报告可省略，只留本地，不提交。脚本只在新临时目录生成3个320×180无音轨VP8 WebM及哨兵，建立第20/21段可播放、其它段离线的22段样本，另有独立影片；注册独立媒体根，禁用联网与自动化。通过既有runtime/stop安全退出后检查媒体/哨兵SHA和mtime_ns。它不是原媒体测试或所有编码认证。端口必须空闲，测试不复用生产目录。

浏览器实际验证第20段6秒播放结束时草稿确认、取消保留/放弃后跨页到第21段4秒并停止于缺失的22段、结束后重播从零；排除取消/确认/恢复、两表单草稿、390px确认页和Esc。10项相关客户端回归还覆盖旧进度/刷新/重播回调、旧元数据、续播取消、确认页重复提交/Esc应用中保护、失败与陈旧/迟到结果。该合成样本不替代大库浏览器首屏、音轨/全屏、物理断盘或最终发行包验收。


`python -m unittest tests.test_detail_metadata tests.test_detail_navigation tests.test_review_navigation tests.test_movie_detail_view tests.test_server_browse -q`还覆盖资料保存期间继续输入、单次提交、失败保留、另一详情/同ID重开/待定导航的迟到隔离，关系改变的400分页重试、人工+自动标签和演员链接即时更新、历史演员页标题与分页。保存回读使用原详情及既有导航代数；不是另一个业务任务代数。浏览器用上述可播放样本验证实际保存后的链接/锁/分页、独立质量草稿、演员历史和播放器在桌面/390px内容区内可见；模型网络延迟不能写成浏览器实测。


### 未预热的大库浏览器样本

`python scripts/preview_alpha6_browse.py --count 50000 --port 9873 --report work/browse-ui.json`（另以10000运行）生成独立临时虚构索引，断言未建作品关系/投影；仅自有本机服务，无后台刮削或媒体读取。使用终端输出的完整URL，它显式给出全部视频/第一页/48条，避免浏览器旧view污染；descriptor含私有临时数据路径，只保留本地。脚本记录首页请求的User-Agent供环境核对。

浏览器只读body[data-library-ready-ms]，它从导航起计时，在卡片绘制后两次requestAnimationFrame设置；等待该属性再记录卡片数量/总数，reload后另记暖首屏。不是图片解码/LCP或20次暖HTTP的替代；不要把误恢复旧筛选的空页当成大库首屏。通过带Token的runtime/stop退出，关闭测试页。生产进程保持原样。

`python -m unittest tests.test_library_query_core tests.test_library_query tests.test_movie_details tests.test_server_browse tests.test_presentation_identity -q`包含质量空记录两种等价规则状态、无画质/NULL/负值、人工水印/接受/指纹过期、目标变化，以及过滤条件下全局统计的偏好/缺失/分段语义。卡片TEMP聚合仅当前连接，不改范围缓存或持久schema。


### 文件组跳过

`python -m unittest tests.test_organization_skip tests.test_organization_cleanup tests.test_organization_http tests.test_restore_reconciliation tests.test_disk_skip -q`验证成组/摘要/停止状态、commit/bind/move-stage拒绝、copy/move/keep其余范围、重启和claim竞态、暂停/继续、复制及verified暂存清理保留决定、复制解绑/移动反向和主库备份恢复。跳过不修改批准清单或伪造done。

`python scripts/preview_alpha6_organization.py --report work/organization-ui.json`只在新临时目录建立两段合成字节视频及一份字幕、哨兵，批准并暂停一个copy任务，不开自动刮削。用输出URL打开任务，审阅Skip Example文件组，返回应不执行；确认后刷新仍2项跳过；继续应只生成Continue Example目标，已完成1/跳过2及历史一致。它不是播放编码或真实媒体测试。安全runtime/stop可能先waiting:true，应等工作线程停止后同端点再试；成功退出复核源/哨兵SHA和mtime不变。descriptor含临时本机路径，仅留本地。

test_disk_skip执行真实确认处理器，验证请求中同时锁按钮/复选框、重复提交、失败解锁、旧响应不跳转新页面；Node必须有显式完成标记，不把挂起Promise的exit0计为通过。


### 登记目录身份与重连

`python -m unittest tests.test_storage_reconnect tests.test_storage_reconnect_http tests.test_storage_reconnect_client tests.test_storage_inventory tests.test_storage_file_details tests.test_organization_service -q`覆盖同目录改名、同卷其它目录/等属性替换拒绝、独立根/模拟新卷、旧表重复升级/不编造证明、扫描和摘要变化、盘点途中换卷、单设备权限失败、规划/准备及详情目录保护。HTTP覆盖ID、Token/NAS、确认/摘要和独立人工确认。Node用真实表单处理器验证单次提交、失败/迟到隔离和登记期间继续输入保留；不等于浏览器注入网络延迟。

`python scripts/preview_alpha6_reconnect.py --report work/reconnect-ui.json`建立独立临时合成位置：一个目录登记后改名、一个删除应用证明的旧登记、一个路径替换后保留原目录、一个等内容错误目录及哨兵。使用输出设备页及descriptor的候选路径；验证错误目录拒绝、确认重连/快照/详情、旧登记双确认/390px、替换目录默认拒绝及明确新登记保留旧快照。所有源SHA/mtime退出复核，runtime/stop安全结束。它模拟目录位置变化，不是实际拔盘、盘符变化、exFAT或已批准任务的路径恢复测试。
