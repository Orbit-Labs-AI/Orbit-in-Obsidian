# Orbit in Obsidian Wiki

[English](README.md) | 简体中文

这份 Wiki 说明 Orbit 每个模块的作用、模块之间怎样配合、隐私与编辑权限的边界在哪里，以及 Agent 怎样调用 Orbit。Orbit in Obsidian 把所有功能作为模块放在同一个内核上：笔记仍是普通的 Markdown 文件，在此基础上提供任务、评论、审阅、决策、同步、对外导出和 Agent 支持，个人空间与团队空间共用这一个插件。

<!-- markdownlint-disable MD033 -->
<!-- picture: overview -->
<p align="center">
  <img src="../assets/readme/plate-overview-zh.png" alt="Orbit 的三个窗口。左侧是 Obsidian 里的笔记“秋季报告 2026”，其中一句带标记；侧边栏里 AlphainO 回答说，贻贝减少最可能是十月 26–27 日的大风造成的，并链接所依据的两篇现场记录，写明哪些还不能下结论。右侧上方是报告的任务和日期，下方是这句话的评论，一问一答。" width="100%"><br>
  <em>笔记、任务、评论和 AlphainO 都在同一个 Obsidian 仓库里，围绕同一段文字工作。</em>
</p>
<!-- markdownlint-enable MD033 -->

## 三条入口

### 我使用 Orbit

先按[安装说明](../install.zh-CN.md)装好插件，再按[实用教程](tutorials.zh-CN.md)完成第一篇笔记、任务、看板、AlphainO 对话、多设备同步与安全导出。想快速找到设置或重看上手引导，可以看[第 7 章：界面、设置与上手引导](07-ui-design-layout-onboarding.zh-CN.md)；需要某个页面的具体按键步骤时，直接打开[逐步指南](../guide/start.zh-CN.md)。

### 我维护团队空间

先读[第 2 章：同步、修改记录与权限](02-sync-history-security.zh-CN.md)，了解 Git 团队同步、私密文件夹保护、设备确认与文件夹编辑规则。接着照[实用教程](tutorials.zh-CN.md)里的团队空间演练走一遍，平时常备[第 3 章：任务、决策与审阅](03-tasks-board-workflow.zh-CN.md)、[第 5 章：评论与消息](05-collaboration-comments-messages.zh-CN.md)、[团队指南](../team.zh-CN.md)与[维护者指南](../maintainers.zh-CN.md)。

### 我写代码或接入 Agent

先读[第 1 章：Orbit 的内部结构](01-architecture-kernel-store.zh-CN.md)与[代码架构](../architecture.zh-CN.md)，理清内核、记录存储与模块边界。接入外部程序时看[从 Agent 和脚本调用 Orbit](api-operations-index.zh-CN.md)，了解 MCP、命令行、技能、权限规则、试运行、版本核对与拒绝处理；精确的参数结构和拒绝码查[参考手册](../reference/README.zh-CN.md)。

## 章节与配套页面

