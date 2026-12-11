# 规划与接力入口

独立前端重构采用 [M0–M4 实施计划](frontend/README.md)，页面级验收见 [85 项迁移表](frontend/PAGE-MAP.md)。

## 唯一来源与冲突处理

|问题|权威文档|
|---|---|
|当前已发布能力|[功能](FEATURES.md)及对应版本说明，仍须核对代码|
|Beta.10.1 整理与全站体验修复|[B10F-01–04、VL-04 液态玻璃及发布门槛](BETA10-AUTO-ARCHIVE.md#beta101-体验修复)|
|Beta.10 自动归档空间、命名与迁移|[B10-01–05 设计与验收](BETA10-AUTO-ARCHIVE.md)|
|Beta.8 自动归档、Beta.9 存量硬盘、Beta.10 电影与写真归档、Beta.11 NAS|[需求与验收](POST-ALPHA-PLAN.md)|
|迭代顺序|[路线图](ROADMAP.md)|
|Alpha 收口、Beta 到稳定版验收|[后续迭代计划](POST-ALPHA-PLAN.md)|
|Windows 局域网访问|[B1-06 与 LAN-01–06](LAN-ACCESS-REQUIREMENTS.md)|
|实体 NAS 与可移动介质复测|[Alpha 设备验收](ALPHA-DEVICE-VALIDATION.md)|
|端到端差距及现状|[Alpha 之后的产品审查](POST-ALPHA-AUDIT.md)|
|alpha.14 NAS 与跨端|[A14-01–06](ALPHA14-REQUIREMENTS.md)|
|alpha.15 硬盘整理|[A15-01–05](ALPHA15-REQUIREMENTS.md)|
|alpha.13 返回、目录选择、筛选、播放与恢复|[A13-01–06](ALPHA13-REQUIREMENTS.md)|
|alpha.12 常用操作与索引性能|[A12-01–06](ALPHA12-REQUIREMENTS.md)|
|alpha.11 界面统一与体验回归|[A11-01–06](ALPHA11-REQUIREMENTS.md)|
|alpha.10 标签、演员、浏览及 P0 门槛|[A10-01–05](ALPHA10-REQUIREMENTS.md)|
|alpha.9 硬盘统一管理及 P0 门槛|[A9-01–05](ALPHA9-REQUIREMENTS.md)|
|alpha.8 日常使用稳定版及 P0 门槛|[A8-01–06](ALPHA8-REQUIREMENTS.md)、[验收](ALPHA8-VALIDATION.md)|
|alpha.7 三个 Epic、性能预算及逐项验收|[A7-01–16](ALPHA7-REQUIREMENTS.md)|
|alpha.6总览、必达场景及逐项验收|[8个Feature / A6-01–30](ALPHA6-REQUIREMENTS.md)|
|alpha.5需求及验收|[A5-01–32](ALPHA5-REQUIREMENTS.md)|
|原文件整理Epic/Feature/Story|[E-ORG、ORG-01–35](EPIC-RAW-MEDIA-ORGANIZATION.md)|
|体验问题与后续改进|[U01–40](UX-AUDIT.md)|
|实施状态和证据|[交付台账](DELIVERY-STATUS.md)|
|开发控制|[开发入口](development/README.md)、[仓库约束](../AGENTS.md)|
|当前交接|[交接记录](HANDOFF.md)|
|AI执行指引|[Velvet开发Skill](../skills/velvet-development/SKILL.md)|

需求细节不复制到Skill或台账。冲突时先核对当前用户要求及明确的范围变更，更新权威文档并注明差异；历史发布说明只反映当时交付，不作为当前排期。全部规划仅是设计，不代表完成或授权执行原文件写入。

## 需求变更与追溯

用户目标进入版本需求并分配稳定 ID。每条需求写明使用场景、优先级和可验证结果。依赖、实施状态和测试证据进入交付台账。实现和审查引用同一 ID。修改优先级、验收阈值或发布范围时，记录原目标、新目标和理由，并同步路线图与台账。历史发行说明保留发行时的结论。

## 范围

Beta.10 是当前公开预发布版本。后续 NAS 与 RC 验收按[后续计划](POST-ALPHA-PLAN.md)推进。既有交付范围和证据保留在各自的版本文档。A14-06、A7-10 和 A15-05 随实际设备继续验收。

## 使用Skill

仓库保留可版本化副本skills/velvet-development。安装到Codex skills目录后调用 `$velvet-development`；也可在会话直接要求阅读该SKILL.md并按其接力。仅复制Skill不会自动提供仓库，需要可访问的Velvet checkout。安装副本更新时从仓库同步，不能反向成为需求的另一份权威来源。

开发候选证据：[alpha.5进度](ALPHA5-PROGRESS.md) · [验收](ALPHA5-VALIDATION.md) · [运行指南](ALPHA5-OPERATIONS.md) · [性能](ALPHA5-PERFORMANCE.md)。

alpha.6基础发行入口：[操作流程](ALPHA6-OPERATIONS.md) · [整理接口](development/ORGANIZATION-API.md) · [实现与验收缺口](ALPHA6-PROGRESS.md)。

alpha.6升级与受控回滚的可复现证据：[A6-29验收](ALPHA6-UPGRADE-VALIDATION.md)。首发与后续范围分别按需求首发栏及台账跟踪。
