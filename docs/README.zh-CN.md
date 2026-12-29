---
added: 2026-11-15
updated: 2026-12-30
---

# Orbit in Obsidian 使用指南

<!-- markdownlint-disable MD033 -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/orbit-o-gold-dark.svg">
    <img src="assets/readme/orbit-o-gold.svg" alt="Orbit 的金色 O 标志" width="96">
  </picture>
</p>
<!-- markdownlint-enable MD033 -->

[English](README.md) | 简体中文

Orbit in Obsidian 把笔记、任务与看板、原文评论、仅限人做的审阅与决策、同步与笔记历史、富内容以及 PDF、Word、Markdown 导出，还有内置的 AlphainO Agent，放进同一个 Obsidian 插件（`orbit`）。本页是个人使用 Orbit 时的文档总览。仓库项目介绍见 [README.md](../README.zh-CN.md)。

这些页面在 Agent 的协助下写成，并对照当前代码核对过。如果哪里与实际不符，请[告诉我们](../SUPPORT.zh-CN.md)。

## 安装、隐私与求助

| 页面 | 回答的问题 |
| --- | --- |
| [安装 Orbit](install.zh-CN.md) | 运行要求、最低 Obsidian `1.15.0` 版本、安装器校验、目录结构和卸载方法 |
| [更新与迁移](update.zh-CN.md) | 预览包之间的升级，以及从早期多插件套件迁移 |
| [隐私与数据](privacy.zh-CN.md) | 记录、私密文件、IndexedDB 状态与密钥存放位置；模型同意机制；使用数据字段结构 |
| [故障排查](troubleshooting.zh-CN.md) | 按具体现象组织的排查步骤与安全恢复办法 |
| [常见问题](faq.zh-CN.md) | 关于打包、Markdown 文件、同步选择、订阅与离线使用的简明回答 |
| [支持与平台状态](../SUPPORT.zh-CN.md) | 求助渠道、缺陷与安全报告入口、平台矩阵与诊断报告导出 |
| [发布说明](release-notes/0.1.0-dev.24.zh-CN.md) 与 [发布指南](releases.zh-CN.md) | 当前构建包含的内容、已验证的已知问题、版本号规则与发布检查 |

<!-- guide:start -->
## 从这里开始

| 页面 | 回答的问题 |
| --- | --- |
| [管理任务](guide/tasks.zh-CN.md) | 怎样记下要做的事，看清接下来做什么？ |
| [在笔记里叫 Agent](guide/ask-agent.zh-CN.md) | 怎样在写作的地方让 Agent 做事？ |
| [让几台设备保持同步](guide/devices.zh-CN.md) | 笔记和任务怎样到另一台电脑或手机上？ |

## 开始和设置

| 页面 | 回答的问题 |
| --- | --- |
| [开始使用 Orbit](guide/start.zh-CN.md) | 怎么安装，先试什么？ |
| [按你的习惯设置 Orbit](guide/settings.zh-CN.md) | 怎么改变它的行为，停用不需要的功能？ |
| [从旧版本换过来](guide/earlier.zh-CN.md) | 原来的任务、评论和设置会怎样？ |
| [出了问题](guide/trouble.zh-CN.md) | 不对劲的时候怎么办？ |

## 写笔记

| 页面 | 回答的问题 |
| --- | --- |
| [写作和调整内容](guide/write.zh-CN.md) | 写作时怎样插入、粘贴、移动和复用内容？ |
| [给笔记写评论](guide/comment.zh-CN.md) | 怎样在文字旁边写下想法，而不修改正文？ |
| [在笔记里放交互块](guide/live-parts.zh-CN.md) | 怎样用笔记里的表单给表格加一行？ |
| [把链接显示成卡片](guide/cards.zh-CN.md) | 怎样把链接显示成卡片，Orbit 会为它读取什么？ |
| [绘制示意图、热力图和文件夹图](guide/diagrams.zh-CN.md) | 怎样画示意图、热力图或文件夹图？ |
| [引用文献](guide/cite.zh-CN.md) | 怎样正确引用一篇文献，并确认它确实存在？ |
| [从模板开始写笔记](guide/templates.zh-CN.md) | 怎样不用每次都从头写同一类笔记？ |
| [检查笔记](guide/check-note.zh-CN.md) | 这篇笔记有没有问题，怎样修好？ |
| [整理笔记属性](guide/properties.zh-CN.md) | Orbit 会在笔记顶部写什么，旧属性怎样整理？ |
| [导出 PDF、Word 或 Markdown](guide/export.zh-CN.md) | 怎样把一篇笔记变成好看的文件？ |

