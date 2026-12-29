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

旧版多插件线（`orbit-collab`）的文档（含契约页、桥接参考、UI 组件库与平台笔记）已归档到 `docs/archive/legacy-dev23/`；`docs/archive/README.md` 列出了这些页面。

| 资料 | 它告诉你什么 |
| --- | --- |
| [开发规范](../Obsidian/orbit-collab-core/docs/development.zh-CN.md) | 旧版插件的兼容性规则、预算与构建流程 |
| [测试指南](../Obsidian/orbit-collab-core/docs/testing.zh-CN.md) | 旧版插件的离线与隔离 Obsidian 测试方法 |
| [测试工具包](../Obsidian/orbit-testkit/README.zh-CN.md) | Obsidian、磁盘、时钟、Git 与 GitHub 的替身实现 |
| [旧版更新日志](../Obsidian/orbit-collab-core/CHANGELOG.zh-CN.md) | 旧版多插件套件的版本历史 |

### 旧版插件包

- 旧版插件：[Orbit Identity](../Obsidian/orbit-identity/README.zh-CN.md)、[Orbit Sync](../Obsidian/orbit-sync/README.zh-CN.md)、[Orbit Split View](../Obsidian/split-explorer/README.zh-CN.md)、[Orbit Board](../Obsidian/orbit-board/README.zh-CN.md)、[Orbit Comments](../Obsidian/orbit-comments/README.zh-CN.md)、[Orbit Decisions](../Obsidian/orbit-decisions/README.zh-CN.md)、[Orbit Notify](../Obsidian/orbit-notify/README.zh-CN.md)、[Orbit Projects](../Obsidian/orbit-projects/README.zh-CN.md)、[Orbit Cards](../Obsidian/tweet-card/README.zh-CN.md)、[Diagrams](../Obsidian/diagrams/README.zh-CN.md)。
- 共享包：[Orbit Core](../Obsidian/orbit-core/README.zh-CN.md) 与 [Orbit Collab Core](../Obsidian/orbit-collab-core/README.zh-CN.md)。
