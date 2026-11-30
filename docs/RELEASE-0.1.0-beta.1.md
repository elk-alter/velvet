# Velvet 0.1.0-beta.1

Beta.1 优先改善 Windows 的安装、升级、日常维护和局域网访问。

- Windows ZIP 提供交互式安装工具。升级时使用独立的数据副本，确认健康后切换，保留旧版作为回滚入口。
- 在 Windows 主机的「设置 → 局域网访问」开启共享后，其他设备通过浏览器访问。管理员可使用完整片库管理，观看账号仅能浏览和播放分配的库。
- 手机可选择在浏览器播放，或调用 nPlayer、Infuse 和 VLC，经 HTTPS 串流当前版本或分段。管理员页面单独标明在 Windows 主机打开播放器和目录的操作。
- 管理页显示备份、最近校验和容量。可以先预览，再清理旧自动备份或可再生成的截图。Windows 维护工具可以创建、校验及恢复完整离线备份。

## 获取和使用

Windows 用户先准备 Python 3.10 或更新版本。解压 `velvet-0.1.0-beta.1-windows.zip` 后运行 `Install-Velvet.cmd`，已有用户选择原资料目录升级。FFmpeg 和 ffprobe 用于截图及媒体探测。源码 ZIP 保留原启动方式。

Windows 局域网入口使用主机选择的专用网络。连接及访问范围的实测记录见 [交付台账](DELIVERY-STATUS.md)。 [安装、升级与回滚](DEPLOYMENT.md) · [局域网操作](LAN-ACCESS-REQUIREMENTS.md)
