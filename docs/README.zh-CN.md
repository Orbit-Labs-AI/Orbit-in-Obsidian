---
added: 2026-11-15
updated: 2026-12-23
---

# Orbit in Obsidian 文档

[English](README.md) | 简体中文

这里列出团队协作版的所有页面，按读者分组，并写明每一页回答什么问题。每一页都有英文和简体中文两份，标题下面的链接通向另一种语言。Orbit 是什么、哪个版本适合你，见仓库的 [README](../README.zh-CN.md)。个人效率版的页面在 `orbit-personal` 分支上：它的[指南](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/README.zh-CN.md)和[设计](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/docs/design.md)（英文）。

## 给成员

| 页面 | 它告诉你什么 |
| --- | --- |
| [开始使用 Orbit in Obsidian](human/zh-CN/orbit-collab/index.md) | 怎样安装 Orbit，第一天会看到什么，每个插件做什么 |
| [你的名字和你的页面](human/zh-CN/orbit-collab/pages.md) | Orbit 怎样认出你，谁写了页面，由谁负责，谁可以编辑 |
| [文件与文件夹](human/zh-CN/orbit-collab/files.md) | 怎样查找、移动、归档、删除和找回文件 |
| [同步](human/zh-CN/orbit-collab/sync.md) | 你的修改怎样传给其他人，遇到冲突或不同步的文件怎么办 |
| [新版本到来时](human/zh-CN/orbit-collab/updates.md) | Orbit 更新时你要做什么，期间会看到什么，怎样知道更新好了 |
| [任务与看板](human/zh-CN/orbit-collab/tasks.md) | 怎样新建、查找和修改任务 |
| [评论与修改记录](human/zh-CN/orbit-collab/comments.md) | 怎样在正文旁边讨论页面，谁改过页面 |
| [决策与页面审阅](human/zh-CN/orbit-collab/decisions.md) | 怎样投票，页面怎样通过审阅 |
| [通知收件箱](human/zh-CN/orbit-collab/notifications.md) | 什么事在等你，有什么新消息，什么时候弹出横幅 |
| [团队动态与统计](human/zh-CN/orbit-collab/activity.md) | 团队做了什么，数字是什么意思 |
| [项目与 GitHub](human/zh-CN/orbit-collab/projects.md) | 怎样阅读、回复和审阅 GitHub 上的内容，怎样发布页面 |
| [卡片和图表](human/zh-CN/orbit-collab/cards-and-diagrams.md) | 怎样把链接显示为卡片，怎样画图表、热力图和文件夹地图 |

## 给团队知识库的维护者

| 页面 | 它告诉你什么 |
| --- | --- |
| [维护者指南](human/zh-CN/orbit-collab/maintainers.md) | 怎样建立团队知识库、共享设置、保护文件、发布插件和签名 |
| [团队文件](agent/orbit-collab/contract/team-files.zh-CN.md) | 背后的准确规则：团队文件以谁的版本为准，其他版本怎么处理 |

## 给 Agent

| 页面 | 它告诉你什么 |
| --- | --- |
| [桥接参考](agent/orbit-collab/agent-bridge-reference.zh-CN.md) | `agent.mjs` 接受的每一个请求，以及它的参数、回答和拒绝的情形 |
| [AGENTS.zh-CN.md](../AGENTS.zh-CN.md) | 在这个仓库里工作的编程 Agent 要遵守的规则 |

## 给开发者

| 页面 | 它告诉你什么 |
| --- | --- |
| [CONTRIBUTING.zh-CN.md](../CONTRIBUTING.zh-CN.md) | 怎样报告问题和提出改动，改了什么就要更新哪一页 |
| [架构](agent/orbit-collab/architecture.zh-CN.md) | 有哪些包，插件怎样互相调用，启动、变更、打包，以及为什么这样设计 |
| [开发规范](../Obsidian/orbit-collab-core/docs/development.zh-CN.md) | 从收到报告到完成改动：兼容性、代码结构、规则和上限、构建 |
| [测试指南](../Obsidian/orbit-collab-core/docs/testing.zh-CN.md) | 怎样选择、编写测试和阅读结果，包括离线测试和隔离的 Obsidian 实例 |
| [测试包](../Obsidian/orbit-testkit/README.zh-CN.md) | Obsidian、磁盘、时钟、Git 和 GitHub 的替身，附有示例 |
| [界面组件库](agent/orbit-collab/ui-kit.zh-CN.md) | 界面有哪些组件，使用它们的代码要做什么 |
| [平台说明](agent/orbit-collab/platform-notes.zh-CN.md) | Obsidian、Electron、Git 和 GitHub 的哪些行为是代码所依赖的 |
| [发布流程](releases.zh-CN.md) | 版本号、更新日志、发布检查、发布，以及团队收到新构建版本的那一天 |
| [更新日志](../Obsidian/orbit-collab-core/CHANGELOG.zh-CN.md) | 每个版本改了什么。各个插件的更新日志只列出自己的版本号 |

