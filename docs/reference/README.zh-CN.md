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
| [`access`](access.zh-CN.md) | 权限 | 说明谁能修改文件夹、笔记和记录，并在写入、撤销或选择版本之前按同一规则检查。 | [`identity`](identity.zh-CN.md)、[`ops`](ops.zh-CN.md) | 始终启用 | 28 全平台，6 有差异 |
| [`activity`](activity.zh-CN.md) | 动态 | 按时间列出仓库里发生过的事，标出你上次查看之后的新变化。 | `events` | 可开关 | 11 全平台，1 有差异 |
| [`agent`](agent.zh-CN.md) | Agent | 把一个由本人确认的请求交给这台设备上的 Agent，并如实显示进度。 | [`context`](context.zh-CN.md)、[`identity`](identity.zh-CN.md)、[`ops`](ops.zh-CN.md) | 可开关 | 15 全平台，2 有差异 |
| [`alphaino`](alphaino.zh-CN.md) | AlphainO | Orbit 自带的 Agent：读取提问处的内容，经所选模型写出回答。 | [`context`](context.zh-CN.md)、[`logs`](logs.zh-CN.md)、[`model`](model.zh-CN.md)、[`ops`](ops.zh-CN.md) | 可开关 | 12 全平台，2 有差异 |
| [`anchor`](anchor.zh-CN.md) | 锚点 | 正文修改后重新找到评论所指的原文。 | [`docmodel`](docmodel.zh-CN.md)、[`history`](history.zh-CN.md) | 可开关 | 11 全平台，1 有差异 |
| [`auth`](auth.zh-CN.md) | 账号 | 连接模型服务商，把密钥保存在钥匙串里。 | `host`、[`identity`](identity.zh-CN.md) | 可开关 | 11 全平台，2 有差异 |
| [`board`](board.zh-CN.md) | 看板 | 把任务显示为今天、列表、表格和分列。 | [`detail`](detail.zh-CN.md)、[`task`](task.zh-CN.md) | 可开关 | 36 全平台，5 有差异 |
| [`calendar`](calendar.zh-CN.md) | 日历与提醒 | 把有日期的任务和决策放到各自的日子上，到时提醒你。 | [`identity`](identity.zh-CN.md)、[`store`](store.zh-CN.md) | 可开关 | 11 全平台，2 有差异 |
| [`card`](card.zh-CN.md) | 链接卡片 | 把 X、GitHub 与网页链接解析并缓存为结构化卡片。 | [`docmodel`](docmodel.zh-CN.md) | 可开关 | 12 全平台，12 有差异 |
| [`cite`](cite.zh-CN.md) | 文献引用 | 文献只收录一次，输入几个字就能引用，笔记末尾自动写好参考文献，离开 Orbit 也能阅读。 | [`docmodel`](docmodel.zh-CN.md) | 可开关 | 16 全平台，1 有差异 |
| [`comment`](comment.zh-CN.md) | 评论 | 保存对笔记、块、原文或多篇笔记的讨论。 | [`identity`](identity.zh-CN.md)、[`store`](store.zh-CN.md) | 可开关 | 23 全平台，3 有差异 |
| [`component`](component.zh-CN.md) | 组件框架 | 把笔记里的几行文字变成能看、能点、能填的内容。 | [`docmodel`](docmodel.zh-CN.md) | 始终启用 | 10 全平台 |
| [`compose`](compose.zh-CN.md) | 块复用 | 在笔记之间移动、拆分、合并和复用内容，脚注、链接、讨论和任务跟着走。 | [`docmodel`](docmodel.zh-CN.md)、[`document`](document.zh-CN.md) | 可开关 | 10 全平台，3 有差异 |
| [`config`](config.zh-CN.md) | 设置 | 一个入口，一页一类，用自己的话就能找到。 | [`runtime`](runtime.zh-CN.md)、[`store`](store.zh-CN.md) | 始终启用 | 14 全平台，2 有差异 |
| [`context`](context.zh-CN.md) | 上下文 | 为笔记、段落、评论或任务中的请求组装可引用、可核对版本的上下文包。再次核对文件位置和共享范围，不把私密原文放进同事的请求。 | [`docmodel`](docmodel.zh-CN.md)、[`ops`](ops.zh-CN.md)、[`search`](search.zh-CN.md) | 可开关 | 4 全平台 |
| [`decision`](decision.zh-CN.md) | 决策 | 记下要决定的问题、选项、结果和理由，以后还能查到。 | [`detail`](detail.zh-CN.md)、[`task`](task.zh-CN.md) | 可开关 | 37 全平台 |
| [`delivery`](delivery.zh-CN.md) | 异地请求 | 请指定设备上的 Agent 回答一条共享评论或消息，并查看回执。 | [`identity`](identity.zh-CN.md)、[`store`](store.zh-CN.md)、[`sync`](sync.zh-CN.md) | 可开关 | 7 全平台 |
| [`detail`](detail.zh-CN.md) | 详情 | 不论从哪里点开，条目都在同一个弹窗里打开。 | [`editor`](editor.zh-CN.md) | 可开关 | 11 全平台，2 有差异 |
| [`diagram`](diagram.zh-CN.md) | 示意图 | 用工作空间的配色绘制 Mermaid 图、热力图与文件夹示意图，并检查写法。 | [`component`](component.zh-CN.md) | 可开关 | 13 全平台，4 有差异 |
| [`docmodel`](docmodel.zh-CN.md) | 文档模型 | 按块读取笔记，并作为唯一的写入途径，只改指定的位置。 | [`runtime`](runtime.zh-CN.md)、[`store`](store.zh-CN.md) | 始终启用 | 13 全平台 |
| [`document`](document.zh-CN.md) | 笔记与文件 | 为共享范围已知的文件分配持久编号。私密路径不会写入共享编号。 | [`docmodel`](docmodel.zh-CN.md)、[`store`](store.zh-CN.md) | 始终启用 | 9 全平台，1 有差异 |
| [`editor`](editor.zh-CN.md) | 编辑器 | 为笔记、弹窗、评论、任务和对话提供统一富文本编辑框与设备本地草稿。 | [`component`](component.zh-CN.md)、[`docmodel`](docmodel.zh-CN.md) | 始终启用 | 8 全平台，2 有差异 |
| [`embed`](embed.zh-CN.md) | 嵌入条目 | 让任务、决策和讨论直接出现在正文里，标题和状态随时更新。 | [`detail`](detail.zh-CN.md)、[`docmodel`](docmodel.zh-CN.md) | 可开关 | 9 全平台，2 有差异 |
| `events` | 事件流 | 按每台设备的顺序告知已经发生的事，读者可以从上次的位置继续。 | [`runtime`](runtime.zh-CN.md) | — | 2 全平台 |
| [`export`](export.zh-CN.md) | 导出 | 把笔记变成好看的 PDF、Word 和 Markdown，会变化的部分固定为导出时的样子。 | [`component`](component.zh-CN.md)、[`docmodel`](docmodel.zh-CN.md) | 始终启用 | 7 全平台，10 有差异 |
| [`flow`](flow.zh-CN.md) | 流程与自动化 | 带批准关口的流程模板、紧急豁免与声明式规则，以及发生某件事时自动请你的 Agent 处理。 | [`access`](access.zh-CN.md)、[`agent`](agent.zh-CN.md)、[`task`](task.zh-CN.md) | 可开关 | 6 全平台 |
| [`flow-gate`](flow-gate.zh-CN.md) | 项目关口守卫 | 即使流程界面被停用，也让已绑定模板的项目守住任务完成、项目结束和笔记发布。 | — | 始终启用 | 1 全平台 |
| [`forge`](forge.zh-CN.md) | GitHub | 查看项目的议题和拉取请求，把它们和任务关联起来，并把笔记发布到 GitHub。 | [`auth`](auth.zh-CN.md)、[`document`](document.zh-CN.md)、[`identity`](identity.zh-CN.md)、[`project`](project.zh-CN.md)、[`task`](task.zh-CN.md) | 可开关 | 34 全平台，4 有差异 |
| [`genui`](genui.zh-CN.md) | 交互块 | 笔记里的统计图、数字、目录、按钮和表单，以及插入和修改它们的办法。 | [`component`](component.zh-CN.md)、[`ops`](ops.zh-CN.md)、[`ui`](ui.zh-CN.md) | 可开关 | 9 全平台 |
| [`git`](git.zh-CN.md) | Git | 用 Git 同步或单独备份，查看保存的版本与工作树。 | [`guard`](guard.zh-CN.md)、`host`、[`sync`](sync.zh-CN.md) | 可开关 | 27 有差异 |
| [`graph`](graph.zh-CN.md) | 关联 | 知道谁属于谁、谁要等谁，并从头到尾画出来。 | [`board`](board.zh-CN.md)、[`detail`](detail.zh-CN.md)、[`task`](task.zh-CN.md) | 可开关 | 13 全平台，2 有差异 |
| [`guard`](guard.zh-CN.md) | 保护 | 保护私有文件，检查意外删除。 | `host`、[`ops`](ops.zh-CN.md) | 始终启用 | 8 全平台，10 有差异 |
| [`history`](history.zh-CN.md) | 历史 | 看清一篇笔记怎样变成现在的样子，并取回旧的内容。 | [`docmodel`](docmodel.zh-CN.md) | 可开关 | 7 全平台，1 有差异 |
| `host` | 宿主适配 | 通向 Obsidian、文件、进程、网络、密钥和平台的唯一入口。 | `jobs`、[`runtime`](runtime.zh-CN.md) | — | 3 全平台，4 有差异 |
| [`identity`](identity.zh-CN.md) | 身份 | 谁在这里做事：我、我的设备和我的 Agent。 | `host`、[`store`](store.zh-CN.md) | 始终启用 | 19 全平台，1 有差异 |
| [`inbox`](inbox.zh-CN.md) | 收件箱 | 列出等你处理的事，记住你看过、收起和设为稍后提醒的条目。 | [`identity`](identity.zh-CN.md)、[`store`](store.zh-CN.md) | 可开关 | 33 全平台 |
| `jobs` | 调度 | 由事件、期限或请求启动后台工作，并限制 Git、网络、磁盘和模型的占用。 | [`runtime`](runtime.zh-CN.md) | — | 3 全平台，1 有差异 |
| [`layout`](layout.zh-CN.md) | 窗口布局 | 设置正文宽度、默认标签页和团队布局，调整功能区和状态栏。 | [`ui`](ui.zh-CN.md) | 可开关 | 4 全平台，4 有差异 |
| [`lifecycle`](lifecycle.zh-CN.md) | 归档与删除 | 归档、删除和恢复文件，连同属于它们的内容。 | [`document`](document.zh-CN.md) | 可开关 | 10 全平台，1 有差异 |
| [`lint`](lint.zh-CN.md) | 笔记检查 | 列出笔记中的问题，并按你的要求修复。 | [`docmodel`](docmodel.zh-CN.md) | 可开关 | 10 全平台 |
| [`logs`](logs.zh-CN.md) | 日志与状态 | 由程序记录 Agent 与模块做过什么，以及每件工作现在进行到哪里，供本人与 Agent 查阅。 | `events`、[`store`](store.zh-CN.md) | 可开关 | 5 全平台，1 有差异 |
| [`memory`](memory.zh-CN.md) | 记忆 | 记住关于人、项目、时间和其他方面值得知道的事，每条都有来源，提问时交给你的 Agent。 | [`detail`](detail.zh-CN.md) | 可开关 | 15 全平台 |
| [`mention`](mention.zh-CN.md) | 提及 | 把 @ 变成人、Agent、笔记、条目或工具，并把请求交给 Agent。 | [`docmodel`](docmodel.zh-CN.md)、[`identity`](identity.zh-CN.md) | 可开关 | 16 全平台，1 有差异 |
| [`message`](message.zh-CN.md) | 消息板 | 你和你的 Agent 写给对方的话。 | [`detail`](detail.zh-CN.md)、[`document`](document.zh-CN.md)、[`editor`](editor.zh-CN.md)、[`inbox`](inbox.zh-CN.md) | 可开关 | 21 全平台 |
| [`metrics`](metrics.zh-CN.md) | 统计 | 统计写作、任务、评论、决策和审阅，每个数字都说明算法。 | `events`、[`store`](store.zh-CN.md)、[`ui`](ui.zh-CN.md) | 可开关 | 39 全平台，3 有差异 |
| [`model`](model.zh-CN.md) | 模型 | 规定用哪个模型、哪个账号、多少限额。 | [`auth`](auth.zh-CN.md)、`host` | 可开关 | 8 全平台，2 有差异 |
| [`notify`](notify.zh-CN.md) | 通知 | 你不在看 Obsidian 时，把等你处理的事用系统横幅告诉你；每件事只说一次。 | `events`、[`inbox`](inbox.zh-CN.md) | 可开关 | 14 全平台，6 有差异 |
| [`obsidian-sync`](obsidian-sync.zh-CN.md) | Obsidian Sync | 查看这台设备的 Obsidian Sync 状态和记录同步限制。 | `host`、[`sync`](sync.zh-CN.md) | 可开关；个人空间 | 4 全平台 |
| [`ops`](ops.zh-CN.md) | 操作 | 每个操作只声明一次，不论谁调用都经过同样的检查、执行和记录。 | [`runtime`](runtime.zh-CN.md) | — | 9 全平台 |
| [`project`](project.zh-CN.md) | 项目 | 同一目标的任务和笔记。 | [`detail`](detail.zh-CN.md) | 可开关 | 11 全平台，1 有差异 |
| [`property`](property.zh-CN.md) | 属性 | 按工作空间自己的方案读写和整理笔记开头的属性。 | [`access`](access.zh-CN.md)、[`docmodel`](docmodel.zh-CN.md)、[`document`](document.zh-CN.md) | 可开关 | 11 全平台，1 有差异 |
| [`review`](review.zh-CN.md) | 审阅 | 跟踪 Agent 或你修改后的笔记审阅状态，按版本通过、要求修改，并自动发现通过后的变动。 | [`detail`](detail.zh-CN.md)、[`document`](document.zh-CN.md)、[`editor`](editor.zh-CN.md) | 可开关 | 26 全平台，2 有差异 |
| [`runtime`](runtime.zh-CN.md) | 运行时 | 读取每个模块的声明，按依赖顺序、工作空间类型、平台和用户选择启动或停用模块。 | — | — | 9 全平台 |
| [`search`](search.zh-CN.md) | 搜索 | 在笔记、附件、任务和评论里查找，你和 Agent 用的是同一个搜索。 | [`docmodel`](docmodel.zh-CN.md)、`jobs`、[`model`](model.zh-CN.md)、[`store`](store.zh-CN.md) | 可开关 | 16 全平台，6 有差异 |
| [`split`](split.zh-CN.md) | 分栏视图 | 把文件分栏列出，人和 Agent 的分开。 | [`ui`](ui.zh-CN.md) | 可开关 | 22 全平台，4 有差异 |
| [`store`](store.zh-CN.md) | 存储与记录 | 查看存储健康、容量、布局与记录集目录，维护存储说明笔记，并支持彻底抹除私密记录和获准抹除的共享任务与评论。 | `host`、`jobs`、[`runtime`](runtime.zh-CN.md) | 可开关 | 35 全平台 |
| [`sync`](sync.zh-CN.md) | 同步与备份 | 让同一仓库的多台设备保持一致，并如实说明每个文件到了哪里。 | [`docmodel`](docmodel.zh-CN.md) | 可开关 | 21 全平台，11 有差异 |
| [`system`](system.zh-CN.md) | 诊断与维护 | 有事需要你处理时，告诉你原因和下一步。 | [`runtime`](runtime.zh-CN.md)、[`store`](store.zh-CN.md) | 可开关 | 12 全平台，19 有差异 |
| [`task`](task.zh-CN.md) | 任务 | 任务，以及它们的状态、日期、子任务和要等的事。 | [`anchor`](anchor.zh-CN.md)、[`detail`](detail.zh-CN.md) | 可开关 | 51 全平台，1 有差异 |
| [`telemetry`](telemetry.zh-CN.md) | 使用数据 | 在本机汇总错误和使用次数，在后台发送汇总，不含任何内容，可以停用。 | [`config`](config.zh-CN.md)、`events`、`host` | 可开关 | 2 全平台，1 有差异 |
| [`template`](template.zh-CN.md) | 模板 | 用模板新建笔记或插入内容，要填的先问你，任务一起创建，一步就能撤回。 | [`docmodel`](docmodel.zh-CN.md) | 可开关 | 13 全平台 |
| [`tool`](tool.zh-CN.md) | 工具 | Agent 直接执行可撤销的修改，只在需要你决定时才问一次。 | [`agent`](agent.zh-CN.md) | 可开关 | 5 全平台，1 有差异 |
| [`transfer`](transfer.zh-CN.md) | 迁移 | 检查旧版插件并在重新加载后切换到新版。 | [`config`](config.zh-CN.md)、`host`、[`store`](store.zh-CN.md) | 始终启用 | 4 全平台，9 有差异 |
| [`ui`](ui.zh-CN.md) | 界面基础 | Orbit 的界面和窗口的外观。 | [`runtime`](runtime.zh-CN.md) | 始终启用 | 17 全平台，1 有差异 |