| 页面 | 内容说明 |
| --- | --- |
| [第 1 章：Orbit 的内部结构](01-architecture-kernel-store.zh-CN.md) | 模块是什么、内核怎样运转、记录在磁盘上的位置、归档删除、旧插件迁移与可选使用数据。 |
| [第 2 章：同步、修改记录与权限](02-sync-history-security.zh-CN.md) | Obsidian Sync、Git 同步与实时备份、修改记录、钥匙串账号、成员与设备身份、权限与隐私保护。 |
| [第 3 章：任务、决策与审阅](03-tasks-board-workflow.zh-CN.md) | 任务、条目弹窗、看板布局、依赖图、决策与投票、笔记审阅、日历提醒、项目、GitHub 关联、流程与统计。 |
| [第 4 章：写作、富内容与导出](04-writing-rich-content-export.zh-CN.md) | 无损笔记编辑、文件身份、块复用、交互块、示意图、链接卡片、文献引用、模板、属性、笔记检查与对外导出。 |
| [第 5 章：评论与消息](05-collaboration-comments-messages.zh-CN.md) | 页边评论、改稿后仍能找回原文的锚点、提及、消息板、收件箱、通知与动态历史。 |
| [第 6 章：AlphainO、搜索与记忆](06-alphaino-agent-search-memory.zh-CN.md) | 内置 AlphainO 对话、Agent 委派、模型账号与费用上限、字面与语义搜索、带出处的记忆、上下文组装、日志、外部工具与跨设备投递。 |
| [第 7 章：界面、设置与上手引导](07-ui-design-layout-onboarding.zh-CN.md) | 统一界面控件、窗口布局、分栏文件列表、可搜索的设置页、诊断工具与初次进入引导。 |
| [实用教程](tutorials.zh-CN.md) | 从刚装好 Orbit 开始的完整演练：笔记与任务、AlphainO、双设备同步、对外导出、团队空间与外部 Agent。 |
| [从 Agent 和脚本调用 Orbit](api-operations-index.zh-CN.md) | 外部程序怎样通过操作、MCP、命令行与技能调用 Orbit，以及确认规则、试运行、版本核对、防重复键、拒绝响应与事件流。 |
| [逐步指南](../guide/start.zh-CN.md) | 针对单个页面和操作的简短说明，在 Orbit 应用内也会直接打开。 |
| [参考手册](../reference/README.zh-CN.md) | 从源码生成的模块契约、平台差异、错误码、旧名称对照与统一词汇表。 |
| [代码架构](../architecture.zh-CN.md) | 源码分层、自动导入边界检查、带隐私校验的仓库读取器与桌面端隔离规则。 |

## 按章节列出的全部模块

### 第 1 章：Orbit 的内部结构