### 契约

契约页写明设备之间、插件之间和版本之间必须一直成立的内容：记录、规则、错误，以及插件向其他插件提供什么。改动代码时，同时改动对应的页面。

| 页面 | 它规定什么 |
| --- | --- |
| [协作存储](agent/orbit-collab/contract/store.zh-CN.md) | Orbit 保存内容的每一个位置，由谁写入，什么时候清除 |
| [协作日志](agent/orbit-collab/contract/journal.zh-CN.md) | 共享记录的改动怎样写入，哪些改动有效，旧的改动怎样打包 |
| [成员和页面](agent/orbit-collab/contract/people-and-pages.zh-CN.md) | 成员是谁，页面有哪些属性，团队为页面记录什么 |
| [权限](agent/orbit-collab/contract/rights.zh-CN.md) | 每个插件里谁可以做什么，撤销会收回什么 |
| [文档生命周期](agent/orbit-collab/contract/lifecycle.zh-CN.md) | 改名、归档、删除和恢复对页面和它关联的内容有什么影响 |
| [任务和提及](agent/orbit-collab/contract/tasks.zh-CN.md) | 什么算任务或提及，任务页面怎样写 |
| [决策与投票](agent/orbit-collab/contract/decisions.zh-CN.md) | 哪些选票有效，投票什么时候结束，平票由谁拍板 |
| [页面审阅](agent/orbit-collab/contract/reviews.zh-CN.md) | 审阅有哪些状态和步骤，一次审阅属于哪个页面 |
| [评论](agent/orbit-collab/contract/comments.zh-CN.md) | 评论怎样跟随原文，没有发送的草稿，以及修改记录 |
| [通知收件箱](agent/orbit-collab/contract/notifications.zh-CN.md) | 什么会进入收件箱，什么会弹出横幅，以及提醒、通知和新版本 |
| [团队动态与统计](agent/orbit-collab/contract/activity.zh-CN.md) | 从 Git 历史里读取什么，怎样计数 |
| [同步](agent/orbit-collab/contract/sync.zh-CN.md) | 什么时候提交、拉取和推送，怎样合并，轮到谁写入 |
| [团队文件](agent/orbit-collab/contract/team-files.zh-CN.md) | 对维护者的信任、共享设置、受保护的文件、暂留的修改 |
| [分栏视图](agent/orbit-collab/contract/split-view.zh-CN.md) | 文件怎样归入一个分区，移动做了什么，撤销会收回什么 |
| [项目](agent/orbit-collab/contract/projects.zh-CN.md) | 绑定、账号、对 GitHub 的请求，以及发布 |
| [卡片和图表](agent/orbit-collab/contract/cards-and-diagrams.zh-CN.md) | 卡片向网络请求什么，什么留在设备上，以及热力图和文件夹地图 |

这些页面都还没有写到的内容，在[旧契约](../Obsidian/orbit-collab-core/CONTRACT.md)里（英文）。其中有些已经过时，请对照代码核实。

### 各个包

每个包的 README 写明这个包做什么、代码在哪里，以及怎样构建和测试。

- 插件：[Orbit Identity](../Obsidian/orbit-identity/README.zh-CN.md)、[Orbit Sync](../Obsidian/orbit-sync/README.zh-CN.md)、[Orbit Split View](../Obsidian/split-explorer/README.zh-CN.md)、[Orbit Board](../Obsidian/orbit-board/README.zh-CN.md)、[Orbit Comments](../Obsidian/orbit-comments/README.zh-CN.md)、[Orbit Decisions](../Obsidian/orbit-decisions/README.zh-CN.md)、[Orbit Notify](../Obsidian/orbit-notify/README.zh-CN.md)、[Orbit Projects](../Obsidian/orbit-projects/README.zh-CN.md)、[Orbit Cards](../Obsidian/tweet-card/README.zh-CN.md)、[Diagrams](../Obsidian/diagrams/README.zh-CN.md)。
- 共用的代码：两个版本共用的 [Orbit Core](../Obsidian/orbit-core/README.zh-CN.md)，团队协作版使用的 [Orbit Collab Core](../Obsidian/orbit-collab-core/README.zh-CN.md)。

## 已经不成立的页面

它们保存在 `docs/archive/` 里。那里的 README 写明每一页在什么时候之前有效，以及被什么取代。
