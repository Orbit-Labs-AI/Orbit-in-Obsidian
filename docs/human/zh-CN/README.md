---
added: 2026-11-15
updated: 2026-12-04
origin: agent
status: review
---

# Orbit in Obsidian 产品文档

[English](../en-US/README.md) | 简体中文

> [!CAUTION]
> 本文由 Agent 根据已核实的 Orbit in Obsidian 0.1.0-dev.20 源码整理更新，待人工审阅确认。

欢迎阅读 **Orbit in Obsidian** 简体中文产品文档。本套指南面向团队成员、知识库维护者与个人用户，按日常使用场景说明各项功能的设计定位、界面入口与操作流程。

如需阅读英文版本，请前往 [English Product Documentation](../en-US/README.md)。如需查阅底层契约与命令行桥接规范，请参阅 [Agent 与工程规范目录](../../agent/README.md)。

## Orbit in Obsidian 团队协作版（`0.1.0-dev.20`）

**Orbit in Obsidian 团队协作版** 将基于 Git 的 Obsidian 知识库升级为本地优先的团队协作空间，让成员与 AI Agent 在保留纯文本文件所有权的前提下协同写作、审阅文稿、推进任务并完成投票决策。

| 指南名称 | 核心内容 |
| --- | --- |
| [功能全景手册（团队协作版与个人版）](orbit-collab/features.md) | 按十二大功能领域完整梳理团队协作版与个人效率版的全部功能、入口、关键设置与数据归属。 |
| [套件总览与快速上手](orbit-collab/index.md) | 套件整体定位、首次启用流程、十大插件能力矩阵及按角色划分的阅读路线。 |
| [分层架构与安全信任模型](orbit-collab/architecture.md) | 三层模块架构、单插件独立降级机制、本地优先的 Git 事件日志与无冲突状态合并，以及默认拒绝的权限防线。 |
| [身份归属与自动同步指南](orbit-collab/identity-and-sync.md) | GitHub 身份自动识别、目录归属与写入拦截、三路词级与结构化合并、编辑器无损热更新、改动多快到达队友，以及私有笔记自动隔离。 |
| [三栏导航、图表与智能卡片](orbit-collab/navigation-and-content.md) | 人工区与 Agent 区三栏文件导航、待审阅与日志开关、Mermaid 与 Pele 主题图表、知识库热力图，以及外部链接智能卡片。 |
| [任务看板、页边批注、决策与通知](orbit-collab/collaboration-workflows.md) | 多视图任务看板、页边锚定批注与变更轨道、去中心化投票决策、统一待办收件箱，以及经校准的团队活跃度面板。 |
| [项目工作区与 GitHub 协作指南](orbit-collab/projects-and-github.md) | 知识库目录与 GitHub 仓库绑定、零配置多成员身份自动匹配、议题与拉取请求审阅及一步操作，以及笔记脱敏发布流程。 |

## 相关入口

- [文档库总目录](../../README.md)
- [仓库中文首页](../../../README.zh-CN.md)
- [发布规范与流程](../../releases.zh-CN.md)
