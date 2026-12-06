# 部署

主要使用路径是 Windows + Python + 本地浏览器。macOS/Linux 的原生目录选择与播放器分支未完成全面实机验证。

## Windows 安装与升级

Beta.1 Windows 候选提供 `velvet-*-windows.zip`。安装前准备 Windows 上的 Python 3.10 或更新版本。FFmpeg 和 ffprobe 用于媒体探测与截图，可在安装后补齐。解压整个安装包，双击 `Install-Velvet.cmd`，选择资料目录和本机端口。安装在当前 Windows 用户目录中建立独立 Python 环境并安装应用依赖，需要能访问 Python 包源。离线环境可从已准备的 wheel 目录通过 `--wheelhouse` 安装。

安装完成后，通过 `%LOCALAPPDATA%\Velvet\Velvet.cmd` 打开片库。也可以传入 `status`、`start`、`stop` 或 `restart` 管理服务。程序与资料分别保存。本机服务仍默认监听回环，局域网通过「设置 → 局域网访问」启用独立的 HTTPS 入口。 [局域网流程](LAN-ACCESS-REQUIREMENTS.md)

已有片库升级时请选择包含 `library.db` 的资料目录。旧源码安装还可填写旧程序目录。安装器在依赖准备完成后安全停止旧实例，复制资料并在新副本上迁移。健康检查及首页通过后切换日常入口。升级前资料和旧程序保留，可运行 `Velvet.cmd rollback` 确认切回。回滚打开升级前保存的资料，不合并升级后新增或修改的收藏、评分、进度和设置；这些修改仍保留在新版的资料副本里。回滚前建议另行备份新版资料。新增物理整理操作后，需要先完成文件日志对账再回滚。回滚不会移动或删除视频。

完整离线备份包含主库、内置刮削库、设置及整理对账资料。备份时可使用 `-IncludeCache` 加入图片缓存。选择独立于数据目录的 ZIP 路径，维护命令如下。

```powershell
.\Velvet.cmd stop
.\Velvet.cmd backup-full -Archive "D:\Backups\velvet-full.zip" -IncludeCache
.\Velvet.cmd verify-full -Archive "D:\Backups\velvet-full.zip"
.\Velvet.cmd start
```

恢复前同样停止服务。有文件整理历史时，先执行 `restore-preview -Archive <ZIP>` 并审阅回执，再用 `restore-full -Archive <ZIP> -PlanId <ID> -PlanDigest <摘要>` 恢复。主库只有元数据变更时，可以直接从已校验的 ZIP 恢复。完整备份可能包含来源凭据，应私下保存。局域网证书信任随本机配置保留在升级副本，跨机器从完整备份恢复时重新启用和配对。

## Docker 与 NAS

要求目标设备支持 Docker Compose v2。使用源码中附带的 Dockerfile 在设备上构建。建议先准备一个只有合成媒体的独立共享目录和空数据目录。

1. 复制 `.env.example` 为 `.env`。
2. 填写至少 12 位的 `VELVET_PASSWORD`、媒体共享目录 `MEDIA_PATH` 和应用数据目录 `DATA_PATH`。预先创建这些目录。容器默认使用 UID/GID `1000:1000`，可用 `VELVET_UID` 和 `VELVET_GID` 设为 NAS 专用账号。向该账号授予数据目录读写权限，以及媒体目录读取和遍历权限。
3. 宿主机有 Python 3.10 或更新版本时，可执行 `python scripts/nas_up.py`，预检目录后启动 Compose。可用 `--check` 单独预检。也可在 NAS 面板核对目录后从面板启动。用 `docker compose ps` 确认状态为 healthy，启动失败时用 `docker compose logs --tail 50 velvet` 检查目录、权限与端口。
4. 默认从宿主机访问 `http://127.0.0.1:8765`。局域网访问在 `.env` 中把 `VELVET_PUBLISH_IP` 设为 NAS 的指定局域网地址，再运行同一启动脚本。客户端打开该地址，使用 `VELVET_USER` 和密码登录。
5. 从片库点「导入」，浏览容器目录 `/media` 或其中的子目录。NAS 的物理路径只在 `.env` 使用。移动宿主机目录时保持容器挂载目标 `/media`，已有索引可以继续读取。

