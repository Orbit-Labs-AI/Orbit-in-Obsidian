---
added: 2026-12-23
updated: 2026-12-29
---

# 归档

[English](README.md) | 简体中文

已被取代的文档，原样保留供参考。这里不再更正或翻译，其中有些内容在被取代之前就已不再成立。Orbit in Obsidian 0.1.0-dev.24 的现行文档从 [docs/README.zh-CN.md](../README.zh-CN.md) 和[文档 Wiki](../wiki/README.zh-CN.md) 开始；用户指南在 [docs/guide/](../guide/start.zh-CN.md)，自动生成的模块参考页在 [docs/reference/](../reference/README.zh-CN.md)。

## 现行替代文档

| 主题 | 现行页面 |
| --- | --- |
| 文档 Wiki 与按角色划分的阅读路径 | [docs/wiki/README.zh-CN.md](../wiki/README.zh-CN.md) |
| 命令、操作与拒绝码 | [docs/wiki/api-operations-index.zh-CN.md](../wiki/api-operations-index.zh-CN.md) 与 [docs/reference/ops.zh-CN.md](../reference/ops.zh-CN.md) |
| 按任务编写的指南 | [docs/guide/start.zh-CN.md](../guide/start.zh-CN.md) 与[指南索引](../README.zh-CN.md) |
| 模块参考 | [docs/reference/README.zh-CN.md](../reference/README.zh-CN.md) |
| 统一架构 | [docs/architecture.zh-CN.md](../architecture.zh-CN.md) |
| 安装、更新与迁移 | [docs/install.zh-CN.md](../install.zh-CN.md) 与 [docs/update.zh-CN.md](../update.zh-CN.md) |
| 发布与旧版本 | [docs/releases.zh-CN.md](../releases.zh-CN.md#旧版本) |

## 旧版 dev.23 多插件归档

dev.20 至 dev.23 多插件版本的文档于 2026-12-29 用 `git mv` 移到这里，Git 历史保持不变：

| 目录 | 内容 | 文件数 |
| --- | --- | --- |
| [agent-orbit-collab/](legacy-dev23/agent-orbit-collab/) | 十插件套件的 Agent 契约、架构、平台笔记、UI 组件库、桥接参考与 16 个契约页面 | 40 |
| [human-orbit-collab/](legacy-dev23/human-orbit-collab/) | 十插件套件的双语成员指南：`en-US/orbit-collab/` 13 页，`zh-CN/orbit-collab/` 13 页 | 26 |

这两个目录内部的链接保留归档前的相对路径，不再维护。已退役的多插件包仍与统一插件一起放在 `Obsidian/` 下（10 个团队版插件、`orbit-personal`、`orbit-core`、`orbit-collab-core` 与 `orbit-testkit`）；每个包的 README 都带有归档横幅，指向 [Obsidian/orbit/README.zh-CN.md](../../Obsidian/orbit/README.zh-CN.md) 与 `docs/wiki/`。现行插件是 [`Obsidian/orbit/`](../../Obsidian/orbit/README.zh-CN.md)。

更早预览版的截图、标志和架构图放在 [pictures/](pictures/)，现行页面不再使用；现行图片在 [docs/assets/readme/](../assets/readme/README.zh-CN.md)。

## 更早归档的页面

| 页面 | 它是什么 | 有效期到 | 现在看哪里 |
| --- | --- | --- | --- |
| [features.md](features.md)、[features.zh-CN.md](features.zh-CN.md) | 两个旧版本的功能全景手册 | 2026-12-23 | [docs/reference/README.zh-CN.md](../reference/README.zh-CN.md) 与 [docs/wiki/README.zh-CN.md](../wiki/README.zh-CN.md) |
| [contract.md](contract.md) | 旧插件共享记录的规则与协作方式 | 2026-12-23 | [docs/architecture.zh-CN.md](../architecture.zh-CN.md) 与[旧版 dev.23 契约页](legacy-dev23/agent-orbit-collab/contract/store.zh-CN.md) |
| [architecture-and-contracts.md](architecture-and-contracts.md) | 旧团队版的构建、存储与保护方式 | 2026-12-23 | [docs/architecture.zh-CN.md](../architecture.zh-CN.md) 与[旧版架构](legacy-dev23/agent-orbit-collab/architecture.zh-CN.md) |
| [architecture-guide.md](architecture-guide.md)、[architecture-guide.zh-CN.md](architecture-guide.zh-CN.md) | 面向成员的同一主题说明 | 2026-12-23 | [docs/architecture.zh-CN.md](../architecture.zh-CN.md) |
| [comments-core.md](comments-core.md) | 两个旧版本共用的评论代码 | 2026-12-23 | [旧版评论契约](legacy-dev23/agent-orbit-collab/contract/comments.zh-CN.md) |
| [diagrams-development.md](diagrams-development.md) | 旧 Diagrams 插件的内部工作原理 | 2026-12-23 | [卡片与图表契约](legacy-dev23/agent-orbit-collab/contract/cards-and-diagrams.zh-CN.md) 与[平台笔记](legacy-dev23/agent-orbit-collab/platform-notes.zh-CN.md) |
| [guide-screenshots.md](guide-screenshots.md) | 旧版成员指南图片的制作方式 | 2026-12-23 | [docs/contributing-checks.zh-CN.md](../contributing-checks.zh-CN.md) |
| [repository-history.md](repository-history.md) | 2026-12-04 从 `Orbit-Labs-AI/Orbit-Tools` 迁入本仓库的经过 | 持续有效 | [旧版本](../releases.zh-CN.md#旧版本) |

## 2026-12-23 删除的页面

Git 保留着它们。下面的命令显示其中一页，换一个路径就能看另一页：

```sh
git show b1bc87442:docs/human/en-US/orbit-collab/identity-and-sync.md
```

| 已删除的页面 | 内容现在在哪里 |
| --- | --- |
| `identity-and-sync.md`（中英文两版） | [docs/wiki/README.zh-CN.md](../wiki/README.zh-CN.md) 与 [docs/guide/devices.zh-CN.md](../guide/devices.zh-CN.md) |
| `collaboration-workflows.md`（中英文两版） | [docs/guide/start.zh-CN.md](../guide/start.zh-CN.md) 与 [docs/wiki/README.zh-CN.md](../wiki/README.zh-CN.md) |
| `navigation-and-content.md`（中英文两版） | [docs/wiki/README.zh-CN.md](../wiki/README.zh-CN.md) |
| `projects-and-github.md`（中英文两版） | [docs/guide/github.zh-CN.md](../guide/github.zh-CN.md) |
| `docs/human/en-US/README.md`、`docs/human/zh-CN/README.md`、`docs/agent/README.md`、`docs/agent/orbit-collab/README.md` | [docs/README.zh-CN.md](../README.zh-CN.md) |
| `docs/agent/orbit-collab/documentation-maintenance.md` | [CONTRIBUTING.zh-CN.md](../../CONTRIBUTING.zh-CN.md#语言与文档规则) |
