# Velvet 的液态玻璃控件

上游为 [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass/tree/54339a38f2c8df4fd52243ece1e813cc4eeeaa86)，遵循其 [Skill](https://liquidglass.onemorethink.dev/docs/ai)。`components/liquid-glass` 保存原版组件及许可证。升级时从同一上游提交同步组件与依赖文件，逐个核对 Git blob。Velvet 的事件适配在 `controls.jsx`，视觉调整使用组件属性与作用域样式。

在本目录运行 `npm ci` 和 `npm run build`，将生成的 JS、CSS 和许可证一起交付到 `web/`。服务运行时从本地加载。播放、筛选和版本选择调用已有按钮，经典布局、减少动效和减少透明时使用原生控件。隐私模式遮住媒体，并重新创建玻璃控件，清除上一个画面的采样。


首页和详情的导航、搜索、筛选和外观浮层位于 `cinema.jsx`。片名搜索使用当前片库的查询条件，演员建议使用现有演员索引，打开条目时沿用片库路由。GlassDialog 复用原有外观表单，GlassButtonGroup 委托给当前用户可见的操作。

### 控件与现有页面的连接

| 页面元素 | 组件 | 行为来源 |
| --- | --- | --- |
| 片库、收藏和管理侧栏，分类、图库与版本切换 | GlassTabs | 当前路由和可见选项决定选中态。纵向导航支持上下方向键、Home 和 End |
| 片库和共享片库的作品卡片 | GlassCard | 指针停留或键盘进入卡片后创建单个材质；离开、滚动、切换视图时释放 |
| 主播放、搜索、筛选与外观浮层 | GlassButton、GlassSearch、GlassPopover、GlassDialog | 使用原业务回调，搜索输入只显示一份占位提示 |
| 面包屑、管理入口、分区和表单 | 原生控件 | 保留可见的输入框和文字标签，浏览器处理焦点、校验、禁用和自动填充 |
| 画质和类别徽标、「更多」菜单、通知 | 文本及普通面板 | 徽标保持横排，菜单使用实底并按视口留出滚动空间 |

增加玻璃组件应明确它承担的交互。避免全页查找按钮或输入框并统一附加材质。仅在可见入口装载，分别验证管理、键盘和隐私状态。局域网登录页的静态文件白名单位于 `app.py`，共享页的 CSP 仅接受固定的上游内联样式哈希。更新上游后同时复查登录与只读播放。

运行 `scripts/check_glass_browser.cjs` 所用的合成片库测试、`scripts/check_glass_surface.py --output <目录>` 和 `scripts/check_lan_browser.py`。浏览器通道可设为 `VELVET_BROWSER_CHANNEL=msedge`。