媒体和容器系统目录保持只读。数据与备份位于 `DATA_PATH/runtime`，进程锁位于同一个宿主机挂载的上层目录。实际改名、移动、复制与撤销由 Windows 本机的硬盘整理工作区执行。NAS 播放受浏览器解码能力影响，遇到不兼容格式时从设备的共享目录使用本地播放器。服务端目录选择器以及经过认证的 `GET /api/server-media` 可以查看挂载状态。

部分 Docker Compose 环境仍会自动创建拼错的绑定目录。启动脚本在宿主机核对 Compose 解析出的实际路径。已解压 alpha.14 或 alpha.15 的用户可以从当前仓库取预检脚本，用 `--project-dir` 指向解压目录。通过 NAS 面板启动时，两个宿主机目录应已存在且相互独立。 [Docker Compose 上游记录](https://github.com/docker/compose/issues/13602)

HTTP Basic 在明文 HTTP 上不加密。局域网以外通过 VPN 或 HTTPS 反向代理访问，并用防火墙限制直连。品牌、架构和设备覆盖以 [交付台账](DELIVERY-STATUS.md) 的实测记录为准。

## 备份与升级

### 同一 NAS 实例升级与回滚

用「设置 → 备份与恢复」生成应用备份。执行 `docker compose stop` 等待进程退出，再把整个 `DATA_PATH` 离线复制到独立目录。保存旧版源码及挂载配置。新版用这份数据的副本启动，核对版本、媒体路径、标记、偏好、进度和缓存。回滚时停止新版，使用旧版程序和升级前数据目录，保持同样的 `/media` 映射。数据库恢复依照原有任务对账流程。

从 alpha.13 及以前的 Compose 配置升级时，旧版把宿主的应用数据目录直接挂到 `/data`。先安全停止旧实例，将这个数据目录整体复制到新版的 `DATA_PATH/runtime`，使数据库位于 `DATA_PATH/runtime/library.db`。保留旧目录以便回滚。

升级前停止后台任务并做备份。保存 `data/`，其中可能含私人资料和凭证，不进入源码仓库。保留旧程序和备份作为回滚依据。媒体路径映射、跨系统迁移和备份恢复需在测试目录先演练。

## alpha.7 → alpha.8

使用完整离线快照，在独立数据副本上迁移。alpha.8 派生索引模式为 11，首次查询按需重建并显示进度。升级后核对原索引 ID、字段锁、偏好、人工标记、质量决策和设置，再确认自动化运行。

数据位于程序目录外的实例，启动、状态和重启命令始终传入同一 `--data`。例如，在解压程序目录运行 `python service_control.py restart --data ..\runtime-data --port 8765`。本机部署在外层交付目录提供使用该数据目录的启动和重启脚本。回滚采用旧程序及升级前数据快照，物理整理记录仍按原有对账流程处理。

## alpha.1 → alpha.2

1. 记录当前数据目录；在任务页暂停自动刮削，等待扫描、同步、剧照任务结束后停止进程。
2. 复制整个数据目录到独立备份位置，并保留旧版源码。主片库内置备份不能替代这一步，因为它不含独立来源缓存和图片。
3. 将新版源码解压到新目录；配置 VELVET_DATA 指向原数据，安装 requirements.txt 后启动。
4. 检查 `/api/health` 报告版本、片库数量、关系、偏好和缓存；再恢复原自动化开关。
5. 出现异常时停止新版，恢复升级前完整数据快照并运行旧版；不要假定旧程序能反向读取所有迁移。

数据目录可能含连接凭据，备份应留在受控位置，不作为 GitHub 附件。此流程给出操作边界，完整跨版本恢复演练仍是下一阶段 P0。

## alpha.5补充

新版后台启停、完整离线双库备份、恢复和只读盘点使用 [操作指南](ALPHA5-OPERATIONS.md)。合成alpha.4升级/回滚已演练；这不代表跨NAS灾难恢复认证。历史升级段落中“恢复演练待完成”仅描述当时状态。

## alpha.5 → alpha.6

等待任务结束并停止旧服务，备份整个数据目录并保留旧程序。将 alpha.6 源码解压到新目录，确认离线副本完整，将 VELVET_DATA 指向供新版迁移的数据副本后启动。核对监听进程和 /api/health 版本，再检查片库数量、关系、人工字段、图片与任务。记录启动时的自动化策略并核对原设置。先用少量文件验证整理计划。

需要回滚时，先按整理日志核对并处理已执行的文件操作，再恢复升级前的完整资料备份与旧程序。详见 [操作指南](ALPHA6-OPERATIONS.md) 和 [升级演练](ALPHA6-UPGRADE-VALIDATION.md)。
