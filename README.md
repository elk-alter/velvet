# Velvet

**Velvet 是一个本地视频库。** 在浏览器里把散落在电脑和移动硬盘上的视频集中整理，按封面、剧照、标签和画质挑片，直接播放或续播。

[下载预发布版](https://github.com/elk-alter/velvet/releases) · [快速开始](#快速开始) · [完整功能](docs/FEATURES.md) · [更新记录](CHANGELOG.md)

![Velvet 视频库界面概念图](docs/assets/hero.svg)

## 能做什么

- **快速挑片。** 按标题搜索，组合标签、演员、厂商、分辨率和观看状态筛选，还可以保存常用筛选。封面、剧照和本地截图帮助预览，隐私模式可一键遮挡图片。
- **一个入口管理同一部影片。** 不同画质的版本和分段归到同一部影片下。详情中可以并排对比画质、大小、外挂字幕及缺段，再选择版本续播。浏览器支持的格式可直接播放，也可加载同名或可确定归属的语言后缀 SRT、VTT 字幕。
- **关注演员和系列。** 在「关注与新作」查看已入库和待关注的作品，可忽略发现或随时恢复。
- **自动补齐资料。** 读取同名 NFO，或用内置引擎和可选的外部服务补全标题、封面、剧照及标签。可查看来源、处理失败项并锁定手工编辑的字段。 [元数据与配置](docs/USAGE.md)
- **盘点和整理多个硬盘。** 查看文件、重复副本和离线快照，先审阅目标路径、容量与冲突，再确认复制或同盘移动。整理任务有校验记录，支持恢复与撤销。 [硬盘整理指南](docs/ALPHA6-OPERATIONS.md)
- **发现需要检查的文件。** 按解码异常、目标画质等条件找出待处理文件。可选的本机 OCR 能标出疑似水印，附上抽样截图供人工确认。 [文件质量与待处理](docs/FILE-QUALITY.md)
- **同网设备浏览和管理。** 在 Windows 主机开启局域网访问，手机、平板和电脑用浏览器登录。管理员使用完整片库管理，观看账号访问选定媒体库。 [局域网访问](docs/LAN-ACCESS-REQUIREMENTS.md)

## 快速开始

1. 安装 **Python 3.10 或更新版本**，从 GitHub Releases 下载 Velvet 的 Windows ZIP 并解压。 [下载](https://github.com/elk-alter/velvet/releases)
2. 双击 `Install-Velvet.cmd` 选择数据目录。需要新版界面请使用 Windows ZIP。直接从源码运行 `启动.bat` 或 `python app.py` 默认提供旧界面。
3. 在浏览器打开 Velvet，点击「导入目录」，选择一个存放视频的目录。 [打开本机 Velvet](http://127.0.0.1:8765)

安装 FFmpeg 和 ffprobe 后可生成本地截图并读取分辨率、时长等媒体参数。基础浏览可直接使用。想启用内置刮削时，在解压目录运行以下命令，再到「刮削中心 → 执行与网络」选择「Velvet 内置」。 [FFmpeg 下载](https://ffmpeg.org/download.html) · [刮削配置](docs/BUILTIN-SCRAPING.md)

```powershell
python -m pip install -r requirements.txt
```

## 数据与部署

视频原位导入。数据库、设置和缓存默认保存在 `data/`，也可通过 `VELVET_DATA` 指定存放位置。启用联网刮削后，会向所选来源或服务查询影片编号。 [数据与备份](docs/USAGE.md#数据与备份)

Velvet 继续以 Windows 为主要实测环境。Beta 预发布提供安装、数据副本升级和回滚。Docker Compose 可部署到支持容器的环境，具体机型的实测范围见交付台账。 [部署与升级](docs/DEPLOYMENT.md) · [交付台账](docs/DELIVERY-STATUS.md)

## 开发与参与

Velvet 使用 Python、SQLite 和原生 Web 技术。AI 参与开发、测试与文档维护。后端位于 `velvet/`，界面位于 `web/`，测试位于 `tests/`。 [开发文档](docs/development/README.md) · [开发 Skill](skills/velvet-development/SKILL.md) · [参与贡献](CONTRIBUTING.md)

后续开发按路线图推进，版本变更集中记录在 CHANGELOG 和 GitHub Releases。 [路线图](docs/ROADMAP.md) · [CHANGELOG](CHANGELOG.md) · [Releases](https://github.com/elk-alter/velvet/releases)

以 GPL-3.0 许可发布。 [许可证](LICENSE) · [第三方说明](NOTICE) · [安全反馈](SECURITY.md)

Windows 安装包已内置新界面，支持悬浮导航、组合筛选、网页小窗和系统画中画。 [Beta.10.1 使用说明](docs/RELEASE-0.1.0-beta.10.1.md) · [后续路线图](docs/ROADMAP.md)