| 模块 | 作用 | Wiki 章节 | 参考 |
| --- | --- | --- | --- |
| 运行时（`runtime`） | 读取各模块声明，按依赖顺序、工作空间类型、平台与设置启停模块。 | [运行时](01-architecture-kernel-store.zh-CN.md#运行时runtime) | [参考](../reference/runtime.zh-CN.md) |
| 操作（`ops`） | 每个操作只声明一次，不论谁调用都经过相同的检查、执行与记录。 | [操作](01-architecture-kernel-store.zh-CN.md#操作ops) | [参考](../reference/ops.zh-CN.md) |
| 事件流（`events`） | 按每台设备的顺序推送已提交的变化，读者可以从上次读到的位置继续。 | [事件流](01-architecture-kernel-store.zh-CN.md#事件流events) | [参考索引](../reference/README.zh-CN.md) |
| 调度（`jobs`） | 按事件、期限或请求运行后台工作，并限制 Git、网络、磁盘与模型占用。 | [调度](01-architecture-kernel-store.zh-CN.md#调度jobs) | [参考索引](../reference/README.zh-CN.md) |
| 宿主适配（`host`） | 作为通向 Obsidian、文件、进程、网络、钥匙串与平台服务的唯一入口。 | [宿主适配](01-architecture-kernel-store.zh-CN.md#宿主适配host) | [参考索引](../reference/README.zh-CN.md) |
| 存储与记录（`store`） | 用同一套接口保存所有记录，明确归属、存放位置、合并规则与保留期。 | [存储与记录](01-architecture-kernel-store.zh-CN.md#存储与记录store) | [参考](../reference/store.zh-CN.md) |
| 归档与删除（`lifecycle`） | 归档、移入回收站或恢复笔记，同时处理附属于它的各类记录。 | [归档与删除](01-architecture-kernel-store.zh-CN.md#归档与删除lifecycle) | [参考](../reference/lifecycle.zh-CN.md) |
| 迁移（`transfer`） | 从旧 Orbit 插件一次性接管设置、设备密钥与可识别记录，不修改原文件。 | [迁移](01-architecture-kernel-store.zh-CN.md#迁移transfer) | [参考](../reference/transfer.zh-CN.md) |
| 使用数据（`telemetry`） | 在本机汇总错误和使用次数，启用后只在后台发送不含任何内容的计数汇总。 | [使用数据](01-architecture-kernel-store.zh-CN.md#使用数据telemetry) | [参考](../reference/telemetry.zh-CN.md) |

### 第 2 章：同步、修改记录与权限

| 模块 | 作用 | Wiki 章节 | 参考 |
| --- | --- | --- | --- |
| 同步与备份（`sync`） | 展示并控制各类同步通道的当前状态，并协助解决冲突。 | [同步与备份](02-sync-history-security.zh-CN.md#同步与备份sync) | [参考](../reference/sync.zh-CN.md) |
| Obsidian Sync（`obsidian-sync`） | 读取 Obsidian Sync 状态，在 Orbit 记录未被同步时发出提醒，并接管冲突副本。 | [Obsidian Sync](02-sync-history-security.zh-CN.md#obsidian-syncobsidian-sync) | [参考](../reference/obsidian-sync.zh-CN.md) |
| Git（`git`） | 执行提交、拉取、合并与推送，在电脑上支持团队同步、实时备份与工作树。 | [Git](02-sync-history-security.zh-CN.md#gitgit) | [参考](../reference/git.zh-CN.md) |
| 修改记录（`history`） | 汇总各类可用来源，展示笔记的历史版本、差异、移动路径与作者。 | [修改记录](02-sync-history-security.zh-CN.md#修改记录history) | [参考](../reference/history.zh-CN.md) |
| 账号（`auth`） | 连接 GitHub、模型服务商与外部工具，将密钥严格保存在本机钥匙串中。 | [账号](02-sync-history-security.zh-CN.md#账号auth) | [参考](../reference/auth.zh-CN.md) |
| 身份（`identity`） | 记录仓库里的操作者：你本人、你的 Agent，以及团队空间里的成员、小组和已确认设备。 | [身份](02-sync-history-security.zh-CN.md#身份identity) | [参考](../reference/identity.zh-CN.md) |
| 权限（`access`） | 执行文件夹、笔记与项目的编辑规则，并限定 Agent 能替你执行哪些操作。 | [权限](02-sync-history-security.zh-CN.md#权限access) | [参考](../reference/access.zh-CN.md) |
| 保护（`guard`） | 阻止私密文件夹、密钥、大量删除和受保护文件离开本机或悄悄丢失。 | [保护](02-sync-history-security.zh-CN.md#保护guard) | [参考](../reference/guard.zh-CN.md) |

### 第 3 章：任务、决策与审阅

| 模块 | 作用 | Wiki 章节 | 参考 |
| --- | --- | --- | --- |
| 任务（`task`） | 保存任务的状态、日期、优先级、负责人、子任务以及指向笔记原文的关联。 | [任务](03-tasks-board-workflow.zh-CN.md#任务task) | [参考](../reference/task.zh-CN.md) |
| 条目详情页（`detail`） | 无论从何处点开，都在同一个弹窗里展示任务、决策或审阅的完整信息。 | [条目详情页](03-tasks-board-workflow.zh-CN.md#条目详情页detail) | [参考](../reference/detail.zh-CN.md) |
| 看板（`board`） | 以今天、列表、表格、分列或依赖图呈现任务、决策、审阅和消息，并支持保存视图。 | [看板](03-tasks-board-workflow.zh-CN.md#看板board) | [参考](../reference/board.zh-CN.md) |
| 关联（`graph`） | 维护条目间的归属与前置关系，并画出完整的依赖图。 | [关联](03-tasks-board-workflow.zh-CN.md#关联graph) | [参考](../reference/graph.zh-CN.md) |
| 决策（`decision`） | 记录待决问题、选项、优缺点、投票、选择理由、最终结果与复盘日期。 | [决策](03-tasks-board-workflow.zh-CN.md#决策decision) | [参考](../reference/decision.zh-CN.md) |
| 审阅（`review`） | 推动笔记特定版本经过人工通过或要求修改的流程，并留存已通过的正文。 | [审阅](03-tasks-board-workflow.zh-CN.md#审阅review) | [参考](../reference/review.zh-CN.md) |
| 日历（`calendar`） | 在月、周和日视图里排列带日期的任务和决策，按天提醒并支持导出 `.ics` 日程。 | [日历](03-tasks-board-workflow.zh-CN.md#日历calendar) | [参考](../reference/calendar.zh-CN.md) |
| 项目（`project`） | 将同一目标下的文件夹、笔记、任务、Git 仓库和成员归拢在一起。 | [项目](03-tasks-board-workflow.zh-CN.md#项目project) | [参考](../reference/project.zh-CN.md) |
| GitHub（`forge`） | 在相关笔记旁显示 GitHub 议题与拉取请求，并将整理后的笔记发回仓库。 | [GitHub](03-tasks-board-workflow.zh-CN.md#githubforge) | [参考](../reference/forge.zh-CN.md) |
| 自动化（`flow`） | 由这台设备上的事件触发规则，启用后请你的 Agent 处理一次。 | [自动化](03-tasks-board-workflow.zh-CN.md#自动化flow) | [参考](../reference/flow.zh-CN.md) |
| 统计（`metrics`） | 汇总写作、任务、审阅和 Agent 工作情况，并在每个数字旁写明计算口径。 | [统计](03-tasks-board-workflow.zh-CN.md#统计metrics) | [参考](../reference/metrics.zh-CN.md) |

### 第 4 章：写作、富内容与导出

| 模块 | 作用 | Wiki 章节 | 参考 |
| --- | --- | --- | --- |
| 文档模型（`docmodel`） | 把笔记解析为不丢信息、逐块可寻址的树，写回补丁前先核对原文。 | [文档模型](04-writing-rich-content-export.zh-CN.md#文档模型docmodel) | [参考](../reference/docmodel.zh-CN.md) |
| 笔记与文件（`document`） | 为仓库里的每个文件分配持久编号，改名、移动或复制后仍能认出。 | [笔记与文件](04-writing-rich-content-export.zh-CN.md#笔记与文件document) | [参考](../reference/document.zh-CN.md) |
| 编辑器（`editor`） | 笔记、弹窗、评论、任务和对话共用的富文本编辑器，带有斜杠菜单、`@` 与块手柄。 | [编辑器](04-writing-rich-content-export.zh-CN.md#编辑器editor) | [参考](../reference/editor.zh-CN.md) |
| 块复用（`compose`） | 在笔记之间移动、拆分、合并和复用内容块，连同脚注、链接和评论一起处理。 | [块复用](04-writing-rich-content-export.zh-CN.md#块复用compose) | [参考](../reference/compose.zh-CN.md) |
| 组件框架（`component`） | 为笔记里的块定义同一套规则，覆盖实时编辑、阅读、导出和给 Agent 的纯文本。 | [组件框架](04-writing-rich-content-export.zh-CN.md#组件框架component) | [参考](../reference/component.zh-CN.md) |
| 交互块（`genui`） | 让人和 Agent 用同一套声明好的写法，在 Markdown 里放入按钮、表单、统计图和面板。 | [交互块](04-writing-rich-content-export.zh-CN.md#交互块genui) | [参考](../reference/genui.zh-CN.md) |
| 示意图（`diagram`） | 按工作空间配色绘制 Mermaid 示意图与热力图，并在显示前检查语法。 | [示意图](04-writing-rich-content-export.zh-CN.md#示意图diagram) | [参考](../reference/diagram.zh-CN.md) |
| 链接卡片（`card`） | 将独占一行的网址转为带标题、预览图和要点的可逆卡片。 | [链接卡片](04-writing-rich-content-export.zh-CN.md#链接卡片card) | [参考](../reference/card.zh-CN.md) |
| 文献引用（`cite`） | 保存并核对文献记录，支持 Zotero 与 BibTeX，自动排好脚注和文献列表。 | [文献引用](04-writing-rich-content-export.zh-CN.md#文献引用cite) | [参考](../reference/cite.zh-CN.md) |
| 嵌入条目（`embed`） | 在笔记正文里以链接、卡片或实时块展示任务、决策、消息或评论。 | [嵌入条目](04-writing-rich-content-export.zh-CN.md#嵌入条目embed) | [参考](../reference/embed.zh-CN.md) |
| 模板（`template`） | 提供笔记模板与填表入口，一次生成结构化正文和关联任务。 | [模板](04-writing-rich-content-export.zh-CN.md#模板template) | [参考](../reference/template.zh-CN.md) |
| 属性（`property`） | 按工作空间方案读写和整理笔记属性，并记录修改作者。 | [属性](04-writing-rich-content-export.zh-CN.md#属性property) | [参考](../reference/property.zh-CN.md) |
| 笔记检查（`lint`） | 找出笔记里的失效链接、未闭合代码块、引用问题与冲突，按你的要求修复。 | [笔记检查](04-writing-rich-content-export.zh-CN.md#笔记检查lint) | [参考](../reference/lint.zh-CN.md) |
| 导出（`export`） | 生成版式整洁的 PDF、Word 和 Markdown 文件，固定动态块并在保存前筛除私密内容。 | [导出](04-writing-rich-content-export.zh-CN.md#导出export) | [参考](../reference/export.zh-CN.md) |

### 第 5 章：评论与消息

| 模块 | 作用 | Wiki 章节 | 参考 |
| --- | --- | --- | --- |
| 评论（`comment`） | 把页边与侧边栏讨论挂到原文片段、内容块或整篇笔记上，不修改正文。 | [评论](05-collaboration-comments-messages.zh-CN.md#评论comment) | [参考](../reference/comment.zh-CN.md) |
| 锚点（`anchor`） | 跟踪笔记修改后被评论原文的位置，遇到多处相似文字时请人确认。 | [锚点](05-collaboration-comments-messages.zh-CN.md#锚点anchor) | [参考](../reference/anchor.zh-CN.md) |
| 提及（`mention`） | 将 `@` 解析为人、Agent、笔记、块、条目或工具，并把请求送到对应位置。 | [提及](05-collaboration-comments-messages.zh-CN.md#提及mention) | [参考](../reference/mention.zh-CN.md) |
| 消息板（`message`） | 保存人与 Agent 之间的共享话题和消息，每人看到与自己相关的部分。 | [消息板](05-collaboration-comments-messages.zh-CN.md#消息板message) | [参考](../reference/message.zh-CN.md) |
| 收件箱（`inbox`） | 把待处理的请求、确认、提及与近期动态汇成一份按需展开的清单。 | [收件箱](05-collaboration-comments-messages.zh-CN.md#收件箱inbox) | [参考](../reference/inbox.zh-CN.md) |
| 通知（`notify`） | 决定某件事是否、何时以及为何弹出系统提醒或提示音。 | [通知](05-collaboration-comments-messages.zh-CN.md#通知notify) | [参考](../reference/notify.zh-CN.md) |
| 动态（`activity`） | 按时间顺序列出人和 Agent 在仓库里改过什么以及何时修改。 | [动态](05-collaboration-comments-messages.zh-CN.md#动态activity) | [参考](../reference/activity.zh-CN.md) |

### 第 6 章：AlphainO、搜索与记忆

| 模块 | 作用 | Wiki 章节 | 参考 |
| --- | --- | --- | --- |
| AlphainO（`alphaino`） | 在 Orbit 内置运行对话、笔记提问、经操作调用工具与带出处的回答。 | [第 6 章](06-alphaino-agent-search-memory.zh-CN.md) | [参考](../reference/alphaino.zh-CN.md) |
| Agent（`agent`） | 把工作交给自己的、其他成员的或外部的 Agent，并跟踪每一次运行直到完成。 | [第 6 章](06-alphaino-agent-search-memory.zh-CN.md) | [参考](../reference/agent.zh-CN.md) |
| 模型（`model`） | 决定每项工作用哪个模型和付费账号，控制费用上限，并在发送前展示发往外部的内容。 | [第 6 章](06-alphaino-agent-search-memory.zh-CN.md) | [参考](../reference/model.zh-CN.md) |
| 搜索（`search`） | 用同一个搜索页和同一个 Agent 操作，按字面、语义、链接和日期查找笔记、块与条目。 | [第 6 章](06-alphaino-agent-search-memory.zh-CN.md) | [参考](../reference/search.zh-CN.md) |
| 记忆（`memory`） | 保存关于人、项目、时间与主题的长期事实，每条都附带可核对的原始出处。 | [第 6 章](06-alphaino-agent-search-memory.zh-CN.md) | [参考](../reference/memory.zh-CN.md) |
| 上下文（`context`） | 为提问汇集相关的笔记、片段、任务与讨论，并在需要时自动剔除私密内容。 | [第 6 章](06-alphaino-agent-search-memory.zh-CN.md) | [参考](../reference/context.zh-CN.md) |
| 日志与状态（`logs`） | 结构化记录 Agent 和模块的运行过程，方便查看进度、费用与失败原因。 | [第 6 章](06-alphaino-agent-search-memory.zh-CN.md) | [参考](../reference/logs.zh-CN.md) |
| 工具（`tool`） | 通过 MCP、命令行和技能向 Agent 开放 Orbit 操作，并管理确认弹窗与撤销。 | [第 6 章](06-alphaino-agent-search-memory.zh-CN.md) | [参考](../reference/tool.zh-CN.md) |
| 跨设备投递（`delivery`） | 在已确认的设备之间传递 Agent 请求与消息，并记录送达的每一步状态。 | [第 6 章](06-alphaino-agent-search-memory.zh-CN.md) | [参考](../reference/delivery.zh-CN.md) |

### 第 7 章：界面、设置与上手引导

| 模块 | 作用 | Wiki 章节 | 参考 |
| --- | --- | --- | --- |
| 界面基础（`ui`） | 提供全插件共用的控件、弹窗、图标、双语文案与动效。 | [界面基础](07-ui-design-layout-onboarding.zh-CN.md#界面基础ui) | [参考](../reference/ui.zh-CN.md) |
| 窗口布局（`layout`） | 控制正文宽度、启动默认标签页以及团队统一的窗口排布。 | [窗口布局](07-ui-design-layout-onboarding.zh-CN.md#窗口布局layout) | [参考](../reference/layout.zh-CN.md) |
| 分栏视图（`split`） | 将仓库文件分栏展示，把人用与 Agent 用的视图分开。 | [分栏视图](07-ui-design-layout-onboarding.zh-CN.md#分栏视图split) | [参考](../reference/split.zh-CN.md) |
| 设置（`config`） | 保存每项设置的层级、默认值和说明，设置页面按同一份声明绘制。 | [设置](07-ui-design-layout-onboarding.zh-CN.md#设置config) | [参考](../reference/config.zh-CN.md) |
| 诊断与维护（`system`） | 提供健康检查、界面导览、情境引导、清理工具以及回退到上一个可用版本。 | [诊断与维护](07-ui-design-layout-onboarding.zh-CN.md#诊断与维护system) | [参考](../reference/system.zh-CN.md) |

## 延伸阅读

- [安装](../install.zh-CN.md)与[更新](../update.zh-CN.md)：在仓库里安装 Orbit 以及从旧版本迁移的步骤。
- [隐私与数据](../privacy.zh-CN.md)：说明哪些内容只留在本机、哪些会同步、哪些会发往模型服务商。
- [故障排查](../troubleshooting.zh-CN.md)与[常见问题](../faq.zh-CN.md)：排查同步、导出、模型或启动故障。
- [平台支持矩阵](../reference/platforms.zh-CN.md)、[错误码](../reference/errors.zh-CN.md)、[旧名称对照](../reference/renamed.zh-CN.md)与[词汇表](../reference/words.zh-CN.md)：由源码生成的技术速查页。
