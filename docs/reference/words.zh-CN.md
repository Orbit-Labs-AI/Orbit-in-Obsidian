# 术语

[English](words.md) | 简体中文 | [参考索引](README.zh-CN.md)

来自 `Obsidian/orbit/registry/words.jsonl` 的统一术语表。

## 界面用语

| 标识 | 英文 | 中文 | 含义 | 避免使用 | 范围 |
| --- | --- | --- | --- | --- | --- |
| `accept` | Accept | 接受 | 接受邀请或请求；由提出人确认已完成的工作时，界面上说验收。 | — | 通用 |
| `acceptance` | Acceptance | 验收 | 由提出任务的人对完成的工作作最后确认；针对笔记的叫审阅。 | — | 通用 |
| `acceptor` | Acceptor | 验收人 | 查看完成的工作并确认验收的人；查看笔记的叫审阅人。 | — | 仅团队 |
| `access-token` | Access token | 访问令牌 | Orbit 登录 GitHub 用的一串保密文字。 | — | 通用 |
| `account` | Account | 账号 | 在 GitHub 或模型服务商处登录用的账号；在 Orbit 里做事的是身份。 | 账户 | 通用 |
| `activity` | Activity | 动态 | 人和 Agent 做过的修改，新的在前；它不要求读者做什么。 | — | 通用 |
| `activity-score` | Activity score | 活跃度 | 0 到 100 的数字，表示一个时段里参与了多少，总是和算法一起显示；它不评价工作的好坏。 | — | 通用 |
| `advanced` | Advanced | 高级 | 设置页或弹窗里多数人用不到的部分，默认收起。 | — | 通用 |
| `agent` | Agent | Agent | 借助模型替某个人做事的程序，权限以这个人为准。 | 将 Agent 译成中文 | 通用 |
| `agent-log` | Agent log | Agent 日志 | 标记为工作日志的笔记，给人看的各栏不显示它；由程序记录的叫日志。 | — | 通用 |
| `agent-note` | Agent note | Agent 笔记 | 标记为 Agent 所用的笔记，给人看的各栏不显示它。 | Agent 文档, Agent doc | 通用 |
| `alert-bar` | Alert bar | 提示条 | 横在笔记或弹窗上方的一条说明，情况还在就一直显示，例如等待审阅；由操作系统弹出的叫横幅。 | — | 通用 |
| `alias` | Alias | 别名 | 别人看到并用来提及成员的名字。 | — | 仅团队 |
| `alphaino` | AlphainO | AlphainO | Orbit 自带的 Agent；其他的都是外部 Agent。 | 用“内置 Agent”代替 AlphainO | 通用 |
| `announcement` | Announcement | 公告 | 发给团队空间所有人的消息。 | — | 仅团队 |
| `api-key` | API key | API 密钥 | Orbit 按用量付费使用模型时的一串保密文字。 | — | 通用 |
| `appearance` | Appearance | 外观 | 主题、字体和颜色的总称，在 Obsidian 的设置里选择。 | — | 通用 |
| `approval` | Approval | 批准 | Agent 做需要许可的事之前，由人给出的同意。 | 审批 | 通用 |
| `approve` | Approve | 通过 | 审阅人的答复：这篇笔记可以。 | — | 通用 |
| `archive` | Archive | 归档 | 收起不再使用的内容；仍可阅读，也能恢复。 | 存档 | 通用 |
| `asker` | Asked by | 提出人 | 希望完成这项任务、因此也负责验收的人；笔记的撰写人叫作者。 | — | 仅团队 |
| `assign` | Assign | 分配 | 让某人成为任务的负责人。 | 指派 | 仅团队 |
| `assignee` | Assignee | 负责人 | 做这项任务的人。 | — | 仅团队 |
| `attachment` | Attachment | 附件 | 仓库里不是笔记的文件，例如图片或 PDF，供笔记显示或链接。 | — | 通用 |
| `author` | Author | 作者 | 属性中写明的笔记撰写人；笔记归谁由所有者表示。 | 署名 | 通用 |
| `automation` | Automation | 自动化 | 某件事发生时自动执行的规则。 | — | 通用 |
| `autonomy` | Autonomy | 自主程度 | Agent 不用先问就可以做到哪一步。 | — | 通用 |
| `avatar` | Avatar | 头像 | 代表一个人或 Agent 的图片或字母。 | — | 通用 |
| `background` | Background | 背景 | 作决策前应当了解的情况；给 Agent 读的材料叫上下文。 | — | 通用 |
| `ballot` | Ballot | 选票 | 一个人在投票中投出的那一票。 | — | 仅团队 |
| `banner` | Banner | 横幅 | 由操作系统在 Obsidian 之外弹出的通知。 | — | 通用 |
| `base` | Base | 数据库 | Obsidian 的 .base 文件，按笔记属性生成表格；Orbit 自己保存的叫记录。 | — | 通用 |
| `belonging` | Belongs to | 归属 | 任务所在的项目和各级父任务，显示为一条路径。 | — | 通用 |
| `binding` | Binding | 绑定 | 仓库里一个文件夹与一个 GitHub 仓库的对应关系。 | — | 通用 |
| `block` | Block | 块 | 笔记中自成一体的一段内容：段落、标题、列表、表格、引用、标注或代码。 | 区块 | 通用 |
| `board` | Board | 看板 | 展示任务、决策、审阅和消息的地方，可以换不同布局。 | 工作台, Workbench | 通用 |
| `body` | Body text | 正文 | 笔记中属性以下的文字。 | — | 通用 |
| `branch` | Branch | 分支 | Git 中与其他历史并行的一条线。 | — | 通用 |
| `bulk-writing` | Bulk-written | 批量写入 | 来自外部、一次在一篇笔记里超过 200 字的修改，例如导入；与写作分开统计。 | — | 通用 |
| `cache` | Cache | 缓存 | 只为更快而留在这台设备上的数据，删掉也不会丢失内容。 | — | 通用 |
| `canvas` | Canvas | 白板 | Obsidian 的 .canvas 文件，在无限平面上摆放卡片；看板里展示任务先后的图叫依赖图。 | 画布, Whiteboard | 通用 |
| `change` | Change | 修改 | 某人对笔记或条目做出的改变。 | 变更, 改动 | 通用 |
| `chart` | Chart | 统计图 | 用柱、线或占比表示数字的图。 | — | 通用 |
| `chat` | Chat | 对话 | 人与 Agent 之间的来往内容，保存下来可以继续；人与人之间叫讨论。 | 会话, 聊天 | 通用 |
| `checkbox` | Checkbox | 复选框 | 可以打勾的方框，在列表里或作为笔记中的一行；有人把这一行转为任务后才是任务。 | — | 通用 |
| `checklist` | Checklist | 清单 | 任务说明里的复选框。 | — | 通用 |
| `citation` | Citation | 文献引用 | 正文中对文献的引用，在笔记或导出文件末尾列出。 | — | 通用 |
| `co-sender` | Co-sender | 共同发送者 | 与作者一同作为消息发送者的其他成员，经本人确认后生效。 | — | 仅团队 |
| `collapse` | Collapse | 收起 | 只显示开头，点一下再展开。 | Fold | 通用 |
| `column` | Column | 列 | 分列布局中竖着的一排卡片，或表格中竖着的一排格子。 | — | 通用 |
| `command` | Command | 命令 | 出现在 Obsidian 命令面板里、可以设快捷键的操作。 | — | 通用 |
| `command-palette` | Command palette | 命令面板 | Obsidian 里输入文字查找命令的地方。 | — | 通用 |
| `comment` | Comment | 评论 | 对一段原文、一篇笔记或一个条目说的话；它不决定什么，这一点与审阅不同。 | — | 通用 |
| `commit` | Commit | 提交 | Git 历史中的一步。 | — | 通用 |
| `comparison-code` | Comparison code | 核对码 | 两台设备上显示相同的一小段代码，供人核对说的是不是同一台设备。 | 设备代码, Device code | 通用 |
| `conclude` | Conclude | 结束投票 | 关闭进行中的投票并记下结果。 | — | 仅团队 |
| `confirm` | Confirm | 确认 | 在做无法撤销的事之前再问一次；同意 Agent 要做的事叫批准。 | — | 通用 |
| `conflict` | Conflict | 冲突 | 两台设备改了同一处，需要有人选择。 | — | 通用 |
| `conflict-copy` | Conflict copy | 冲突副本 | 冲突中的另一份内容，在有人选择之前保存为单独的文件。 | — | 通用 |
| `connection` | Connection | 连接 | Orbit 已登录并能访问 GitHub 或模型服务商。 | — | 通用 |
| `context` | Context | 上下文 | Agent 作答前读到的材料：请求所在的块、笔记、任务和评论。 | — | 通用 |
| `critical-path` | Critical path | 关键路径 | 决定全部完成时间的那条最长的未完成任务链。 | — | 通用 |
| `css-snippet` | CSS snippet | CSS 片段 | Obsidian 的小段样式文件；搜索找到的一段文字叫片段。 | — | 通用 |
| `deadline` | Deadline | 截止时间 | 投票自动结束或请求自动失效的时刻。 | — | 通用 |
| `decision` | Decision | 决策 | 一个问题连同选项、理由和结果；投票是得出结果的一种办法。 | 选择记录 | 通用 |
| `delete` | Delete | 删除 | 删掉笔记或条目：笔记和任务移到回收站，彻底清除前可恢复；决策和评论立即删掉，短时间内可撤销。 | — | 通用 |
| `dependency-graph` | Dependency graph | 依赖图 | 看板的一种布局，从头到尾展示任务以及谁必须在前。 | 关系图 | 通用 |
| `dependent` | Dependent | 后续 | 要等这项任务完成才能开始的事，与前置相对。 | — | 通用 |
| `details` | Details | 详情 | 完整显示并可以修改一个条目的弹窗。 | 对象详情 | 通用 |
| `device` | Device | 设备 | 有一份仓库副本的一台电脑、手机或平板。 | — | 通用 |
| `diagnostics` | Diagnostics | 诊断 | Orbit 发现的自身或记录的问题，以及处理办法。 | — | 通用 |
| `diagram` | Diagram | 示意图 | 由笔记里的文本或仓库结构画出的图，例如 Mermaid 图、热力图或文件夹地图。 | 图表 | 通用 |
| `dialog` | Dialog | 弹窗 | Obsidian 里可以移动、调整大小、点外面就关闭的窗口。 | 对话框 | 通用 |
| `disable` | Disable | 停用 | 让一个模块或一项设置不再起作用；关闭是对弹窗说的。 | — | 通用 |
| `draft` | Draft | 草稿 | 还没有正式发出的内容：正在写的文字、Agent 正往笔记里写的回答，或已保存但尚未开始的记录（例如草稿投票）。 | — | 通用 |
| `due-date` | Due date | 截止日期 | 任务应当完成的日期；过了这天不会自动发生什么。 | — | 通用 |
| `edit-history` | Edit history | 修改记录 | 一篇笔记的全部版本，以及谁在何时改了什么；条目经历的事叫时间线。 | 变更历史, 更改历史 | 通用 |
| `edit-rule` | Edit rule | 编辑规则 | 谁可以修改某个文件夹里的内容。 | Access rule, 访问规则 | 仅团队 |
| `editor` | Editor | 编辑器 | 写字的地方；笔记、弹窗、评论和对话用同一种富文本。 | — | 通用 |
| `embed` | Embed | 嵌入 | 把任务、决策等条目显示在笔记正文里，并随时更新。 | — | 通用 |
| `embedding-model` | Embedding model | 向量模型 | 把片段变成向量、供语义搜索使用的模型。 | 嵌入模型 | 通用 |
| `enable` | Enable | 启用 | 让一个模块或一项设置起作用。 | — | 通用 |
| `estimate` | Estimate | 预计用时 | 估计完成任务要花多久。 | — | 通用 |
| `everyone` | Everyone | 所有人 | 提及或消息一次发给团队空间里的每个人。 | 全体成员 | 仅团队 |
| `excerpt` | Excerpt | 片段 | 搜索找到并交给 Agent 阅读的一段文件内容。 | — | 通用 |
| `expand` | Expand | 展开 | 把收起的内容重新完整显示。 | Unfold | 通用 |
| `export` | Export | 导出 | 把笔记写成独立的文件：PDF、Word 或 Markdown。 | — | 通用 |
| `feature` | Feature | 功能 | 人或 Agent 能做的一件事，在登记表里占一行；一个模块有许多功能。 | — | 通用 |
| `field` | Field | 字段 | 条目的一项信息，例如任务的截止日期，也指修改它的位置；笔记的叫属性。 | — | 通用 |
| `file-explorer` | File explorer | 文件列表 | Obsidian 自带的文件列表，分栏视图把它分成几栏。 | — | 通用 |
| `file-recovery` | File recovery | 文件恢复 | Obsidian 自带的功能，把笔记的快照在这台设备上保留若干天。 | — | 通用 |
| `file-section` | File section | 分区 | 文件在分栏视图里归哪一边：人工区或 Agent 区；显示它的位置叫栏，笔记里的一部分叫章节。 | — | 通用 |
| `file-section-rule` | File section rule | 分区规则 | 决定文件夹或文件归哪个分区；谁可以修改由编辑规则决定。 | — | 通用 |
| `filter` | Filter | 筛选 | 视图或列表不显示哪些内容；Orbit 到哪些文件夹里去找则由范围决定。 | — | 通用 |
| `first-page` | First page | 首页 | 第一次打开 Orbit 时看到的页面。 | — | 通用 |
| `flow` | Flow | 流程 | 一项工作按固定顺序经过的步骤，有些需要批准。 | — | 通用 |
| `folder` | Folder | 文件夹 | 仓库里的文件夹。 | — | 通用 |
| `follow` | Follow | 关注 | 要求得到某个条目的通知，尽管它不归我，也没有提及我。 | — | 通用 |
| `freeze` | Freeze | 冻结 | 把会自动变化的部分变成当前显示的样子，用于导出或审阅。 | — | 通用 |
| `github-check` | GitHub check | GitHub 检查 | GitHub 对拉取请求运行的测试；Orbit 在笔记里找出的问题来自笔记检查。 | — | 通用 |
| `github-label` | GitHub label | GitHub 标签 | GitHub 上议题或拉取请求的标签。 | — | 通用 |
| `github-username` | GitHub username | GitHub 用户名 | GitHub 账号的名字，用于连接 GitHub，在团队空间里也用来认出成员。 | — | 通用 |
| `got-it` | Got it | 知道了 | 主动告知相关人已经看到这条消息的确认；标为已读则只有自己可见。 | — | 仅团队 |
| `graph-view` | Graph view | 关系图谱 | Obsidian 自带的笔记链接图；Orbit 里任务的图叫依赖图。 | — | 通用 |
| `group` | Group | 分组 | 视图里因为某项相同（例如同一个项目）而放在一起的条目。 | — | 通用 |
| `guide` | Guide | 指南 | 介绍 Orbit 的说明。 | — | 通用 |
| `hand-in` | Submit for acceptance | 提交验收 | 表示工作已经做完、可以验收；交给别人接着做叫转交。 | — | 通用 |
| `hand-over` | Hand over | 转交 | 把笔记、任务或请求交给别人，由他接着做。 | 移交, 交接 | 通用 |
| `heading` | Heading | 小标题 | 笔记中引出一个章节的那一行。 | — | 通用 |
| `heatmap` | Heatmap | 热力图 | 用颜色深浅表示多少的日历或网格。 | — | 通用 |
| `hide` | Hide | 隐藏 | 在这里不显示；东西仍在原处。 | — | 通用 |
| `identity` | Identity | 身份 | 在这里做事的是谁：某台设备上的一个人，或这个人的 Agent。 | — | 通用 |
| `inbox` | Inbox | 收件箱 | 与我有关的事的唯一清单：等我处理的待办和相关动态。 | 通知收件箱, 提醒收件箱, 收件与待办, Notification inbox | 通用 |
| `index` | Index | 索引 | Orbit 在这台设备上为快速搜索准备的数据，随时可以重建。 | — | 通用 |
| `interactive-block` | Interactive block | 交互块 | 笔记里可以操作的块，带按钮、输入框、统计图或面板；负责绘制它的程序部分叫组件。 | 智能界面, Intelligence UI | 通用 |
| `interface` | Interface | 界面 | 人在 Orbit 里看到和操作的部分；供程序调用的叫操作。 | — | 通用 |
| `invitation` | Invitation | 邀请 | 让一个人加入团队空间的链接，只能用一次，过期失效。 | — | 通用 |
| `issue` | Issue | 议题 | GitHub 上的 issue；Orbit 自己的工作叫任务。 | — | 通用 |
| `item` | Item | 条目 | Orbit 有记录并能单独打开的东西：任务、决策、审阅、讨论或消息。 | — | 通用 |
| `item-id` | ID | 编号 | 在文字或命令里指明一个条目用的代码。 | 标识 | 通用 |
| `item-link` | Item link | 条目链接 | 正文里点开任务、决策等条目的链接。 | 记录引用 | 通用 |
| `kept-copy` | Kept copy | 保护副本 | 因为权限、保护规则或无法拉取而不能写回原处、由 Orbit 另存成独立文件的内容；冲突副本则是冲突的一方。 | 另存副本 | 通用 |
| `keychain` | Keychain | 钥匙串 | Obsidian 和操作系统存放密钥的地方。 | 密钥库, Key store | 通用 |
| `keyword` | Keyword | 关键词 | 一个时段里至少在三篇笔记中写到的词，不含任何话题都会用到的词。 | — | 通用 |
| `limit` | Limit | 限额 | Agent 或模块最多可以用多少：Token、费用或同时运行的个数。 | — | 通用 |
| `link` | Link | 链接 | 正文里点开笔记或网页的地址；由 Orbit 记录的条目之间的联系叫关联。 | — | 通用 |
| `link-card` | Link card | 链接卡片 | 把链接显示成带标题、图片和要点的卡片。 | — | 通用 |
| `live-backup` | Live backup | 实时备份 | 修改稳定后很快送到 GitHub 保存，设备之间的同步由别的方式负责。 | — | 通用 |
| `live-preview` | Live Preview | 实时预览 | Obsidian 中边写边看到效果的编辑方式。 | — | 通用 |
| `log` | Log | 日志 | 模块和 Agent 工作时由程序写下的经过；不由人修改。 | — | 通用 |
| `loop` | Loop | 循环 | 几项任务互相等待、绕成一圈，Orbit 不允许这样关联。 | — | 通用 |
| `maintainer` | Maintainer | 维护者 | 照看团队空间的成员：共享设置、编辑规则、受保护的文件。 | 管理员, Admin, Administrator | 仅团队 |
| `maintenance` | Maintenance | 维护 | Orbit 为保持记录完好所做的事：清理、重建索引、补做中断的操作。 | 生命周期, Lifecycle | 通用 |
| `margin` | Margin | 页边 | 正文旁边显示评论的位置。 | 边栏 | 通用 |
| `mark-read` | Mark as read | 标为已读 | 表示自己看过了，在自己所有设备上生效，别人不会知道。 | Acknowledge | 通用 |
| `me` | You | 我 | 正在使用这台设备的人在列表和选项里的称呼；句子里对他说话时用“你”。 | — | 通用 |
| `member` | Member | 成员 | 属于团队空间的人；不指 Agent，在个人空间里不出现。 | 队友, 同事, 协作者, Teammate, Collaborator | 仅团队 |
| `member-card` | Member card | 成员名片 | 成员向别人公开的信息，主要是名字和 GitHub 账号，点击名字时打开。 | 成员资料, Member profile | 仅团队 |
| `member-group` | Member group | 小组 | 可以用一个 @ 同时提及的几位成员。 | — | 仅团队 |
| `memory` | Memory | 记忆 | 超出一次对话仍值得记住的事，涉及人、项目和时间，每条有来源。 | — | 通用 |
| `memory-dimension` | Dimension | 维度 | 记忆按什么归类。 | — | 通用 |
| `mention` | Mention | 提及 | 文中用 @ 点名一个人、Agent 或条目；点名 Agent 可以成为请求。 | — | 通用 |
| `message` | Message | 消息 | 人或 Agent 在消息板上写给别人的话；由程序产生的叫通知。 | 留言, Notice | 通用 |
| `message-board` | Message board | 消息板 | 人和 Agent 给某人、几个人或所有人发消息的地方；展示工作的叫看板。 | 留言板 | 通用 |
| `metric` | Metric | 指标 | 统计中的一项数字及其算法，例如按时完成的任务数。 | — | 通用 |
| `migration` | Migration | 迁移 | 把旧版 Orbit 插件的设置、设备密钥和记录一次性转移到单插件中，不丢失内容。 | — | 通用 |
| `model` | Model | 模型 | Agent 用来思考的语言模型。 | — | 通用 |
| `model-provider` | Model provider | 模型服务商 | 运行模型并提供账号的公司或程序。 | — | 通用 |
| `model-token` | Token | Token | 模型计算文字的单位；登录用的那串文字叫访问令牌。 | — | 通用 |
| `module` | Module | 模块 | Orbit 里可以单独开关的一部分，在设置里有自己的一页；Obsidian 安装的整体叫插件。 | — | 通用 |
| `note` | Note | 笔记 | 仓库里的一个 Markdown 文件，不论内容和所有者。 | 文档, Document | 通用 |
| `notification` | Notification | 通知 | 因为发生了某件事，由 Orbit 告诉某个人的一条信息。 | — | 通用 |
| `option` | Option | 选项 | 决策中供人投票选择的一项。 | — | 通用 |
| `orbit` | Orbit in Obsidian | Orbit in Obsidian | 整个插件，简称 Orbit；它的各部分叫模块，没有自己的产品名。 | Orbit Collab, Orbit Identity, Orbit Board, Orbit Sync, Orbit Notify, Orbit Comments, Orbit Decisions, Orbit Projects, Orbit Personal, Orbit 看板, Orbit 同步, Orbit 通知, Orbit 项目, Orbit in Obsidian Personal, Orbit in Obsidian Team | 通用 |
| `orbit-version` | Orbit version | Orbit 版本 | 设备上运行的是哪一版 Orbit；单说版本时指笔记的版本。 | — | 通用 |
| `outcome` | Outcome | 结果 | 投票结束后决策最终得出的结论。 | — | 通用 |
| `outside-agent` | Outside agent | 外部 Agent | 在自己的程序里运行的 Agent，例如 Claude Code 或 Codex。 | Harness | 通用 |
| `outside-writing` | From outside | 外部写入 | 不是在 Obsidian 里亲手输入、也不是通过 Orbit 写入的字，无法确定由谁写下。 | — | 通用 |
| `overdue` | Overdue | 逾期 | 指过了截止日期还没完成的任务。 | — | 通用 |
| `owner` | Owner | 所有者 | 笔记、文件夹或决策归谁：可以修改它，并决定还有谁可以。 | — | 仅团队 |
| `page` | Page | 页面 | PDF 或打印件中的一页，有大小和边距；Markdown 文件叫笔记。 | — | 通用 |
| `page-margin` | Page margin | 边距 | 打印页面四周的空白；正文旁边显示评论的地方叫页边。 | — | 通用 |
| `pane` | Pane | 栏 | 分栏视图中的一栏。 | — | 通用 |
| `panel` | Panel | 面板 | 停靠在 Obsidian 侧边栏里的 Orbit 内容，例如收件箱；浮在笔记上方的叫弹窗，分栏视图里的叫栏。 | — | 通用 |
| `parent-task` | Parent task | 父任务 | 子任务所属的那项任务。 | — | 通用 |
| `participant` | Participant | 参与者 | 一个条目的所有者、负责人、投票人和编辑者的合称。 | — | 仅团队 |
| `passage` | Passage | 原文 | 评论、提及或任务所指的那段笔记文字；它留在笔记里，条目只是指向它。 | — | 通用 |
| `pause` | Pause | 暂停 | 暂时停下同步或后台工作而不结束它，之后可以继续。 | — | 通用 |
| `period` | Period | 时段 | 统计所涵盖的时间；任务多久再次出现叫重复。 | — | 通用 |
| `permission` | Permission | 权限 | 一个人或 Agent 对笔记、文件夹或条目可以做什么。 | — | 通用 |
| `permitted-editor` | Can edit | 编辑者 | 所有者允许修改笔记或条目的人；写字的地方叫编辑器。 | — | 仅团队 |
| `person` | Person | 人 | 在这里做事的人：个人空间里只有我，团队空间里是每位成员；Agent 总是替某个人做事。 | — | 通用 |
| `personal-workspace` | Personal workspace | 个人空间 | 只有自己和自己的 Agent 的工作空间，不出现其他人。 | 个人版, 个人效率版 | 通用 |
| `place` | Place | 位置 | 某样内容在笔记里的所在：章节、块、一行表格或几个字，正文修改后仍能找到；原文指那些文字本身。 | — | 通用 |
| `plugin` | Plugin | 插件 | Obsidian 安装和列出的扩展；整个 Orbit 是一个插件。 | — | 通用 |
| `prerequisite` | Prerequisite | 前置 | 要先完成、任务才能开始的事：任务、决策、审阅或拉取请求；子任务则是任务的一部分。 | Blocked by | 通用 |
| `presence` | Editing presence | 编辑状态 | 此刻谁在另一台设备上或通过 Agent 修改一篇笔记，活跃时提示为「正在编辑」，不会锁定笔记。 | — | 通用 |
| `priority` | Priority | 优先级 | 任务或决策的轻重缓急程度，从无到紧急。 | — | 通用 |
| `private-folder` | Private folder | 私有文件夹 | 从不离开这台设备的文件夹：不同步、不备份、不交给模型。 | — | 通用 |
| `progress` | Progress | 进度 | 一次运行、一个请求或一项工作进行到哪里。 | 进展 | 通用 |
| `project` | Project | 项目 | 服务于同一目标的文件夹、笔记、任务和人。 | 项目工作区, Project workspace | 通用 |
| `project-lead` | Lead | 项目负责人 | 项目的联系人；提出人离开后，由他验收任务。 | — | 仅团队 |
| `prompt` | Prompt | 提示词 | 写给 Agent 或模型、告诉它该做什么的话。 | — | 通用 |
| `property` | Property | 属性 | 笔记开头的一项具名信息，例如作者或标签。 | Frontmatter, Front matter | 通用 |
| `protected-file` | Protected file | 受保护的文件 | 只有维护者可以修改的文件。 | — | 仅团队 |
| `publish` | Publish | 发布 | 把笔记作为议题或拉取请求送到 GitHub；写成独立文件叫导出。 | — | 通用 |
| `pull` | Pull | 拉取 | 把远程 Git 仓库里的提交取到仓库里。 | — | 通用 |
| `pull-request` | Pull request | 拉取请求 | 在 GitHub 上提出的合并修改的申请。 | PR | 通用 |
| `push` | Push | 推送 | 把这台设备上的提交送到 GitHub；告诉人的信息叫通知。 | — | 通用 |
| `quarantine` | Quarantine | 隔离 | 把读不出来的记录或笔记原样留着，在有人查看之前不让它影响别处。 | — | 通用 |
| `quorum` | Quorum | 最低投票人数 | 投票生效所需的最低参与人数。 | — | 仅团队 |
| `quote` | Quote | 引用 | 在正文或回复里重复别人的话。 | — | 通用 |
| `reaction` | Reaction | 回应 | 在评论或消息下用表情作答。 | 表态 | 通用 |
| `reading-view` | Reading view | 阅读视图 | Obsidian 中只读不改的笔记显示方式。 | — | 通用 |
| `ready` | Ready | 可开始 | 指前置都已完成、开始日期已到、可以动手的任务。 | — | 通用 |
| `rearrange` | Rearrange | 重组 | 把内容移到另一篇笔记、按小标题拆分笔记、合并笔记，并可以整个撤回。 | — | 通用 |
| `reason` | Reason | 理由 | 投票、决策、取消或退回任务时说明的原因。 | — | 通用 |
| `recent-search` | Recent search | 最近的搜索 | 这台设备上最近搜过的内容，搜索框空着时列出来。 | — | 通用 |
| `recipient` | Recipient | 收件人 | 消息或请求发给谁。 | — | 通用 |
| `record` | Record | 记录 | Orbit 在笔记之外保存的一条内容，例如任务、评论或选票。 | 协作日志, Journal | 通用 |
| `related` | Related | 相关 | 只表示另一条也值得了解的关联，不必等它完成。 | — | 通用 |
| `relation` | Relation | 关联 | 由 Orbit 记录的两个条目之间，或条目与笔记之间的联系。 | — | 通用 |
| `release` | Release | 版本发布 | 正式放出的 Orbit 或项目新版本；在消息板上说明这次变化的消息叫发布说明。 | — | 通用 |
| `release-note` | Release note | 发布说明 | 在消息板上说明新版本有哪些变化的消息。 | — | 通用 |
| `reminder` | Reminder | 提醒 | 在事先定好的时间到来的通知，例如截止日期之前。 | — | 通用 |
| `remove` | Remove | 移除 | 从列表、字段或关联中拿掉；东西本身还在。 | — | 通用 |
| `reopen` | Reopen | 重新打开 | 把已解决的讨论、已完成的任务或已结束的投票再次打开，以便继续处理。 | — | 通用 |
| `repeat` | Repeat | 重复 | 任务完成后每隔多久自动再次出现。 | 周期, Cycle | 通用 |
| `reply` | Reply | 回复 | 在讨论里用文字作答。 | — | 通用 |
| `report` | Report | 报告 | Agent 说明自己做了什么的一条消息。 | — | 通用 |
| `repository` | Repository | Git 仓库 | Git 保存一个文件夹及其历史的地方，在本机或 GitHub 上；只说“仓库”时指 Obsidian 仓库。 | 代码仓库 | 通用 |
| `request` | Request | 请求 | 人或 Agent 通过 @、消息或任务交给某个 Agent 的事，进度对相关的人可见。 | Work order, 工作单 | 通用 |
| `request-changes` | Request changes | 要求修改 | 对审阅中的笔记的答复：需要先修改。 | — | 通用 |
| `reranking-model` | Reranking model | 重排模型 | 把搜索到的片段重新排出先后的模型。 | 决策模型, Decision model | 通用 |
| `resolve` | Resolve | 解决 | 事情已经说清楚，把讨论关上；以后可以重新打开。 | — | 通用 |
| `restore` | Restore | 恢复 | 把归档或删除的内容，或较早的版本找回来。 | 还原 | 通用 |
| `resume` | Resume | 继续 | 让暂停的事接着进行，例如同步或 Agent 的运行。 | — | 通用 |
| `review` | Review | 审阅 | 请人判断一篇笔记的某个版本是否可以，以及他们的答复。 | 审核, 评审 | 通用 |
| `reviewer` | Reviewer | 审阅人 | 被请来审阅的人。 | 审阅者 | 仅团队 |
| `ribbon` | Ribbon | 功能区 | Obsidian 最左侧竖排的一列图标。 | — | 通用 |
| `run` | Run | 运行 | Agent 从开始到结束的一次工作，包括步骤、用量和结果。 | — | 通用 |
| `saved-search` | Saved search | 已保存的搜索 | 取了名字、可以再次打开的搜索。 | — | 通用 |
| `saved-view` | View | 视图 | 看板的一种看法，包括布局、筛选和排序，可以保存和共享。 | — | 通用 |
| `scope` | Scope | 范围 | Orbit 在哪些文件夹里查找任务、提及和审阅；隐藏、私有和归档的文件夹从不读取。 | — | 通用 |
| `search` | Search | 搜索 | 按文字、链接和时间查找笔记与条目。 | 检索 | 通用 |
| `secret` | Secret | 密钥 | 用来取得访问权的保密文字，只存在钥匙串里：访问令牌、API 密钥或密码。 | 凭据, 凭证, Credential | 通用 |
| `section` | Section | 章节 | 一个标题连同它下面的全部块，到下一个同级标题为止。 | — | 通用 |
| `semantic-search` | Semantic search | 语义搜索 | 用词不同但意思相同时也能找到。 | — | 通用 |
| `send-back` | Send back | 退回 | 验收人认为还有欠缺，任务回到进行中。 | — | 通用 |
| `sentence` | Sentence | 句子 | 笔记里的一句话，是 @ 引用能指向的最小文字单位。 | — | 通用 |
| `settings` | Settings | 设置 | 决定 Orbit 如何工作的地方，每个模块一页；个人空间里只有个人设置和本机设置，团队空间里还有团队设置。 | 偏好, Preference | 通用 |
| `settings-page` | Settings page | 设置页 | 设置里属于一个模块的那一页。 | — | 通用 |
| `sidebar` | Sidebar | 侧边栏 | Obsidian 左右两侧放面板的地方。 | 侧栏 | 通用 |
| `signing-key` | Signing key | 签名密钥 | 设备用来给发出的内容签名的密钥，别人据此核对是谁写的。 | — | 通用 |
| `skill` | Skill | 技能 | 教 Agent 用工具完成一类工作的说明。 | — | 通用 |
| `snapshot` | Snapshot | 快照 | Obsidian 的文件恢复在这台设备上保存的笔记内容；在修改记录里就是一个版本。 | — | 通用 |
| `snooze` | Snooze | 稍后提醒 | 把待办或通知收起，到选定的时间再出现；截止日期不变。 | — | 通用 |
| `sort-order` | Sort order | 排序 | 视图按什么排列条目：某个字段，或由人手动排。 | — | 通用 |
| `source` | Source | 来源 | 一条记忆、引用或记录出自哪里。 | — | 通用 |
| `split-view` | Split view | 分栏视图 | 把文件列表分成几栏，Agent 的文件单独放。 | 分栏导航, 分屏 | 通用 |
| `start-date` | Start date | 开始日期 | 从哪天起可以做这项任务。 | — | 通用 |
| `statistics` | Statistics | 统计 | 本工作空间写作、任务、审阅和 Agent 工作的数字；发给 Orbit 开发者的叫使用数据。 | — | 通用 |
| `status` | Status | 状态 | 条目所处的阶段，从固定的几个词里取一个。 | — | 通用 |
| `status-bar` | Status bar | 状态栏 | Obsidian 右下角的一行信息。 | — | 通用 |
| `strip` | Strip | 窄条 | 看板上折叠为名称和数量的窄列，仍可直接拖入卡片。 | — | 通用 |
| `subscription` | Subscription | 订阅 | 在模型服务商处购买的套餐，登录后代替 API 密钥使用。 | — | 通用 |
| `subtask` | Subtask | 子任务 | 属于另一项任务一部分的任务。 | — | 通用 |
| `suggestion` | Suggestion | 建议 | 人或 Agent 提出的对笔记的修改；有人采纳之前，正文保持原样。 | — | 通用 |
| `swarm` | Swarm | Swarm | 多人多 Agent 协作的功能模块，区别于单人对话。 | Agent 小队 | 通用 |
| `swimlane` | Swimlane | 泳道 | 横跨所有列、放同一分组卡片的一条。 | — | 通用 |
| `sync` | Sync | 同步 | 让所有设备上的文件保持一致。 | — | 通用 |
| `tab` | Tab | 标签页 | Obsidian 主区域里打开的一页：笔记、看板或搜索。 | — | 通用 |
| `table-of-contents` | Table of contents | 目录 | 导出文件开头或 PDF 旁边的标题清单。 | — | 通用 |
| `tag` | Tag | 标签 | 为了查找和归类而给笔记或任务加上的词。 | — | 通用 |
| `task` | Task | 任务 | 一项有状态、负责人和日期的工作。 | — | 通用 |
| `task-status` | Task status | 任务状态 | 任务的状态，共六种。 | — | 通用 |
| `team` | Team | 团队 | 团队空间里的成员合在一起；其中几位组成小组。 | — | 仅团队 |
| `team-workspace` | Team workspace | 团队空间 | 由多人共用的工作空间，每个人有自己的设备和 Agent。 | 团队版, 协作版, 团队协作版 | 通用 |
| `telemetry` | Usage data | 使用数据 | Orbit 自动发给开发者的错误和使用次数汇总，不含任何内容，一个开关就能停用。 | 埋点, 使用统计, Telemetry | 通用 |
| `template` | Template | 模板 | 用来起步的现成笔记或一组任务。 | — | 通用 |
| `text-width` | Text width | 正文宽度 | 笔记正文在页面上占的宽度。 | — | 通用 |
| `theme` | Theme | 主题 | Orbit 的浅色或深色外观，可以是 Orbit 自己的主题，也可以跟随 Obsidian 的主题。 | — | 通用 |
| `thinking-level` | Thinking level | 思考档位 | 模型作答前思考多少；可选档位由所用模型提供，档位越高越好，也越慢。 | — | 通用 |
| `this-device` | This device | 这台设备 | 正在使用的这台设备；地方不够时写“本机”。 | 本设备, 此设备 | 通用 |
| `thread` | Thread | 讨论 | 一条评论连同全部回复，作为整体标为已解决或重新打开。 | 评论串, 讨论串, Discussion, Conversation | 通用 |
| `tidy` | Tidy up | 整理 | 按工作空间的方案统一笔记属性，事先可以预览，事后可以撤销。 | 规范, Normalize | 通用 |
| `tie` | Tie | 平票 | 最高票选项票数相同的投票结果，由平票拍板人决定。 | — | 仅团队 |
| `tie-breaker` | Tie-breaker | 平票拍板人 | 投票打平时作决定的人。 | 拍板成员 | 仅团队 |
| `timeline` | Timeline | 时间线 | 一个条目从开始到现在经历的事：修改、评论和投票按顺序排列；笔记的叫修改记录。 | — | 通用 |
| `title` | Title | 标题 | 笔记或条目的名称。 | — | 通用 |
| `to-do` | To-do | 待办 | 收件箱里等我处理的一条，处理完就消失；任务则是独立存在的一项工作。 | — | 通用 |
| `tool` | Tool | 工具 | Agent 工作时可以使用的 Orbit 操作或外部能力。 | — | 通用 |
| `toolbar` | Toolbar | 工具栏 | 视图或编辑器顶部的一排控件，例如筛选、排序和视图操作。 | — | 通用 |
| `topic` | Topic | 话题 | 消息板上同一件事的一组消息。 | — | 通用 |
| `tour` | Tour | 导览 | 一步步带人认识界面。 | — | 通用 |
| `transport` | Sync method | 同步方式 | 由什么把文件送到各台设备。 | — | 通用 |
| `trash` | Trash | 回收站 | 删除的内容在彻底消失前所在的地方。 | — | 通用 |
| `trusted-device` | Trusted device | 受信任的设备 | 由维护者或本人另一台受信任的设备确认过归谁的设备。 | — | 通用 |
| `ui-card` | Card | 卡片 | 承载一条条目或预览的卡片容器，例如看板上的任务、决策、收件箱条目或链接卡片。 | — | 通用 |
| `undo` | Undo | 撤销 | 收回自己刚做的操作。 | — | 通用 |
| `unified-view` | Unified view | 统一视图 | 文件列表显示为一棵树，不分栏；分栏视图则分成几栏。 | — | 通用 |
| `usage` | Usage | 用量 | 模型用掉的 Token 和费用。 | — | 通用 |
| `vault` | Vault | 仓库 | Obsidian 打开的那个文件夹，包括里面所有笔记和文件；保存 Git 历史的叫 Git 仓库。 | 库, 知识库 | 通用 |
| `vault-root` | Vault root | 仓库根目录 | 仓库的最上层，不在任何文件夹里。 | — | 通用 |
| `verdict` | Verdict | 审阅意见 | 审阅人的答复：通过或要求修改，并说明理由。 | — | 仅团队 |
| `version` | Version | 版本 | 某次修改之后的笔记，可以比较和恢复。 | — | 通用 |
| `view-layout` | View layout | 视图布局 | 视图如何排列条目。 | — | 通用 |
| `vote` | Vote | 投票 | 由大家在截止时间前投出选票来决定。 | — | 仅团队 |
| `voter` | Voter | 投票人 | 可以在一次投票中投票的人。 | 可投票成员 | 仅团队 |
| `waiting` | Waiting | 等待 | 指前置还没完成的任务；由 Orbit 算出，不由人设置，状态不变。 | 受阻 | 通用 |
| `waits-for-you` | Waits for you | 等你处理 | 等待你回复、回答或批准的消息和请求列表，按等待时间从长到短排列。 | — | 通用 |
| `wake` | Wake | 唤醒 | 因为收到请求，在对方设备上启动他的 Agent。 | 激活 | 通用 |
| `wake-rule` | Wake rule | 唤醒规则 | 所有者设定的规则，决定哪些成员可以唤醒他的 Agent、可以为对方修改什么、每天多少次以及在什么时段。 | — | 仅团队 |
| `widget` | Widget | 小组件 | 统计页上的一块。 | — | 通用 |
| `window-layout` | Window layout | 窗口布局 | 打开哪些标签页和面板、各在什么位置；视图的布局排列的是条目。 | — | 通用 |
| `withdraw` | Withdraw | 撤回 | 收回已经交给别人的东西：消息、选票、回应或请求。 | — | 通用 |
| `word-document` | Word document | Word 文档 | 导出得到的 .docx 文件。 | — | 通用 |
| `workspace` | Workspace | 工作空间 | Orbit 眼中的整个仓库，连同它的设置和记录；分为个人空间和团队空间。 | 工作区 | 通用 |
| `worktree` | Worktree | 工作树 | 本机上显示同一个 Git 仓库另一条分支的第二个文件夹。 | — | 通用 |
| `you-wait-for` | You wait for | 你在等 | 你或你的 Agent 发出后尚未结束的请求和消息列表。 | — | 通用 |

