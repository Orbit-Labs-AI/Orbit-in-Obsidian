# Orbit 参考

[English](README.md) | 简体中文

由模块契约、功能列表、设置与术语表自动生成。请用 `npm run docs:reference` 重新生成，不要手工修改。

## 参考页面

| 页面 | 内容 |
| --- | --- |
| [各平台支持情况](platforms.zh-CN.md) | macOS、Windows、Linux、平板和手机上的支持差异，以及尚未声明平台的功能数量。 |
| [错误码](errors.zh-CN.md) | 内核错误码与各模块操作契约中声明的拒绝码。 |
| [更名与停用](renamed.zh-CN.md) | 旧版命令、设置、操作、记录、视图、链接与功能的对应新名称或停用去向。 |
| [术语](words.zh-CN.md) | 共用的界面用语与内部术语、含义及避免使用的词。 |

## 模块

| 模块 | 名称 | 职责 | 依赖 | 适用范围 | 平台 |
| --- | --- | --- | --- | --- | --- |
| [`access`](access.zh-CN.md) | 权限 | 保存、撤销或选择版本前，按同一规则检查能否修改记录。 | [`identity`](identity.zh-CN.md)、[`ops`](ops.zh-CN.md) | 始终启用 | 32 未声明 |
| [`activity`](activity.zh-CN.md) | 动态 | 显示人和 Agent 在何时改了什么。 | `events` | — | — |
| [`agent`](agent.zh-CN.md) | Agent | 把一个由本人确认的请求交给这台设备上的 Agent，并如实显示进度。 | [`context`](context.zh-CN.md)、[`identity`](identity.zh-CN.md)、[`ops`](ops.zh-CN.md) | 可开关 | 15 全平台，2 有差异 |
| [`alphaino`](alphaino.zh-CN.md) | AlphainO | Orbit 自带的 Agent：读取提问处的内容，经所选模型写出回答。 | [`context`](context.zh-CN.md)、[`logs`](logs.zh-CN.md)、[`model`](model.zh-CN.md)、[`ops`](ops.zh-CN.md) | 可开关 | 12 全平台，2 有差异 |
| [`anchor`](anchor.zh-CN.md) | 锚点 | 正文修改后重新找到评论所指的原文。 | [`docmodel`](docmodel.zh-CN.md)、[`history`](history.zh-CN.md) | 可开关 | 11 全平台，1 有差异 |
| [`auth`](auth.zh-CN.md) | 账号 | 连接模型服务商，把密钥保存在钥匙串里。 | `host`、[`identity`](identity.zh-CN.md) | 可开关 | 4 全平台 |
| [`board`](board.zh-CN.md) | 看板 | 把任务显示为今天、列表、表格和分列。 | [`detail`](detail.zh-CN.md)、[`task`](task.zh-CN.md) | 可开关 | 41 未声明 |
| [`calendar`](calendar.zh-CN.md) | 日历与提醒 | 把有日期的任务和决策放到各自的日子上，到时提醒你。 | [`identity`](identity.zh-CN.md)、[`store`](store.zh-CN.md) | 可开关 | 11 全平台，2 有差异 |
| [`card`](card.zh-CN.md) | 链接卡片 | 把链接显示成带标题、图片和要点的卡片。 | `component`、`host` | — | — |
| `cite` | 文献引用 | 保存文献、核对文献，并排好脚注和文献列表。 | [`docmodel`](docmodel.zh-CN.md)、`host`、[`store`](store.zh-CN.md) | — | — |
| [`comment`](comment.zh-CN.md) | 评论 | 保存对笔记、块、原文或多篇笔记的讨论。 | [`identity`](identity.zh-CN.md)、[`store`](store.zh-CN.md) | 可开关 | 24 全平台，2 有差异 |
| `component` | 组件框架 | 为笔记里的块规定同一份契约：编辑、阅读、导出和给 Agent 的文字。 | [`docmodel`](docmodel.zh-CN.md)、[`ui`](ui.zh-CN.md) | — | 10 未声明 |
| [`compose`](compose.zh-CN.md) | 块复用 | 在笔记之间移动、拆分、合并和复用内容，脚注、链接、讨论和任务跟着走。 | [`docmodel`](docmodel.zh-CN.md) | 可开关 | 10 全平台，3 有差异 |
| [`config`](config.zh-CN.md) | 设置 | 一个入口，一页一类，用自己的话就能找到。 | [`runtime`](runtime.zh-CN.md)、[`store`](store.zh-CN.md) | 始终启用 | 16 未声明 |
| [`context`](context.zh-CN.md) | 上下文 | 为笔记、段落、评论或任务中的本地请求组装可引用、可核对版本的上下文包。 | [`docmodel`](docmodel.zh-CN.md)、`index`、[`ops`](ops.zh-CN.md) | 可开关 | 4 未声明 |
| [`decision`](decision.zh-CN.md) | 决策 | 记下要决定的问题、选项、结果和理由，以后还能查到。 | [`detail`](detail.zh-CN.md)、[`task`](task.zh-CN.md) | 可开关 | 37 未声明 |
| `delivery` | 跨设备投递 | 用一切可用的途径把请求或消息送到另一台设备，唤醒对方并记录送到了哪一步。 | [`identity`](identity.zh-CN.md)、[`store`](store.zh-CN.md)、[`sync`](sync.zh-CN.md) | — | 7 未声明 |
| [`detail`](detail.zh-CN.md) | 详情 | 不论从哪里点开，条目都在同一个弹窗里打开。 | [`editor`](editor.zh-CN.md) | 可开关 | 13 未声明 |
| [`diagram`](diagram.zh-CN.md) | 示意图 | 用工作空间的配色绘制 Mermaid 图、热力图与文件夹示意图，并检查写法。 | `component` | 可开关 | 15 全平台，4 有差异 |
| [`docmodel`](docmodel.zh-CN.md) | 文档模型 | 按块读取笔记，并作为唯一的写入途径，只改指定的位置。 | [`runtime`](runtime.zh-CN.md)、[`store`](store.zh-CN.md) | 始终启用 | 13 全平台 |
| [`document`](document.zh-CN.md) | 笔记与文件 | 为共享范围已知的文件分配持久编号。私密路径不会写入共享编号。 | [`docmodel`](docmodel.zh-CN.md)、[`store`](store.zh-CN.md) | 始终启用 | 10 未声明 |
| [`editor`](editor.zh-CN.md) | 编辑器 | 为笔记、弹窗、评论、任务和对话提供统一富文本编辑框与本机草稿。 | `component`、[`docmodel`](docmodel.zh-CN.md) | 始终启用 | 8 全平台，2 有差异 |
| [`embed`](embed.zh-CN.md) | 嵌入条目 | 让任务、决策和讨论直接出现在正文里，标题和状态随时更新。 | [`detail`](detail.zh-CN.md)、[`docmodel`](docmodel.zh-CN.md) | 可开关 | 9 全平台，2 有差异 |
| `events` | 事件流 | 按每台设备的顺序告知已经发生的事，读者可以从上次的位置继续。 | [`runtime`](runtime.zh-CN.md) | — | 2 全平台 |
| [`export`](export.zh-CN.md) | 导出 | 把笔记变成好看的 PDF、Word 和 Markdown，会变化的部分固定为导出时的样子。 | `component`、[`docmodel`](docmodel.zh-CN.md) | 始终启用 | 7 全平台，13 有差异 |
| `flow` | 流程与自动化 | 让工作按固定步骤和批准进行，并执行“发生这件事就做那件事”的规则。 | [`decision`](decision.zh-CN.md)、[`task`](task.zh-CN.md) | — | — |
| [`forge`](forge.zh-CN.md) | GitHub | 在相关笔记旁显示 GitHub 的议题和拉取请求。 | [`auth`](auth.zh-CN.md)、`host` | — | — |
| `genui` | 交互块 | 让人和 Agent 用同一套声明好的写法，在 Markdown 里写按钮、表单、统计图和面板。 | `component`、[`ops`](ops.zh-CN.md)、[`ui`](ui.zh-CN.md) | — | 9 未声明 |
| [`git`](git.zh-CN.md) | Git | 提交、拉取、合并和推送，可作为同步方式或实时备份，并支持工作树。 | [`guard`](guard.zh-CN.md)、`host`、[`sync`](sync.zh-CN.md) | — | 27 有差异 |
| [`graph`](graph.zh-CN.md) | 关联 | 知道谁属于谁、谁要等谁，并从头到尾画出来。 | [`board`](board.zh-CN.md)、[`detail`](detail.zh-CN.md)、[`task`](task.zh-CN.md) | 可开关 | 13 全平台，2 有差异 |
| [`guard`](guard.zh-CN.md) | 保护 | 保护私有文件，检查意外删除。 | `host`、[`ops`](ops.zh-CN.md) | 始终启用 | 17 未声明 |
| [`history`](history.zh-CN.md) | 修改记录 | 从现有的任何来源给出一篇笔记的版本、差异、移动和作者。 | [`docmodel`](docmodel.zh-CN.md)、`host` | — | 7 未声明 |
| `host` | 宿主适配 | 通向 Obsidian、文件、进程、网络、密钥和平台的唯一入口。 | `jobs`、[`runtime`](runtime.zh-CN.md) | — | 4 全平台，3 有差异 |
| [`identity`](identity.zh-CN.md) | 身份 | 谁在这里做事：我、我的设备和我的 Agent。 | `host`、[`store`](store.zh-CN.md) | 始终启用 | 20 未声明 |
| [`inbox`](inbox.zh-CN.md) | 收件箱 | 列出等你处理的事，记住你看过、收起和推迟了哪些。 | [`identity`](identity.zh-CN.md)、[`store`](store.zh-CN.md) | 可开关 | 33 未声明 |
| `index` | 索引 | 随每次修改更新仓库的文字、属性、链接、结构和时间。 | [`docmodel`](docmodel.zh-CN.md)、`jobs`、[`store`](store.zh-CN.md) | — | — |
| `jobs` | 调度 | 由事件、期限或请求启动后台工作，并限制 Git、网络、磁盘和模型的占用。 | [`runtime`](runtime.zh-CN.md) | — | 3 全平台，1 有差异 |
| [`layout`](layout.zh-CN.md) | 窗口布局 | 设置正文宽度、默认标签页、团队推荐布置，并统一托管右键菜单、功能区与状态栏。 | [`ui`](ui.zh-CN.md) | 可开关 | 8 未声明 |
| [`lifecycle`](lifecycle.zh-CN.md) | 归档与删除 | 归档、删除和恢复文件，连同属于它们的内容。 | [`document`](document.zh-CN.md) | 可开关 | 10 全平台，1 有差异 |
| `lint` | 笔记检查 | 列出一篇笔记里的问题，并按要求修正。 | [`docmodel`](docmodel.zh-CN.md) | — | — |
| [`logs`](logs.zh-CN.md) | 日志与状态 | 由程序记录 Agent 与模块做过什么，以及每件工作现在进行到哪里，供本人与 Agent 查阅。 | `events`、[`store`](store.zh-CN.md) | 可开关 | 6 未声明 |
| `memory` | 记忆 | 保存关于人、项目、时间等值得记住的事，每条注明来源。 | [`docmodel`](docmodel.zh-CN.md)、`index` | — | — |
| [`mention`](mention.zh-CN.md) | 提及 | 把 @ 变成人、Agent、笔记、条目或工具，并把请求交给 Agent。 | [`docmodel`](docmodel.zh-CN.md)、[`identity`](identity.zh-CN.md) | 可开关 | 16 全平台，1 有差异 |
| [`message`](message.zh-CN.md) | 消息板 | 保存人与 Agent 之间的话题和消息，各人看到与自己有关的部分。 | [`identity`](identity.zh-CN.md)、[`store`](store.zh-CN.md) | — | 20 未声明 |
| [`metrics`](metrics.zh-CN.md) | 统计 | 统计写作、任务、评论、决策和审阅，每个数字都说明算法。 | `events`、[`store`](store.zh-CN.md)、[`ui`](ui.zh-CN.md) | 可开关 | 37 全平台，3 有差异 |
| [`model`](model.zh-CN.md) | 模型 | 规定用哪个模型、哪个账号、多少限额。 | [`auth`](auth.zh-CN.md)、`host` | 可开关 | 8 全平台，2 有差异 |
| [`notify`](notify.zh-CN.md) | 通知 | 决定是否、何时、因为什么打扰某个人。 | `events`、[`inbox`](inbox.zh-CN.md) | — | — |
| [`obsidian-sync`](obsidian-sync.zh-CN.md) | Obsidian Sync | 查看本机的 Obsidian Sync 状态和记录同步限制。 | `host`、[`sync`](sync.zh-CN.md) | 可开关 | 4 未声明 |
| [`ops`](ops.zh-CN.md) | 操作 | 每个操作只声明一次，不论谁调用都经过同样的检查、执行和记录。 | [`runtime`](runtime.zh-CN.md) | — | 9 全平台 |
| [`project`](project.zh-CN.md) | 项目 | 同一目标的任务和笔记。 | [`identity`](identity.zh-CN.md)、[`store`](store.zh-CN.md) | 可开关 | 11 全平台，1 有差异 |
| [`property`](property.zh-CN.md) | 属性 | 按工作空间自己的方案读写和整理笔记开头的属性。 | [`document`](document.zh-CN.md)、[`identity`](identity.zh-CN.md) | 可开关 | 12 未声明 |
| [`review`](review.zh-CN.md) | 审阅 | 跟踪 Agent 或你修改后的笔记审阅状态，按版本通过、要求修改，并自动发现通过后的变动。 | [`detail`](detail.zh-CN.md)、[`document`](document.zh-CN.md)、[`editor`](editor.zh-CN.md) | 可开关；个人空间 | 26 全平台，2 有差异 |
| [`runtime`](runtime.zh-CN.md) | 运行时 | 读取每个模块的声明，按依赖顺序、工作空间类型、平台和用户选择启动或停用模块。 | — | — | 9 全平台 |
| `search` | 搜索 | 按文字、意思、链接和时间查找笔记、块和条目；人用一个页面，Agent 用一个操作。 | `index` | — | — |
| `semantic` | 语义索引 | 把笔记、PDF、图片和表格切成片段，并随每次修改更新向量。 | `index`、`jobs`、[`model`](model.zh-CN.md) | — | — |
| [`split`](split.zh-CN.md) | 分栏视图 | 把文件分栏列出，人和 Agent 的分开。 | [`ui`](ui.zh-CN.md) | — | 26 未声明 |
| [`store`](store.zh-CN.md) | 存储与记录 | 查看存储健康、容量、布局与记录集目录，并维护存储说明笔记。 | `host`、`jobs`、[`runtime`](runtime.zh-CN.md) | 可开关 | 30 全平台 |
| [`sync`](sync.zh-CN.md) | 同步与备份 | 让同一仓库的多台设备保持一致，并如实说明每个文件到了哪里。 | `host`、[`store`](store.zh-CN.md) | 可开关 | 32 未声明 |
| [`system`](system.zh-CN.md) | 诊断与维护 | 指出问题并帮助解决：诊断、指南、更新、清理，以及上一个可用的安装版本。 | [`runtime`](runtime.zh-CN.md)、[`store`](store.zh-CN.md) | — | 29 未声明 |
| [`task`](task.zh-CN.md) | 任务 | 任务，以及它们的状态、日期、子任务和要等的事。 | [`detail`](detail.zh-CN.md) | 可开关 | 52 未声明 |
| [`telemetry`](telemetry.zh-CN.md) | 使用数据 | 在本机汇总错误和使用次数，在后台发送汇总，不含任何内容，可以停用。 | [`config`](config.zh-CN.md)、`events`、`host` | — | 3 未声明 |
| `template` | 模板 | 提供笔记模板和表单，一次写好正文和任务。 | `component`、[`document`](document.zh-CN.md) | — | — |
| `tool` | 工具 | 通过命令行、MCP 和技能把 Orbit 的操作提供给 Agent，并接入外部工具。 | [`ops`](ops.zh-CN.md) | — | — |
| [`transfer`](transfer.zh-CN.md) | 迁移 | 检查旧版插件，或在重新加载后切回旧版。 | [`config`](config.zh-CN.md)、`host`、[`store`](store.zh-CN.md) | 始终启用 | 4 全平台，9 有差异 |
| [`ui`](ui.zh-CN.md) | 界面基础 | Orbit 的界面和窗口的外观。 | [`runtime`](runtime.zh-CN.md) | 始终启用 | 16 全平台，1 有差异 |
