# Contributing

Velvet 是早期测试项目。欢迎小范围、可验证的修复，避免把原型入口当作已完成的产品能力。

## 本地开发

1. 使用 Python 3.10+ 克隆仓库。
2. 在仓库根目录运行 `python -m unittest discover -s tests -t .`。单项测试用 `python -m unittest tests.test_app`。
3. 用独立的 `VELVET_DATA` 和测试媒体目录运行 `python app.py`，不要对私人生产资料库做破坏性验证。
4. 涉及界面的变更请说明桌面、窄屏、键盘和浅/深色检查情况。

运行基础功能没有第三方 Python 包依赖；内置刮削和完整测试先执行 `python -m pip install -r requirements.txt`。FFmpeg 为独立可选工具，负责媒体参数和截图。

## 提交前

- 关联需求审计中的 ID，说明现有问题、修改后的行为与验证范围。
- 不提交 `data/`、媒体、截图缓存、个人偏好、数据库、`.env` 或 Token。
- 新测试使用临时数据、合成媒体或模拟服务，不依赖个人账号与私人文件。
- 不自动删除、移动或重命名源媒体。
- 不把新增关键词规则写成“AI 理解”，不在没有实机证据时声称跨平台全面支持。
- AI 辅助贡献应经过贡献者审查，并说明关键验证；AI 不替代维护者决策。

项目采用 GPL-3.0，见 LICENSE。第三方移植须记录上游版本、许可证、来源与修改，保留相应声明。

发布前按 [发布流程](docs/RELEASING.md) 运行 `python scripts/release.py --check`；新增功能同时更新功能清单及需求验收，不将部分实现标成全面完成。

## 流程控制入口

请从 [开发文档](docs/development/README.md) 开始，遵循 [仓库约束](AGENTS.md)。变更按需求定义、实现、验证、自审、交付推进；发布和运行部署分别记录。PR可使用仓库模板，当前没有强制CI或自动合并门禁。
