# Orbit in Obsidian Wiki

[English](README.md) | 简体中文

Orbit 让你在 Obsidian 仓库里管理任务、评论和审阅，也可以请内置的 AlphainO 协助。笔记仍是 Markdown 文件。个人空间和团队空间使用同一个插件。

- 第一次使用 Orbit？先[安装插件](../install.zh-CN.md)，再跟着[实用教程](tutorials.zh-CN.md)演练，或在[分步指南](../guide/start.zh-CN.md)里查找具体做法。个人空间可以用 Obsidian Sync 同步，同时用 Git 单向备份。
- 要建立团队空间？请在电脑上准备好 Git。先读[团队指南](../team.zh-CN.md)，了解[维护者的职责](../maintainers.zh-CN.md)，再[试着审阅笔记并投票](tutorials.zh-CN.md#5-在小型团队空间里完成审阅与决策)。
- 要接入 Agent 或编写脚本？可以在电脑上[通过 MCP 或命令行调用 Orbit](api-operations-index.zh-CN.md)。模块和内核如何分工，见[代码架构](../architecture.zh-CN.md)。

<!-- markdownlint-disable MD033 -->
<!-- picture: overview -->
<p align="center">
  <img src="../assets/readme/plate-overview-zh.png" alt="秋季调查报告旁是 AlphainO 的回答，附有两篇现场记录的链接。看板列出了后续任务，评论中有人追问哪些样方出现了空斑。" width="100%"><br>
  <em>评论针对的是标记出的原文。读者可以对照现场记录核实推测，再到看板上跟进复测进度。</em>
</p>
<!-- markdownlint-enable MD033 -->

## 查找模块

点击模块名称，了解它怎样工作。点击标识，打开由源码生成的[参考手册](../reference/README.zh-CN.md)。标有“索引”的模块没有单独的参考页。

[内核与存储](#第-1-章orbit-的内部结构) · [同步与权限](#第-2-章同步修改记录与权限) · [任务与决策](#第-3-章任务决策与审阅) · [写作与导出](#第-4-章写作富内容与导出) · [评论与消息](#第-5-章评论与消息) · [AlphainO](#第-6-章alphaino搜索与记忆) · [界面与设置](#第-7-章界面设置与上手引导)

### [第 1 章：Orbit 的内部结构](01-architecture-kernel-store.zh-CN.md)

| 模块 | 作用 | 参考 |
| --- | --- | --- |
| [运行时](01-architecture-kernel-store.zh-CN.md#运行时runtime) | 根据工作空间、平台和设置，按依赖顺序启停模块。 | [`runtime`](../reference/runtime.zh-CN.md) |
| [操作](01-architecture-kernel-store.zh-CN.md#操作ops) | 每个操作只声明一次；人和 Agent 的每次调用都要经过检查、执行并留下记录。 | [`ops`](../reference/ops.zh-CN.md) |
| [事件流](01-architecture-kernel-store.zh-CN.md#事件流events) | 按发生的顺序把已保存的修改告诉各模块，中断后可以从上次的位置继续。 | [`events`](../reference/README.zh-CN.md)（索引） |
| [调度](01-architecture-kernel-store.zh-CN.md#调度jobs) | 根据事件、期限或请求安排后台工作，限制同时运行的工作量。 | [`jobs`](../reference/README.zh-CN.md)（索引） |
| [宿主适配](01-architecture-kernel-store.zh-CN.md#宿主适配host) | 连接 Orbit 与 Obsidian、文件、其他程序、网络和设备。 | [`host`](../reference/README.zh-CN.md)（索引） |
| [存储与记录](01-architecture-kernel-store.zh-CN.md#存储与记录store) | 规定记录的存放位置、归属、合并方式和保留期限。 | [`store`](../reference/store.zh-CN.md) |
| [归档与删除](01-architecture-kernel-store.zh-CN.md#归档与删除lifecycle) | 归档、移入回收站或恢复文件时，一并处理相关记录。 | [`lifecycle`](../reference/lifecycle.zh-CN.md) |
| [迁移](01-architecture-kernel-store.zh-CN.md#迁移transfer) | 从旧版 Orbit 插件一次性导入设置、草稿和记录，不修改原文件。请勿继续用旧插件编辑。 | [`transfer`](../reference/transfer.zh-CN.md) |
| [使用数据](01-architecture-kernel-store.zh-CN.md#使用数据telemetry) | 如果你的版本包含这项功能，并且你已开启，会发送使用和错误的汇总以及基本环境信息，从不发送笔记正文、标题、路径或姓名。 | [`telemetry`](../reference/telemetry.zh-CN.md) |

### [第 2 章：同步、修改记录与权限](02-sync-history-security.zh-CN.md)

| 模块 | 作用 | 参考 |
| --- | --- | --- |
| [同步与备份](02-sync-history-security.zh-CN.md#同步与备份sync) | 让各台设备保持同步，显示修改到达了哪里，以及哪些冲突需要处理。 | [`sync`](../reference/sync.zh-CN.md) |
| [Obsidian Sync](02-sync-history-security.zh-CN.md#obsidian-syncobsidian-sync) | 检查 Obsidian Sync 是否同步 Orbit 记录，以及冲突时是否另存副本。 | [`obsidian-sync`](../reference/obsidian-sync.zh-CN.md) |
| [Git](02-sync-history-security.zh-CN.md#gitgit) | 在电脑上双向同步，或只做备份、不拉取远端修改。也能列出 Git 工作树。 | [`git`](../reference/git.zh-CN.md) |
| [修改记录](02-sync-history-security.zh-CN.md#修改记录history) | 对比、恢复可用的历史版本。Git 还可以查到已提交的每行文字由谁修改。 | [`history`](../reference/history.zh-CN.md) |
| [账号](02-sync-history-security.zh-CN.md#账号auth) | 连接模型账号，将 API 密钥保存在 Obsidian 的密钥存储中。GitHub 和其他程序另行连接。 | [`auth`](../reference/auth.zh-CN.md) |
| [身份](02-sync-history-security.zh-CN.md#身份identity) | 记录你本人、你的设备和 Agent，并在团队空间中管理成员、小组和设备确认。 | [`identity`](../reference/identity.zh-CN.md) |
| [权限](02-sync-history-security.zh-CN.md#权限access) | 检查谁有权修改文件夹、笔记和记录，包括 Agent 的修改；开启后强制执行文件夹编辑规则。 | [`access`](../reference/access.zh-CN.md) |
| [保护](02-sync-history-security.zh-CN.md#保护guard) | 在 Git 同步和备份时检查私密文件和异常删除。使用 Obsidian Sync 时，需在其设置中单独排除文件夹。 | [`guard`](../reference/guard.zh-CN.md) |

### [第 3 章：任务、决策与审阅](03-tasks-board-workflow.zh-CN.md)

| 模块 | 作用 | 参考 |
| --- | --- | --- |
| [任务](03-tasks-board-workflow.zh-CN.md#任务task) | 记录任务状态、日期、优先级、负责人、子任务、依赖关系和关联的原文片段。 | [`task`](../reference/task.zh-CN.md) |
| [条目详情](03-tasks-board-workflow.zh-CN.md#条目详情页detail) | 从不同入口打开任务、决策或审阅时，都使用同一种详情弹窗。 | [`detail`](../reference/detail.zh-CN.md) |
| [看板](03-tasks-board-workflow.zh-CN.md#看板board) | 任务、决策和审阅可用列表、表格或分列查看，还可保存视图。任务还有“今天”和依赖图视图。消息请到消息板查看。 | [`board`](../reference/board.zh-CN.md) |
| [关联](03-tasks-board-workflow.zh-CN.md#关联graph) | 记录条目之间的归属与前置关系，并画出依赖图。 | [`graph`](../reference/graph.zh-CN.md) |
| [决策](03-tasks-board-workflow.zh-CN.md#决策decision) | 记录待决问题、选项、投票、结果、理由以及回顾日期。 | [`decision`](../reference/decision.zh-CN.md) |
| [审阅](03-tasks-board-workflow.zh-CN.md#审阅review) | 跟踪修改要求，记录审阅人对指定版本的意见。对比时需要两个版本的原文。 | [`review`](../reference/review.zh-CN.md) |
| [日历与提醒](03-tasks-board-workflow.zh-CN.md#日历calendar) | 按月或按周查看任务和决策，到时提醒你。导出的 `.ics` 文件不含私密条目，也不会随之后的修改更新。 | [`calendar`](../reference/calendar.zh-CN.md) |
| [项目](03-tasks-board-workflow.zh-CN.md#项目project) | 将同一目标下的文件夹、笔记、任务、Git 仓库和成员归在一起。 | [`project`](../reference/project.zh-CN.md) |
| [GitHub](03-tasks-board-workflow.zh-CN.md#githubforge) | 将项目的 GitHub 议题和拉取请求关联到任务，也可将笔记发布到 GitHub。 | [`forge`](../reference/forge.zh-CN.md) |
| [流程与自动化](03-tasks-board-workflow.zh-CN.md#自动化flow) | 按项目流程逐步批准，或在这台设备上发生指定事件时请 Agent 处理。 | [`flow`](../reference/flow.zh-CN.md) |
| [项目关口守卫](03-tasks-board-workflow.zh-CN.md#项目关口守卫flow-gate) | 在完成任务、结束项目或发布笔记前检查模板规则，即使停用流程模块也会检查。 | [`flow-gate`](../reference/flow-gate.zh-CN.md) |
| [统计](03-tasks-board-workflow.zh-CN.md#统计metrics) | 汇总写作、任务、评论、决策、审阅和 Agent 工作，并说明统计口径。 | [`metrics`](../reference/metrics.zh-CN.md) |

### [第 4 章：写作、富内容与导出](04-writing-rich-content-export.zh-CN.md)

| 模块 | 作用 | 参考 |
| --- | --- | --- |
| [文档模型](04-writing-rich-content-export.zh-CN.md#文档模型docmodel) | 按块读取 Markdown，修改前先核对原文。 | [`docmodel`](../reference/docmodel.zh-CN.md) |
| [笔记与文件](04-writing-rich-content-export.zh-CN.md#笔记与文件document) | 笔记移动或改名后，让评论、任务和审阅仍跟着它；检查文件名，并划定 Orbit 扫描哪些文件夹。 | [`document`](../reference/document.zh-CN.md) |
| [编辑器](04-writing-rich-content-export.zh-CN.md#编辑器editor) | 在笔记、弹窗、评论、任务和对话中提供同一种富文本编辑器，并支持本地草稿、斜杠菜单和 `@` 提及。 | [`editor`](../reference/editor.zh-CN.md) |
| [块复用](04-writing-rich-content-export.zh-CN.md#块复用compose) | 移动、拆分、合并或复用内容块时，一并处理脚注、链接、评论和任务。 | [`compose`](../reference/compose.zh-CN.md) |
| [组件框架](04-writing-rich-content-export.zh-CN.md#组件框架component) | 为笔记里的组件规定同一套规则，覆盖实时编辑、阅读、导出和给 Agent 的纯 Markdown。 | [`component`](../reference/component.zh-CN.md) |
| [交互块](04-writing-rich-content-export.zh-CN.md#交互块genui) | 在 Markdown 中添加按钮、表单、统计图、数值和目录。 | [`genui`](../reference/genui.zh-CN.md) |
| [嵌入条目](04-writing-rich-content-export.zh-CN.md#嵌入条目embed) | 在笔记中以链接、卡片或实时块显示任务、决策、讨论和其他条目。 | [`embed`](../reference/embed.zh-CN.md) |
| [示意图](04-writing-rich-content-export.zh-CN.md#示意图diagram) | 检查并绘制 Mermaid 示意图、热力图和文件夹地图。 | [`diagram`](../reference/diagram.zh-CN.md) |
| [链接卡片](04-writing-rich-content-export.zh-CN.md#链接卡片card) | 将单独成行的链接转为卡片，也可还原。获取预览时，网站可能看到你的 IP 地址。 | [`card`](../reference/card.zh-CN.md) |
| [文献引用](04-writing-rich-content-export.zh-CN.md#文献引用cite) | 保存并核对文献记录，支持 Zotero 与 BibTeX，自动排好脚注和文献列表。 | [`cite`](../reference/cite.zh-CN.md) |
| [模板](04-writing-rich-content-export.zh-CN.md#模板template) | 填表后生成笔记或其中一节，并创建相关任务。 | [`template`](../reference/template.zh-CN.md) |
| [属性](04-writing-rich-content-export.zh-CN.md#属性property) | 按工作空间的规则读写、整理笔记属性，并记录修改者。 | [`property`](../reference/property.zh-CN.md) |
| [笔记检查](04-writing-rich-content-export.zh-CN.md#笔记检查lint) | 找出失效链接、未闭合的块和引用错误，提供可用的修复方法。 | [`lint`](../reference/lint.zh-CN.md) |
| [导出](04-writing-rich-content-export.zh-CN.md#导出export) | 生成 PDF、Word 文档和 Markdown 文件，保留导出时的动态内容。分享前请核对链接和私密内容。 | [`export`](../reference/export.zh-CN.md) |

### [第 5 章：评论与消息](05-collaboration-comments-messages.zh-CN.md)

| 模块 | 作用 | 参考 |
| --- | --- | --- |
| [评论](05-collaboration-comments-messages.zh-CN.md#评论comment) | 在整篇笔记、某个内容块或同一篇笔记的几处原文旁展开讨论，不修改正文。 | [`comment`](../reference/comment.zh-CN.md) |
| [锚点](05-collaboration-comments-messages.zh-CN.md#锚点anchor) | 笔记修改后重新找到评论所指的原文，有多处匹配时请你确认。 | [`anchor`](../reference/anchor.zh-CN.md) |
| [提及](05-collaboration-comments-messages.zh-CN.md#提及mention) | 用 `@` 选择人、Agent、笔记、块、条目或工具。发出请求还需另行操作。 | [`mention`](../reference/mention.zh-CN.md) |
| [消息板](05-collaboration-comments-messages.zh-CN.md#消息板message) | 保存人与 Agent 之间的共享话题和消息，每人看到与自己相关的部分。 | [`message`](../reference/message.zh-CN.md) |
| [收件箱](05-collaboration-comments-messages.zh-CN.md#收件箱inbox) | 汇集待处理的请求、确认、提及和近期动态。可以收起条目或稍后提醒。 | [`inbox`](../reference/inbox.zh-CN.md) |
| [通知](05-collaboration-comments-messages.zh-CN.md#通知notify) | 决定这台设备何时提醒你，在 Obsidian 里提示或显示系统横幅。是否发声取决于系统设置。 | [`notify`](../reference/notify.zh-CN.md) |
| [动态](05-collaboration-comments-messages.zh-CN.md#动态activity) | 按时间列出人和 Agent 在仓库里做的修改。 | [`activity`](../reference/activity.zh-CN.md) |

### [第 6 章：AlphainO、搜索与记忆](06-alphaino-agent-search-memory.zh-CN.md)

| 模块 | 作用 | 参考 |
| --- | --- | --- |
| [AlphainO](06-alphaino-agent-search-memory.zh-CN.md#alphainoalphaino) | 回答关于笔记的问题，提供可供核对的来源。 | [`alphaino`](../reference/alphaino.zh-CN.md) |
| [Agent](06-alphaino-agent-search-memory.zh-CN.md#agentagent) | 将已确认的请求交给 Agent，跟踪进度和答复。 | [`agent`](../reference/agent.zh-CN.md) |
| [模型](06-alphaino-agent-search-memory.zh-CN.md#模型model) | 选择模型和账号，核对数据发给谁，并为这台设备设置每月估算费用的限额。 | [`model`](../reference/model.zh-CN.md) |
| [搜索](06-alphaino-agent-search-memory.zh-CN.md#搜索search) | 按字词、链接、日期或语义查找笔记、附件、任务和评论。 | [`search`](../reference/search.zh-CN.md) |
| [记忆](06-alphaino-agent-search-memory.zh-CN.md#记忆memory) | 保存关于人、项目、日期和主题的事实。你可以自己写下记忆。Agent 写入时必须注明出处并引用原文。 | [`memory`](../reference/memory.zh-CN.md) |
| [上下文](06-alphaino-agent-search-memory.zh-CN.md#上下文context) | 针对一个问题，从笔记、原文、评论或任务中整理 Agent 有权阅读的内容，并核对它们有没有变化。 | [`context`](../reference/context.zh-CN.md) |
| [日志与状态](06-alphaino-agent-search-memory.zh-CN.md#日志与状态logs) | 显示 Agent 和模块的运行进度、费用及失败原因。 | [`logs`](../reference/logs.zh-CN.md) |
| [工具](06-alphaino-agent-search-memory.zh-CN.md#工具tool) | 让 Agent 查询操作、修改内容或提出方案、请求确认，并在可以时撤销修改。 | [`tool`](../reference/tool.zh-CN.md) |
| [异地请求](06-alphaino-agent-search-memory.zh-CN.md#异地请求delivery) | 将共享评论或消息中带签名的请求送到另一台设备，并跟踪回执。 | [`delivery`](../reference/delivery.zh-CN.md) |

### [第 7 章：界面、设置与上手引导](07-ui-design-layout-onboarding.zh-CN.md)

| 模块 | 作用 | 参考 |
| --- | --- | --- |
| [界面基础](07-ui-design-layout-onboarding.zh-CN.md#界面基础ui) | 提供通用控件、弹窗、图标以及统一的语言和外观设置。 | [`ui`](../reference/ui.zh-CN.md) |
| [窗口布局](07-ui-design-layout-onboarding.zh-CN.md#窗口布局layout) | 设置正文宽度、启动标签页、功能区、状态栏和团队窗口布局。 | [`layout`](../reference/layout.zh-CN.md) |
| [分栏视图](07-ui-design-layout-onboarding.zh-CN.md#分栏视图split) | 将人和 Agent 使用的文件分栏显示，各栏可以折叠，不移动文件。 | [`split`](../reference/split.zh-CN.md) |
| [设置](07-ui-design-layout-onboarding.zh-CN.md#设置config) | 搜索设置，查看默认值和每个值的适用范围。 | [`config`](../reference/config.zh-CN.md) |
| [诊断与维护](07-ui-design-layout-onboarding.zh-CN.md#诊断与维护system) | 提供界面引导、诊断、清理和恢复工具。 | [`system`](../reference/system.zh-CN.md) |

## 帮助与参考

- [更新与迁移](../update.zh-CN.md) · [隐私与数据](../privacy.zh-CN.md) · [故障排查](../troubleshooting.zh-CN.md) · [常见问题](../faq.zh-CN.md)
- [平台差异](../reference/platforms.zh-CN.md) · [错误码](../reference/errors.zh-CN.md) · [旧名称对照](../reference/renamed.zh-CN.md) · [词汇表](../reference/words.zh-CN.md)
