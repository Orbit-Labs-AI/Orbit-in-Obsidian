# 给 Orbit in Obsidian 维护者

[English](maintainers.md) | 简体中文

给搭建、保护和维护共享仓库的维护者的指南，同时汇总治理与开发文档入口。Orbit 是什么以及其他入口页面，见仓库的 [README](../README.zh-CN.md)。

<!-- guide:start -->
## 从这里开始

| 页面 | 回答的问题 |
| --- | --- |
| [建立团队空间](guide/lead-start.zh-CN.md) | 怎样为团队建立仓库，并让大家加入？ |
| [规定谁可以修改什么](guide/lead-rules.zh-CN.md) | 怎样保护文件夹和文件，哪些事防不住？ |
| [维护团队空间](guide/lead-care.zh-CN.md) | 怎样让所有人更新，怎样修好出问题的地方？ |

## 维护者

| 页面 | 回答的问题 |
| --- | --- |
| [建立团队空间](guide/lead-start.zh-CN.md) | 怎样为团队建立仓库，并让大家加入？ |
| [规定谁可以修改什么](guide/lead-rules.zh-CN.md) | 怎样保护文件夹和文件，哪些事防不住？ |
| [为所有人统一设置](guide/lead-settings.zh-CN.md) | 怎样把设置、外观和插件分享给团队，或者锁定？ |
| [维护团队空间](guide/lead-care.zh-CN.md) | 怎样让所有人更新，怎样修好出问题的地方？ |

## 团队指南页面

### 在团队空间里

| 页面 | 回答的问题 |
| --- | --- |
| [和别人分担任务](guide/share-tasks.zh-CN.md) | 怎样把任务交给别人，由谁说它做完了？ |
| [和其他人讨论](guide/talk.zh-CN.md) | 怎样找到某个人，在哪里看到回答？ |
| [加入团队](guide/join.zh-CN.md) | 怎样加入，别人会看到我的什么？ |
| [在同一个仓库里写作](guide/together.zh-CN.md) | 两个人改了同一篇笔记会怎样，为什么这一篇我不能改？ |
| [共同决定](guide/vote.zh-CN.md) | 团队怎样投票，什么时候算数？ |
| [请人审阅笔记](guide/review.zh-CN.md) | 一篇笔记怎样获得通过，什么会让它失效？ |
| [请别人的 Agent 做事](guide/others-agents.zh-CN.md) | 怎样请另一个人电脑上的 Agent 做事？ |
| [查看团队做了什么](guide/team-done.zh-CN.md) | 我不在的时候发生了什么？ |
<!-- guide:end -->

## 治理与项目规范

| 页面 | 它告诉你什么 |
| --- | --- |
| [CONTRIBUTING.zh-CN.md](../CONTRIBUTING.zh-CN.md) | 十分钟上手、改动标准、Agent 署名与审阅流程 |
| [代码架构](architecture.zh-CN.md) | 代码分层、模块隔离图示与构建 |
| [检查、钩子与持续集成](contributing-checks.zh-CN.md) | 验证命令、本地钩子、CI 任务、标签与文档规范 |
| [GOVERNANCE.zh-CN.md](../GOVERNANCE.zh-CN.md) | 角色、决策机制、受保护范围、成为维护者与公开前门槛 |
| [MAINTAINERS.zh-CN.md](../MAINTAINERS.zh-CN.md) | 现任维护者、仓库区域与联系渠道 |
| [SUPPORT.zh-CN.md](../SUPPORT.zh-CN.md) | 求助渠道、问题报告与平台支持状态 |
| [发布说明](releases.zh-CN.md) | 版本号规则、更新日志、发布检查与发布流程 |
| [AGENTS.zh-CN.md](../AGENTS.zh-CN.md) | 在本仓库工作的编程 Agent 须遵守的规则 |
| [模块编写指南](../Obsidian/orbit/src/kernel/README.zh-CN.md) | 如何在内核上声明记录、操作、守卫与后续执行器 |

## 旧版多插件参考

以下文档对应旧版多插件线（`orbit-collab`），在相关目录移出仓库前继续保留。

