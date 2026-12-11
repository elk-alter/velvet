# Windows 候选切换检查

在 frontend 目录运行。先执行 `npm.cmd run build` 和 `npm.cmd run bundle`，记录 dist/manifest.json 的 id 和离线包 SHA-256。需要项目虚拟环境、Edge、ffmpeg 及 Playwright。保持候选和服务端源码不变，一次只跑一组性能测试。输出仅保存在本地 evidence 目录。

## 交互与录屏

先确认 11252 是 scripts/preview_frontend.py 启动的合成片库。以下四项读取当前构建号，拒绝把其他版本的画面算入本次检查。

```powershell
node acceptance/press-warmup.mjs
node acceptance/touch-gate.mjs
node acceptance/preflight.mjs
node acceptance/route-history.mjs
```

首项延迟材质预热脚本，按住详情播放按钮后放行，待玻璃出现再松手。记录按下与松开时是否为同一节点、播放器数量和播放时间是否前进。另在下文 WebKit 测试中，详情按钮一出现就轻触，不等待材质准备完成。

录像使用 Edge 模拟 390×844 和 1280×800，明暗与减少动效交叉。检查从片库进详情、返回、一级页切换、延迟响应和快速筛选。自动检测以应用就绪后的浏览器动画帧为准。另检查原始 WebM 的首帧、转场和透明层，保留失败记录。

最后一项与主套件共用 test-routes.mjs 中的 35 个入口和条件。在 320 和 1280 视口分别直接访问、刷新、用 Enter 切换一级页、后退和前进。写入 route-history.json。只允许读取与失败任务的只读计数预览。

## 正式安装与合成媒体保护

将环境变量 `VELVET_TEST_WHEELHOUSE` 指向包含 Windows 安装依赖的离线 wheel 目录。安装检查在两个随机回环端口上运行，生成临时视频和随机账户。通过原生安装器启动全部工作线程，验证 HTTPS 两种角色、权限、小窗、系统画中画和重启后的会话。检查 installed-https.json 的每个字段，尤其是 systemPip。没有暴露入口或未确认时不能算通过。清理仅限新建目录。

```powershell
../.venv/Scripts/python.exe -B -X utf8 acceptance/windows-payload.py
../.venv/Scripts/python.exe -B -X utf8 acceptance/installed-https.py
../.venv/Scripts/python.exe -B -X utf8 acceptance/journal-check.py
```

第一项从当前工作树的运行文件和指定构建的静态包创建本地 Windows 演练 ZIP，复用正式归档写入代码。使用 `windows-payload.json` 中的哈希锁定 ZIP，后续检查须使用同一份文件。第二项从 ZIP 解压安装，在只读账户播放期间破坏临时解压目录中的一个脚本再尝试升级，确认安装器在停机前拒绝，当前实例、安装槽、会话和播放仍正常。第三项实际移动临时文件，尝试安装回退并断言对账拦截，随后执行逆操作并逐字节核对。以上均不读取日用数据库。日用离线副本的升级、恢复和写入分叉是单独的演练。

另可用项目根目录的 `scripts/check_windows_install.py`，传入 `--archive` 指向同一 ZIP、`--wheelhouse` 指向离线依赖、`--baseline` 指向本地已有旧版本标签。使用合成媒体测试旧版升级、完整备份与恢复、回退和全新安装。安装、恢复后重新启动、新装三个阶段均通过 HTTP 核对静态资源。

## WebKit 模拟对照

在同一个虚拟环境安装 Playwright 的 WebKit 浏览器，自签名测试证书只放临时目录。按顺序执行，分别保存退出状态。前两项未成功播放时应返回非零，检查 evidence 下对应的 installed-webkit 报告。第三项在独立临时站点比较同一组视频的普通 HTTP、自签名 HTTPS 和内嵌地址，不调用 Velvet。

```powershell
../.venv/Scripts/python.exe -B acceptance/installed-https.py --webkit-width 390
../.venv/Scripts/python.exe -B acceptance/installed-https.py --webkit-width 820
../.venv/Scripts/python.exe -B acceptance/media-capability.py
../.venv/Scripts/python.exe -B acceptance/webkit-player.py
```

第四项在单独的回环 HTTP 合成库里只测本机播放控件，不使用共享会话。第二段的入口与票据则通过 installed-https.py 的真实安装和只读账户验证。只有视频时间前进才记录播放成功。单独的 Range 成功、DOM 出现或登录通过都不能替代该检查。Windows WebKit 结果不能写入 iPhone 或 iPad 的验收栏。

## 同机基准

Windows 的旧版对照仅从本机 active.json 定位程序文件，禁写字节码。两端各用独立 5 万条合成数据。不得把测试指向日用服务。首屏测试和连续操作分开跑。

```powershell
node acceptance/paired.mjs --first-click
node acceptance/paired.mjs
npm.cmd run benchmark
```

每个版本交替跑 3 轮，首屏从导航开始计到第一次有效翻页点击。连续搜索从输入事件开始计到真实列表只剩对应编号。搜索与翻页各 21 次，P95 取升序第 20 个值。标准基准的搜索以提交时为起点，不能直接与输入计时混用。

## 可选的 Safari 真机补验（本次免验）

只有在设备可用时才为临时合成安装开同网 HTTPS。分别记录 iPhone、iPad 的机型、系统版本、Safari 版本、构建号与服务端摘要。确认登录的是只读共享用户，能播放合成样片，记下播放秒数。进入网页小窗，返回列表，等待几秒后还原，核对视频身份和时间连续性。打开系统画中画后切到其他应用，再回 Safari 还原。分别记录成功、能力未提供或实际报错。结束时退出、关闭临时共享并清理测试副本。回环自动化和调整视口均不能代替上述结果。