## 任务和决策

| 页面 | 回答的问题 |
| --- | --- |
| [管理任务](guide/tasks.zh-CN.md) | 怎样记下要做的事，看清接下来做什么？ |
| [安排看板的显示方式](guide/board.zh-CN.md) | 怎样得到需要的视图，并把它保存下来？ |
| [看清任务之间的先后](guide/plan.zh-CN.md) | 先要做什么，全部什么时候能完成？ |
| [按日期安排](guide/calendar.zh-CN.md) | 哪一天有什么事，怎样改到另一天？ |
| [笔记里的任务](guide/note-tasks.zh-CN.md) | 怎样把笔记里的一行变成任务，并让两边保持一致？ |
| [把一个项目放在一起](guide/projects.zh-CN.md) | 怎样把同一个目标的笔记、文件夹和任务归到一起？ |
| [做决定](guide/decide.zh-CN.md) | 怎样比较几个办法，以后还知道当初为什么这样选？ |
| [让事情自动进行](guide/automate.zh-CN.md) | 怎样设置自动进行的步骤或规则，怎样停下来？ |

## Agent

| 页面 | 回答的问题 |
| --- | --- |
| [在笔记里叫 Agent](guide/ask-agent.zh-CN.md) | 怎样在写作的地方让 Agent 做事？ |
| [和 AlphainO 对话](guide/chat.zh-CN.md) | 怎样带着自己的笔记，和 Agent 把一件事谈清楚？ |
| [审阅 Agent 写的笔记](guide/agent-notes.zh-CN.md) | Agent 写完了一篇笔记，怎样通过或退回？ |
| [和你的 Agent 互通消息](guide/messages.zh-CN.md) | 怎样给 Agent 留消息，在哪里看它们的报告？ |
| [选择模型，控制费用](guide/models.zh-CN.md) | 用哪个模型，要花多少钱，会把什么发给它？ |
| [决定 Agent 能做什么](guide/agents.zh-CN.md) | 这里有哪些 Agent，能用什么工具，哪些事不用问我就能做？ |
| [查看 Agent 记住了什么](guide/memory.zh-CN.md) | 关于我和我的项目，Orbit 记住了什么，怎样更正？ |

## 查找和回顾

| 页面 | 回答的问题 |
| --- | --- |
| [找回以前写的内容](guide/find.zh-CN.md) | 我把它写在哪里了？ |
| [查看等你处理的事](guide/waiting.zh-CN.md) | 有哪些事等我处理？ |
| [收到通知，又不被打扰](guide/notices.zh-CN.md) | Orbit 什么时候弹出横幅，怎样关掉？ |
| [回看做过的事](guide/done.zh-CN.md) | 上周我和我的 Agent 做了什么？ |
| [看懂统计数字](guide/numbers.zh-CN.md) | 我写了多少、完成了多少，每个数字是怎么算的？ |

## 文件和设备

| 页面 | 回答的问题 |
| --- | --- |
| [整理文件](guide/files.zh-CN.md) | 怎样归档、删除或恢复一篇笔记和它的任务？ |
| [整理文件列表](guide/panes.zh-CN.md) | 怎样把自己的文件和 Agent 的文件分开，并按习惯排列？ |
| [找回以前的版本](guide/versions.zh-CN.md) | 这篇笔记以前怎么写的，怎样找回来？ |
| [让几台设备保持同步](guide/devices.zh-CN.md) | 笔记和任务怎样到另一台电脑或手机上？ |
| [两台设备改了同一处时](guide/two-versions.zh-CN.md) | 两台设备都改过，会不会丢内容，以哪个为准？ |

## GitHub

| 页面 | 回答的问题 |
| --- | --- |
| [使用 GitHub](guide/github.zh-CN.md) | 怎样在笔记旁边查看和回复议题、拉取请求？ |
| [把笔记发布到 GitHub](guide/publish.zh-CN.md) | 怎样发布一篇笔记，哪些内容不会一起发出去？ |
<!-- guide:end -->

## Wiki、参考文档与架构

想看全部模块的整体面貌从 Wiki 开始；按步骤完成具体任务查使用指南；查操作与设置的确切声明看参考页。