## 内部术语

| 标识 | 英文 | 中文 | 含义 | 避免使用 | 范围 |
| --- | --- | --- | --- | --- | --- |
| `anchor` | Anchor | 锚点 | 评论为重新找到原文而保存的位置和文字；界面只说原文是否找到，不出现这个词。 | — | 通用 |
| `chip` | Chip | 信息片 | 写着数字、层级（例如“团队”）或类别的小标记；标签是笔记或任务的。 | — | 通用 |
| `collection` | Collection | 记录集 | 同一种记录的全部，格式相同，由一个模块负责。 | — | 通用 |
| `complaint` | Complaint | 遇到的问题 | 用户说的哪里不对，例如链接卡片没有出现；设置里会给出办法。 | — | 通用 |
| `component` | Component | 组件 | 负责绘制某类块的程序部分；界面上说交互块或小组件。 | — | 通用 |
| `composer` | Composer | 撰写框 | 讨论或对话末尾用来撰写和发送的输入框。 | — | 通用 |
| `contribution` | Contribution | 贡献项 | 一个模块加到内核或其他模块所提供位置上的东西，例如命令、面板或设置页。 | — | 通用 |
| `delivery` | Delivery | 投递 | 把请求或消息送到收件人的设备；界面上只说送到了哪一步。 | — | 通用 |
| `editable-word` | Editable word | 可改词 | 句子里显示某个值并可就地修改的词。 | — | 通用 |
| `event` | Event | 事件 | 已经保存下来的事实，告知每个需要知道的模块一次；操作是要求做某事，事件说明它已经发生。 | — | 通用 |
| `file-key` | File key | 文件编号 | Orbit 在改名、移动和复制之后仍能认出一个文件所用的代码，不写进笔记。 | — | 通用 |
| `job` | Job | 后台工作 | 模块在没有人等待时做的事，由调度启动；任务是人和 Agent 的工作。 | 后台任务 | 通用 |
| `kernel` | Kernel | 内核 | 每个模块所依靠的最小部分：模块的启停、操作、事件、调度和存储。 | — | 通用 |
| `operation` | Operation | 操作 | 一次声明好的动作，有输入、权限和结果；按钮、命令行和 Agent 用的是同一个。 | — | 通用 |
| `patch` | Patch | 补丁 | 对一篇笔记的几处修改，要么一起写入，要么都不写入；界面上只说修改。 | — | 通用 |
| `popover` | Popover | 浮卡 | 在点击处出现的小浮层，放少量控件或预览；完整的条目在弹窗里打开。 | — | 通用 |
| `rail-page` | Rail page | 导航页 | 左侧列出各部分的大页面，例如设置。 | — | 通用 |
| `receipt` | Receipt | 回执 | 请求或消息到达对方设备的证明；界面上只说请求的进度。 | — | 通用 |
| `sentence-pattern` | Sentence pattern | 句式 | 每种语言各写一句、留出可改词和数值空位的模板文字。 | — | 通用 |
| `store` | Store | 存储 | 负责保存全部记录的程序部分；界面上只说记录。 | — | 通用 |
| `toast` | Toast | 短提示 | 在角落里说明刚才发生了什么、随后自行消失的一行字；会留下来的叫通知。 | — | 通用 |
| `tooltip` | Tooltip | 悬停提示 | 鼠标停在某处时出现的一两行说明。 | — | 通用 |
| `turn` | Turn | 发言 | 和 Agent 的对话里的一次提问或一次回答。 | — | 通用 |
| `unfolding-action` | Unfolding action | 展开操作 | 平时只有图标、指到时展开文字的操作；弹窗里唯一的主要操作始终显示文字，叫按钮。 | — | 通用 |
