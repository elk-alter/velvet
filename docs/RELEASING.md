# 发布流程

适用：0.1.0-alpha.2 起。Beta.1 候选开始构建并验收 Windows 安装包。容器镜像另行发布和验证。

## 发布候选门槛

以 [规划索引](PLAN-INDEX.md) 指向的版本需求和 [交付台账](DELIVERY-STATUS.md) 核对 P0 验收。候选记录应包含提交、测试环境、通过项、剩余问题、设备覆盖和升级回滚证据。范围变更按 [开发流程](development/WORKFLOW.md) 记录。候选提交一旦变化，复核受影响证据并重新生成附件和校验和。发布后核对标签、附件和版本说明。部署另记运行版本及健康结果。

## 准备

1. 核实 [功能清单](FEATURES.md)、[需求表](REQUIREMENTS.md)、[路线图](ROADMAP.md) 与实现一致。
2. 更新 VERSION、README、CHANGELOG 和对应版本说明；保留历史版本文档。
3. 使用 Python 3.10+ 和 Node.js；安装 `requirements.txt`，准备 Git。Node.js 只用于开发/发布语法检查，不是应用运行依赖。
4. 运行 `python -m unittest discover -s tests -t .`。界面变更补浏览器验证。目录或打包配置变更同时验证解压后的 Windows 入口及 Compose 镜像。
5. 将预期公开文件加入 Git 暂存区，再执行 `python scripts/release.py --check`。检查只覆盖 Git 已跟踪/暂存文件，不能代替人工隐私审查。

检查内容：公开路径、常见凭据模式、文档本地链接、Python/外部及内联 JS 语法、前端静态路由与 Docker 资源、版本与变更记录。检查不访问个人片库，不导入 app.py，不请求资料来源。

## Windows 候选前端

使用新界面的 Windows 包需向 `scripts/release.py` 显式传入 `--frontend-bundle <已核验的 velvet-ui-构建号.zip>`。先比对候选验收记录中的静态包 SHA-256。构建器校验清单、文件集、入口标识和各文件摘要后，将静态资源写入 `payload/web/candidate`，将清单写入 `payload/windows/frontend.json`。不传参数时生成原界面安装包，源码归档不包含构建产物。不要把未核验的上传文件当作安装输入，摘要校验只检测内容是否一致。

正式构建仍要求干净的已提交版本。工作树内的隔离验收用 [Windows 检查脚本](../frontend/acceptance/README.md) 构造只含运行文件的本地演练包，不生成发布版本。检查解压后的安装、重启和回退，核对 `active.json` 中的 `current.frontend` 与服务返回的 `velvet-build`，并逐个检查 HTTP 内容摘要。演练包、数据库与日志不进入 Git。

## 构建与发布

```bash
# 检查通过后提交，工作树必须干净
python scripts/release.py --output dist
# 校验/解压源码包，在隔离目录运行同一套测试
# 本次版本示例：
gh release create v0.1.0-alpha.2 dist/velvet-0.1.0-alpha.2-source.zip dist/SHA256SUMS.txt --prerelease --title "Velvet 0.1.0-alpha.2" --notes-file docs/RELEASE-0.1.0-alpha.2.md
```

源码包来自已提交的 `git archive HEAD`，只包含版本化文件。核对发布标签指向测试过的提交；发布时建议附 `--target` 指定该提交。SHA256SUMS.txt 是完整性校验，不是数字签名。GitHub 自动源码归档可能与附件 ZIP 字节不同，校验和只针对附件。

Windows ZIP 使用同一提交的归档内容，附 `Install-Velvet.cmd`。将 `*-windows.zip` 和校验和纳入 beta.1 附件。Windows CI 解压安装包，在临时目录验证安装、旧资料迁移、服务启停及回滚。源码和 Windows ZIP 均依赖系统提供 Python 与可选 FFmpeg，安装依赖通过 Python 包源或预备的 wheel 目录取得。公开附件在上传前仍须检查运行数据、私人图片、本机路径和凭据。 [Windows 安装](DEPLOYMENT.md#windows-安装与升级)

## 公开发行核验

预发行版以指定版本为准，不用通用 Releases 列表的首条或 `/releases/latest` 判断是否发布。用未登录视角打开 `/releases/tag/<tag>` 和 `/releases/expanded_assets/<tag>`，确认版本说明、预发行标识和三件附件（Windows ZIP、源码 ZIP、SHA256SUMS.txt）均可访问。按标签核对提交；如为附注标签，解引用到提交。核对三件附件的 SHA-256 与验收构建一致；页面未给摘要时，下载后本地计算。不把草稿、源码推送或仅有标签计为已发布。对外交付用该版本的直接链接。

## 升级及回滚

按 [部署与升级](DEPLOYMENT.md) 停止任务并保存完整数据目录。源码应解压到新目录，保持旧程序可回滚，显式将 VELVET_DATA 指向新版本的数据副本。不要覆盖或上传运行数据。升级后检查健康版本、媒体库数量、任务、图片和偏好；数据库迁移不应假定能被旧程序反向兼容，回滚应恢复升级前的数据快照。