| 板块 | 阅读入口 | 包含内容 |
| --- | --- | --- |
| 文档 Wiki | [Wiki 主页](wiki/README.zh-CN.md)、[实战教程](wiki/tutorials.zh-CN.md) 与 [架构与内核](wiki/01-architecture-kernel-store.zh-CN.md) | 功能目录全景图、按角色规划的阅读路径、端到端教程和分层设计 |
| 分步使用指南 | [开始使用 Orbit](guide/start.zh-CN.md) 以及上方的指南分组表 | 对照当前界面标签编写的实操指南，覆盖个人空间日常使用功能 |
| 生成的模块参考 | [参考文档索引](reference/README.zh-CN.md) | 各模块已声明的操作、输入结构、Agent 权限、设置项与默认值、记录集合、命令与拒绝码 |
| 平台矩阵与错误码 | [各平台可用性](reference/platforms.zh-CN.md)、[错误码](reference/errors.zh-CN.md) 与 [术语表](reference/words.zh-CN.md) | 按功能逐项生成的平台支持说明、拒绝码和统一界面词汇 |
| 源码架构 | [架构说明](architecture.zh-CN.md) 与 [内核编写指南](../Obsidian/orbit/src/kernel/README.md) | 源码分层、允许的导入方向、模块隔离、存储结构和如何声明记录与操作 |
| 契约与接口细节 | [接口与操作索引](wiki/api-operations-index.zh-CN.md) | 操作 ID、事件与信号名、权限级别（`may`、`asks`、`never`）、版本检查、幂等键与调用入口 |
| 更名记录 | [更名对照](reference/renamed.zh-CN.md) | 旧命令、旧设置、旧操作、旧记录、旧视图和旧功能名称及替代它们的新名称 |

## 参与贡献

| 页面 | 内容 |
| --- | --- |
| [CONTRIBUTING.md](../CONTRIBUTING.zh-CN.md) | 从克隆仓库到运行构建、拉取请求规则、Agent 署名与审阅流程 |
| [检查与持续集成](contributing-checks.zh-CN.md) | 本地钩子、校验命令、托管检查与标签含义 |
| [路线图](../ROADMAP.zh-CN.md) | 从统一集成到公开测试版和更成熟阶段的顺序与验收条件 |
| [治理规则](../GOVERNANCE.zh-CN.md) | 决策权限、受保护修改、设计提案流程和公开发布前要求 |
| [更新日志](../CHANGELOG.zh-CN.md) 与 [日志规范](releases.zh-CN.md#更新日志) | 面向使用者的修改记录与版本小节格式 |
| [行为准则](../.github/CODE_OF_CONDUCT.md) 与 [安全策略](../.github/SECURITY.md) | 社区行为准则与私密漏洞报告方式 |
| [MIT 许可证](../LICENSE) | MIT 许可证原文 |

## 面向编码 Agent 的文档

| 页面 | 内容 |
| --- | --- |
| [AGENTS.md](../AGENTS.zh-CN.md) | 编码 Agent 在本仓库工作时的规则、边界、检查与双语写作要求 |
| [内置技能说明](../Obsidian/orbit/skills/orbit.zh-CN.md) | 通过 Orbit 操作安全读写仓库内容的技能指引（目录 `Obsidian/orbit/skills/`） |
| [接口与操作索引](wiki/api-operations-index.zh-CN.md) 与 [参考文档索引](reference/README.zh-CN.md) | 精确的操作 ID、权限级别、输入契约与拒绝码 |
| [MCP 与工具说明](wiki/api-operations-index.zh-CN.md) | `help`、`read` 和 `change` 如何映射到操作，以及审批和版本检查如何执行 |

## 已归档与被取代的页面

统一插件之前的旧页面（包括旧多插件使用指南和历史设计契约）保存在 `docs/archive/README.md` 下，归档 README 标明各自的适用截止日期和现行替代页面。当前产品行为一律以上方列出的现行页面和 `Obsidian/orbit/src/contracts/` 中的声明为准，不要以归档文档为准。

<!-- markdownlint-disable MD033 -->

<a id="the-contract"></a>
<a id="checking-diagrams"></a>
<a id="development-and-tests"></a>

<!-- markdownlint-enable MD033 -->

指向旧契约、示意图检查与开发测试小节的历史链接会落到本页：现行契约见[架构说明](architecture.zh-CN.md)与[参考文档索引](reference/README.zh-CN.md)；示意图行为见[示意图指南](guide/diagrams.zh-CN.md)；本地检查见[检查与持续集成](contributing-checks.zh-CN.md)。