| 页面 | 它告诉你什么 |
| --- | --- |
| [维护者指南](human/zh-CN/orbit-collab/maintainers.md) | 搭建旧版共享仓库、共享设置、保护文件、发布与签名 |
| [团队文件](agent/orbit-collab/contract/team-files.zh-CN.md) | 团队文件以谁的版本为准，以及冲突版本如何处理 |
| [桥接参考](agent/orbit-collab/agent-bridge-reference.zh-CN.md) | `agent.mjs` 接受的请求及其参数、回答与拒绝情形 |
| [旧版架构](agent/orbit-collab/architecture.zh-CN.md) | 多插件包布局、启动与打包方式 |
| [开发规范](../Obsidian/orbit-collab-core/docs/development.zh-CN.md) | 旧版插件的兼容性规则、预算与构建流程 |
| [测试指南](../Obsidian/orbit-collab-core/docs/testing.zh-CN.md) | 旧版插件的离线与隔离 Obsidian 测试方法 |
| [测试工具包](../Obsidian/orbit-testkit/README.zh-CN.md) | Obsidian、磁盘、时钟、Git 与 GitHub 的替身实现 |
| [UI 组件库](agent/orbit-collab/ui-kit.zh-CN.md) | 旧版界面组件与使用要求 |
| [平台笔记](agent/orbit-collab/platform-notes.zh-CN.md) | 已验证的 Obsidian、Electron、Git 与 GitHub 行为 |
| [旧版更新日志](../Obsidian/orbit-collab-core/CHANGELOG.zh-CN.md) | 旧版多插件套件的版本历史 |

### 旧版契约页面

以下页面记录旧版多插件线的记录格式与规则。

| 页面 | 它规定什么 |
| --- | --- |
| [存储](agent/orbit-collab/contract/store.zh-CN.md) | 各存储位置、写入方与保留规则 |
| [记录日志](agent/orbit-collab/contract/journal.zh-CN.md) | 记录格式、冲突优先级与压缩规则 |
| [人员与笔记](agent/orbit-collab/contract/people-and-pages.zh-CN.md) | 成员身份、笔记属性与记录元数据 |
| [权限](agent/orbit-collab/contract/rights.zh-CN.md) | 权限与撤销边界 |
| [文档生命周期](agent/orbit-collab/contract/lifecycle.zh-CN.md) | 重命名、归档、删除与恢复语义 |
| [任务与提及](agent/orbit-collab/contract/tasks.zh-CN.md) | 任务与提及的格式与解析 |
| [决策与投票](agent/orbit-collab/contract/decisions.zh-CN.md) | 计票规则、结束条件与平票拍板 |
| [笔记审阅](agent/orbit-collab/contract/reviews.zh-CN.md) | 审阅状态、步骤与笔记绑定 |
| [评论](agent/orbit-collab/contract/comments.zh-CN.md) | 锚点定位、未发草稿与编辑历史 |
| [通知](agent/orbit-collab/contract/notifications.zh-CN.md) | 收件箱条目、提示条、提醒、通知与版本发布 |
| [团队动态与统计](agent/orbit-collab/contract/activity.zh-CN.md) | Git 历史读取与动态计数 |
| [同步](agent/orbit-collab/contract/sync.zh-CN.md) | 提交、拉取、推送、合并与轮次规则 |
| [团队文件](agent/orbit-collab/contract/team-files.zh-CN.md) | 维护者信任、共享设置、受保护文件与暂存改动 |
| [分栏视图](agent/orbit-collab/contract/split-view.zh-CN.md) | 文件分区、移动与撤销 |
| [项目](agent/orbit-collab/contract/projects.zh-CN.md) | 绑定、账号、GitHub 请求与发布 |
| [卡片与示意图](agent/orbit-collab/contract/cards-and-diagrams.zh-CN.md) | 网络请求、本地存储、热力图与目录图 |

### 旧版插件包

- 旧版插件：[Orbit Identity](../Obsidian/orbit-identity/README.zh-CN.md)、[Orbit Sync](../Obsidian/orbit-sync/README.zh-CN.md)、[Orbit Split View](../Obsidian/split-explorer/README.zh-CN.md)、[Orbit Board](../Obsidian/orbit-board/README.zh-CN.md)、[Orbit Comments](../Obsidian/orbit-comments/README.zh-CN.md)、[Orbit Decisions](../Obsidian/orbit-decisions/README.zh-CN.md)、[Orbit Notify](../Obsidian/orbit-notify/README.zh-CN.md)、[Orbit Projects](../Obsidian/orbit-projects/README.zh-CN.md)、[Orbit Cards](../Obsidian/tweet-card/README.zh-CN.md)、[Diagrams](../Obsidian/diagrams/README.zh-CN.md)。
- 共享包：[Orbit Core](../Obsidian/orbit-core/README.zh-CN.md) 与 [Orbit Collab Core](../Obsidian/orbit-collab-core/README.zh-CN.md)。
