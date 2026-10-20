# Orbit 协作核心

[English](README.md) | 简体中文

为**独立的 Obsidian 桌面插件**提供共享协议、Markdown 工作区服务、可重复构建、本地 Agent CLI 与离线检查。本目录不能作为插件安装。**Identity、Board、Decisions 0.0.2 及初始 Comments／Notify 0.0.1 均尚未发布；请将所有已安装的 Orbit 插件与当前 Identity 构建同时更新。** 协议 API 版本 1 与插件版本不同。

| 插件 | 职责 |
| --- | --- |
| [Orbit Identity](../orbit-identity/README.zh-CN.md) | Git noreply 操作者、自动自行加入、别名、成员及 `@all` 提及高亮、受管理成员文件夹、人员控件、安全署名、文档优先级／权限、日志／工作区服务、评论服务槽位及设备本地提醒。 |
| [Orbit Board](../orbit-board/README.zh-CN.md) | 随宽度切换的任务分列／列表及子任务、成员进度、原生 Markdown 任务、提及行、决策列表、Posts、行内讨论、历史、Canvas 快照与可选 Bases 视图。 |
| [Orbit Decisions](../orbit-decisions/README.zh-CN.md) | Markdown／斜杠入口、草案提案、透明选票／Other、所有者明确结论与经审阅的任务应用。 |
| [Orbit Comments](../orbit-comments/README.zh-CN.md) | 评论服务及全部讨论线程；以正文旁的页边便签和侧栏目录提供 Markdown 文档／选区讨论，以及选区操作、成员色下划线、赞同／不赞同、本人解决／重开及共享 Board Posts。 |
| [Orbit Notify](../orbit-notify/README.zh-CN.md) | 只读的 Git 动态、pi-notify 的 macOS／Windows 原生横幅适配器、分“动态”和“待处理”两部分的通知收件箱、Agent 审阅请求、合并、延后与设备本地投递去重。 |

## 设计与参考

设计借鉴公开文档中的交互模式，不复制专有代码、品牌或素材，**不声称完整复现 Linear／Notion**。

| 官方参考 | 本实现的借鉴 |
| --- | --- |
| [Linear 任务属性](https://linear.app/docs/issue-property) | 区分创建者和负责人；状态、优先级、标签及截止日期。 |
| [Linear 筛选](https://linear.app/docs/filters) | AND 组合成员／属性筛选及 My tasks。 |
| [Linear 自定义视图](https://linear.app/docs/custom-views) | 所有者可编辑的共享筛选／分组／排序，含符号值 `@me`。 |
| [Linear 个人资料](https://linear.app/docs/profile) | 一致的人员控件；可编辑 Git 元数据弱于认证账号。 |
| [Notion 看板](https://www.notion.com/help/boards) | 宽窗格显示状态／负责人分列，窄窗格显示可折叠列表，并支持显式移动。 |
| [Notion 数据库属性](https://www.notion.com/help/database-properties) | 原生任务笔记及 Bases 中类型化的人员／选项／日期／关系字段。 |
| [Notion 评论与提及](https://www.notion.com/help/comments-mentions-and-reminders) | 具名讨论、本人评论编辑、提及候选项和本地应用内提醒；不意味着支持推送／邮件或离线远程投递。 |
| [Notion 点赞工作流](https://www.notion.com/help/guides/create-and-use-an-upvote-formula-for-team-decisions) | 按人员透明计数；使用专用选票协议，不声称 Notion 原生拥有此协议。 |
| [JSON Canvas 1.0 规范（英文）](https://jsoncanvas.org/spec/1.0/) | 新 `.canvas` 文件中的原生 Markdown 文件卡片、快照说明／分组及已纳入项之间的依赖边，不使用未公开的 Canvas API。 |

界面默认使用**简体中文**，可在 Identity 的设备本地语言设置中切换为 **English**。所有界面文字和错误消息（包括扫描器、日志、评论协议及 Canvas 错误）在 [`locales/`](locales/) 中都有中文条目；源码标识符和已保存用户文字不随语言变化。界面使用 Obsidian 主题变量、原生控件和本地圆形首字母标识，每位成员在所有插件中颜色一致，不获取远程头像。评论输入框使用 Obsidian 自带的嵌入式 Markdown 编辑器（实时预览模式），回退方案是文本框加实时预览；其他行内字段（如任务说明）是普通文本框，完整编辑请使用来源笔记。渲染内容不作为原始 HTML 执行，链接和嵌入由宿主渲染器处理。日常和后台事件绝不弹出 Notice：明确操作的错误显示在视图、对话框或行内，只有没有打开的视图可以显示错误时才保留 Notice。拖动有键盘替代方式；Board 高级字段折叠。选择选票只暂存输入，明确保存才写入。视图保持打开时，普通刷新应保留未保存输入。

### 一个服务，轻量适配器

Identity 实例化运行中的日志、工作区服务和本地 **ReminderService**，并提供评论服务槽位，由 Orbit Comments 以其 `CommentsService` 填充。使用方每次操作重新获取 `app.plugins.plugins["orbit-identity"]?.api` 并要求 API v1，不能跨重载缓存提供者或另建存储。Board 与 Decisions 可分别启用，但协作数据都依赖 Identity，讨论线程依赖 Orbit Comments。它们的版本化 API 提供导航及显式操作；仅建立链接不会结束决策或改变任务状态。

[CONTRACT.md（英文）](CONTRACT.md) 是字段、API 与 JSON 请求的权威参考。[build.mjs](build.mjs) 将所需共享模块嵌入每个插件的 `main.js`。配套技术文档保持英文。

| 共享模块 | 职责 |
| --- | --- |
| `core.js` | 日志、身份及记录规则。 |
| `markdown.js`、`workspace.js`、`personal-tasks.js` | 结构化 Markdown 扫描器、工作区服务及成员任务文档。 |
| `identity-extension.js`、`member-folders.js`、`people.js`、`person-style.js` | 提及高亮、受管理成员文件夹、人员控件及共享成员颜色。 |
| `permissions.js`、`document-metadata.js` | 记录与文档的优先级、权限及署名规则。 |
| `comments.js`、`comment-*.js`、`discussion.js`、`live-editor.js` | 评论协议、锚点、范围、回应、行内讨论线程及实时预览输入框。`CommentsService` 和讨论界面只打包进 Orbit Comments；`comment-anchor.js` 中的锚点规则由所有构建共用。 |
| `reminders.js`、`notifications.js`、`native-notification.js` | 本地提醒（稳定 ID、类别、Agent 页面审阅）及 Notify 投递状态（schema 2：回执、合并时间、Git 读取位置和收件箱）；`native-notification.js` 由 pi-notify 生成。 |
| `git-history.js`、`activity.js` | Orbit Notify 动态背后的只读 Git 历史读取器和动态分类器；只打包进 Orbit Notify。 |
| `canvas.js`、`bases-view.js` | Canvas 快照及可选 Bases 视图。 |
| `i18n.js`、`locales/` | 以英文文字为键、默认中文的界面词典。 |
| `agent.mjs`、`build.mjs` | 本地 Agent CLI 桥接及构建器。 |

## 身份、作者与名册

桌面 Git 读取器使用参数数组而非 shell，要求笔记库是 Git 仓库根目录。只接受 GitHub noreply `user.email`（`login@users.noreply.github.com` 或 `123456+login@users.noreply.github.com`），规范化登录名，且没有手动操作者覆盖。如果本人卡片缺失，Identity 自动用当前操作者的登录名标签登记本人，因此启用且身份有效时可能写入共享数据。

成员标签作为别名，只在无歧义时解析；`@login`、唯一 `@alias` 及 `@{alias with spaces}` 保持稳定登录名署名。`@all`、`@所有人` 和 `@everyone`（也包括 `@{all}`）提及名册中的所有成员，绝不视为登录名或别名；这些词作为别名被保留。可选的共享 `rosterSource` **只读取 Markdown 表格第一列中反引号括起的有效登录名**。不读取角色，也不创建其他人的自行加入事件。仅来自名册的建议与真实自行登记的卡片仍可区分。成员选择器修改选中的作者／负责人／参与者，不改变本地操作者。自我登记不是任命、权限列表或认证。

**`Author` 是规范的 GitHub 贡献者列表**，支持多个登录名。显式 **`Author: []`** 表示没有署名贡献者，阻止自动用操作者署名或旧字段回退。**`orbit_owner` 表示独立、明确的所有权**，贡献者不会因列入列表而获得所有者权限。旧标量 `orbit_author` 仅在 `Author` 缺失时作为兼容读取回退；还须缺少 `orbit_owner` 才提供旧所有权。`document.author` **追加**选中的已登记成员并去重，**绝不替换**已有贡献者或转移所有权。显式规范化编辑保留有依据的旧所有权；扫描不批量迁移作者。

原生新笔记署名默认开启，但要求**捕获的 `Vault.create` 意图**、允许且未被 Git 跟踪的路径、有效操作者，以及没有已有的 `Author`、`author`、`orbit_author`、`authors` 属性（包括空值）。符合条件的新人工笔记及显式人工创建命令使用 `Author: [<actor>]`、明确的 `orbit_owner` 和缺失的本地日历 `added`／`updated` 日期，**不添加人员标签**。不会普遍依据文件系统创建事件署名，也不在启动时补填。Git／导入／已有／离线文档不会被重新署名为观察者。使用 `Vault.create` 的本地插件／导入器会被视作本地创建者，应保留原件及原作者；本地创建意图不是人工创作证明。

**Agent `document.create` 是可靠的显式创建入口，但默认使用 `Author: []`。** 操作者只是审计 actor，不是推断出的贡献者或所有者。适用时在 `content` frontmatter 中提供有依据的贡献者及所有权。明确的规范值（包括空贡献者列表）优先；仅在允许回退时规范化旧输入。添加缺失日期，缺省 `origin` 为 `agent`，不生成人员标签。未知历史作者保持未知。

捕获的创建意图绑定**实际创建的 `TFile` 和创建时的操作者**。只有同一文件重命名到允许路径时才转移意图，删除／替换时清除。署名会重新检查文件和捕获的操作者；外部导入不能只因复用路径而继承意图。公开的 `api.refresh({ identity: true })` 会转发选项，调用方可要求在刷新日志之外重新读取 Git 身份。

Identity 自动管理 `团队/成员与分工/<alias> (@<login>)/` 及 `团队/进展汇报/周报/<alias> (@<login>)/` 成员／周报文件夹，并无需用户操作地创建两个受管理成员文件：`个人看板.md` 链接页和空的 `任务与待办.md`。它们是 Orbit 管理的看板数据（`orbit_kind: personal-board`／`personal-tasks`、`Author: []`、一行中性的“由 Orbit 自动维护”提示），不是 Agent 撰写的正文：不带 `origin: agent` 或 Agent 横幅，新笔记署名也不会改动它们。如果共享范围、Identity 本地排除或 Obsidian 的“已排除的文件”覆盖了它们，状态栏会说明原因，而不是静默失败。新任务使用成员专用的 `任务与待办.md`。别名变化只通过 **`app.fileManager.renameFile`** 重命名能证明受管理所有权的文件夹；要求启用内部链接更新，并检查同名冲突／所有权／路径／操作者，保护受影响的已打开或未保存笔记。不接管或覆盖已有手写文件夹、受保护路径或符号链接。中断后保留文件夹标记及 `Agent/collaboration/member-folders/` 映射，不保证多文件夹事务。详见 [Identity 保护规则](../orbit-identity/README.zh-CN.md#受管理成员文件夹)。

## 确定性的 Markdown 工作区

监控文件夹扫描器使用 Markdown 语法和固定规则，**不是模型／AI 推理**。共享 `Agent/collaboration/settings.json` 默认值：

| 字段 | 默认值 |
| --- | --- |
| `version` | `1` |
| `watchedFolders` | `[""]`，新范围包含整个笔记库中安全的 Markdown |
| `excludedFolders` | `["templates", "attachments", "tools", "memory", "guides", "materials", "collaboration", "Agent/templates", "Agent/attachments"]` |
| `rosterSource` | `""`，关闭 |
| 固定扫描限制 | `maxFiles: 5000`、`maxFileBytes: 1048576` |

这些默认值只在不存在 `settings.json` 时使用。已有显式配置保持不变，升级不会静默扩大或缩小范围。文件夹条目是笔记库相对前缀，不是通配符；Board 文件夹控件编辑共享包含／排除列表。受管理成员任务文档及早期 `Agent/collaboration/tasks/` 笔记独立于监控文件夹被纳入，其他协作数据不作为任务输入扫描。**受保护路径、Identity 本地排除及 Obsidian 可用的排除 API 仍适用。** 隐藏段、不安全路径及私有／归档名称（`private`、`archive`、`archives`、`archived`、`私有`、`私人`、`归档`，不区分大小写）被阻止。排除设置无效或来源不安全／有冲突时停止操作，而不是扩大范围。物理路径别名不能绕过受保护的来源文件夹，也不能越出笔记库根目录。无效的共享范围在修复并成功重新验证前持续阻止操作；后续扫描／刷新不会静默清除故障或恢复更宽的默认范围。被移除的共享设置须恢复并审阅。

**归档内容在所有地方都视为不存在。** 含 `Archive` 路径段的路径，或被 Obsidian“已排除的文件”覆盖的路径（`metadataCache.isUserIgnored`，例如 TeamHub 的 `Archive/`），不会进入扫描、查询、候选、计数、提及补全、评论、讨论、讨论页、提醒、通知或 Canvas 导出。归档笔记里的决策块只显示一条不可操作的提示。来源移入归档后，其记录立即移出索引，历史只记录一条精简的 `moved-to-archive` 观察（仅含记录 ID）；这些来源上的讨论不再显示，日志条目保留不变。`includeArchived` 只显示带 `orbit_archived` 标记的记录。这项保护是内置的，不要把 `Archive` 加入 `excludedFolders`。Split Explorer 可能列出的隐藏（点开头）路径会被扫描器、成员文件夹和所有笔记库事件处理忽略。

- 已有待办保留在原 Markdown 中。结构化标题、嵌套列表、显式提及／唯一别名及 `#decision`、`#decision-needed`、`#决策`、`#待决策` 请求提供候选项上下文。代码／注释／链接及类似邮箱的文本不是指派。**显式提升提及会创建独立任务，绝不改写来源**，包括来源锚点和复选框状态。
- 提及的归属按结构确定：标题上的 @提及覆盖整个章节，列表项上的覆盖其子列表，段落、标注块首行或整篇文档上的覆盖该块。只是继承提及的子块不再重复列出；其中的待办仍是独立任务，嵌套在该块之下。记录包含 `source.structure`、`source.headings` 标题路径、`childIds` 及跨文件统计的已完成／总数 `progress`。文档的 `orbit_priority` 会被继承，Tasks 优先级表情（🔺 ⏫ 🔼 🔽 ⏬）设置待办的优先级。
- 新 Board／Agent 任务是 `团队/成员与分工/<alias> (@<login>)/任务与待办.md` 中按状态分节的稳定 ID 受管理块；状态变化会把任务块移到对应标题下。每项任务下有一行易读信息，显示父任务、负责人、优先级、截止日期及回到所接受提及的文档和标题的链接；任务评论以 `@login · 时间：内容` 列表项投影在 `评论：` 下，回复缩进。生成的标签使用中文，投影时间在所有设备上都使用团队时间（UTC+08:00）。接受提及时，如果接受者是负责人，任务记入其本人文档；未分配的子任务存放在父任务所在的任务文档中。带分隔标记的元数据／内容及主锚点保护无关手写正文；格式错误或有歧义时停止写入。早期 `Agent/collaboration/tasks/<uuid>.md` 笔记仍支持 frontmatter／Bases，要求主复选框的 **`^orbit-<uuid>` 与 `orbit_id`** 匹配。两种格式都不能拿无关复选框代替。
- 整篇笔记作为任务须显式设置 **`orbit_kind: document-task`**。`orbit_assignees`、`orbit_status`、`orbit_due`、`orbit_decision` 将指派、执行状态、截止日期及决策链接保存在 frontmatter。未显式加入时，指派／审阅可产生候选项，不会静默接受为执行任务。文档任务编辑保留正文及编辑审阅标记 **`status: review`**；缺省执行状态为 `backlog`，审阅、正文或决策链接均不推断执行状态或结果。无需主复选框。参阅 [Board 示例](../orbit-board/README.zh-CN.md#文档任务)。
- 行内待办支持标题／状态／人员编辑；高级字段属于受管理任务笔记、显式加入的文档任务或旧日志任务。受保护的 `document.update` 要求当前完整 `expectedHash`；普通文档可更新指派／优先级／决策链接／权限元数据，但执行状态／截止日期编辑须显式加入文档任务。工作流更新保留 `Author`（包括 `[]`）；操作者只作审计记录，不追加为贡献者。显式追加贡献者使用 `document.author`。受管理复选框／状态协调依据已观察到的变化，不猜测初始不一致的胜出值。
- 源编辑检查**完整文档哈希**和选定块。持久任务／提及评论或决策链接（不包括独立文档评论）写入前先固定持久 ID，使用块锚点或整篇文档的 `orbit_document_id`；这是有意的源编辑，不是整体转换，也不随意改选另一个相同段落。
- 源写入在 **`Vault.process` 回调内**重新检查实际 `TFile`、路径／当前路径查找结果、当前范围及捕获的操作者。来源移动、被替换或新被排除，范围无效或操作者变化时停止写入。重复的未固定 ID 不会与已固定的同类项冲突，包括该项移动或文字改变的情况。
- 行内完成在可用时使用 **Tasks 7.2+ `apiV1.executeToggleTaskDoneCommand`**，由 Tasks 处理重复规则。缺少重复任务 API 时阻止完成重复任务，不做近似实现。Orbit 没有独立重复任务引擎，也绝不猜测缺失日期；截止提醒不会为工作排期。Board／Bases 阻止完成重复任务笔记；请使用行内 Tasks 待办，不复制受管理笔记的身份。
- `Agent/collaboration/tasks.base` 提供标准任务笔记表格，以及可选、**通过功能检测启用的原生 Bases 自定义视图**。标准 Bases 行是**笔记，不是每个受管理任务块或复选框**；成员文档内的多项任务请使用 Board。自定义视图最多显示 500 篇匹配任务笔记；普通 Board 不需要 Bases。

Board 在约 880 px 及以上宽度的窗格中将四个主要状态（**待处理／进行中／待验收／已完成**）并排显示为分列，较窄时显示为上下排列的可折叠列表；**待规划／已取消**默认折叠，不计入进度。子任务缩进显示在父任务下，并显示已完成／总数进度。**Tasks / Mentions & requests / Decisions / Posts** 分别提供任务卡片、按文档分组的提及行、未关闭／已关闭决策列表及按类型分组的讨论主题；每个页签各自保留成员筛选。讨论直接在每张卡片下方行内展开并嵌套回复，草稿由内存 Map 持有，共用评论日志而不另建存储。受管理 Markdown 评论投影是派生内容，每次日志刷新时按任务更新；手动修改后须审阅才能替换。这些是本地索引数据的视图，不是实时在线状态或仓库 ACL。Identity 另行根据这些数据生成本地提醒；视图不提供远程投递。

## 文档与选区评论

[Orbit Comments](../orbit-comments/README.zh-CN.md) 拥有 `CommentsService` 及全部讨论界面：正文旁页边中的便签（实时预览、源码模式和阅读视图）、右侧栏 ItemView、文档／来源节气泡，以及 Board 和 Decisions 通过其 API 显示的行内讨论。未启用时，Identity 的 `api.comments` 为 `null`，Board 和 Decisions 不显示评论控件。Board Posts 将文档、任务、提及／请求和决策讨论（包括主题缺失项）汇集到任务、提及、决策和文档分区，支持成员／文字筛选及来源／评论视图导航。每个 Posts 主题包含类型、标题路径、作者、被提及成员、评论数、最近活动、最新评论及与所选成员的关联。全部复用 `renderDiscussion` 和**同一个评论日志**。只有评论作者可编辑／删除，只有根评论作者可解决／重开。已解决线程保留历史，重开前拒绝新回复。

Identity 以 `api.comments` 提供已注册的服务，包括 query/capture/add/edit/resolve/reattach/open，并显式检查评论／主题／父评论／来源版本。工作区使用**已有共享范围**自动索引所有允许的 Markdown 元数据，包括普通正文：新范围默认覆盖安全笔记库，绝不静默扩大已有配置。文档评论不固定或改写任意源 Markdown。根快照保存完整来源／文本哈希、UTF-16 范围、引用及上下文；漂移后只在文字及上下文唯一且完全匹配时关联，否则标为脱离／有歧义。不可变线程 ID 在会话内跟随同一文件的重命名。重载后或在另一设备上，讨论绑定到带其唯一既有文档 ID 的页面，否则绑定到捕获路径上的页面，即使该页面此后已修改；范围仍只关联到唯一、完全相同的引用及上下文。本设备未观察到的重命名可能要求本人明确重新关联，不做模糊猜测。完整字段见[使用方协议（英文）](CONTRACT.md#document-comments-and-consumer-api)。

讨论在行内展开：直接位于每张 Board 或决策卡片下方、任务详情中及 Comments 侧栏中，绝不使用弹窗或浮动面板。输入框是 Obsidian 自带的嵌入式 Markdown 编辑器（实时预览模式，通过功能检测启用），回退方案是自动增高的文本框加原生实时预览；Cmd/Ctrl+Enter 发布，Escape 收起，不打断中文输入法输入。回复时输入框移到该评论下方。回复是按层级缩进的扁平行（最多四级，更深的回复显示“↳ 别名”）；较长的讨论可折叠为最近的几个根讨论，并显示 **展开全部 N 条评论**。已保存评论使用受生命周期管理的原生 Obsidian Markdown／LaTeX 渲染，仅显示最新代次的异步输出，不插入原始 HTML。讨论及输入框样式位于 Orbit Comments 的样式表中，Identity 保留提及标签样式。在输入框中键入 `@` 会打开 Identity 的成员选择列表，其中的 **@所有人** 行插入 `@all`。选择文字立即显示操作，无需右键且不抢焦点；支持建议快捷键 `Mod+Shift+M`、指针及 Shift＋方向键。CM6 源码装饰为重叠范围叠放每位作者的成员色下划线；阅读选区／覆盖线要求完整节精确映射，否则安全拒绝。排除及脱离／有歧义／过期范围绝不使用猜测标记。宿主 `@codemirror/view`／`@codemirror/state` 保持外部模块，通过 `registerEditorExtension` 注册，不安装或打包副本。

**Like 和 Dislike** 使用独立、归操作者所有的 `reaction` 日志记录，ID 为 `<comment UUID>--<login>`，`value` 为 `like|dislike|neutral`。再次选择当前回应即撤回为中立。写入检查本人回应／评论／主题／来源版本，不修改他人评论。相同并发根选择收敛，不同值在本人明确解决／撤回前不计数，计数按成员去重。这不是决策选票或通知确认。`api.comments.react/reactions` 和 JSON `comment.react/comment.reactions` 共用原存储及容量限制。参见 [Comments 使用与限制](../orbit-comments/README.zh-CN.md#位置下划线与回应)。

Comments 只保存设备本地的页边设置（`data.json`），不保存恢复草稿。引用及上下文是共享日志数据；关闭视图／重载会丢失内存中的未保存草稿。页边便签和右侧栏卡片不是原生 Word 评论、修订跟踪或 `.docx` 实现。2026-10-20 的隔离宿主检查覆盖了页边便签、下划线分层和草稿便签（见[验收记录（英文）](../../docs/orbit-upgrade-verification.md)）；输入法输入、其他主题及多设备同步仍未经验证。

## Canvas 快照

Board 页首的 **Export visible items to a new Canvas snapshot** 导出筛选后的 **Tasks** 或 **Mentions & requests**，**不导出 Decisions 页签**。每次按 [JSON Canvas 1.0 规范（英文）](https://jsoncanvas.org/spec/1.0/) 新建 **`Agent/collaboration/canvases/<uuid>.canvas`**，包含 **1–200 个查询所得的唯一任务／候选项 ID**。选择为空、超出上限、包含缺失项或冲突项时会被拒绝，已有画布绝不覆盖。要求有效操作者，且日志／工作区没有诊断问题。

原生文件卡片链接权威源 Markdown 及现有块锚点；**没有锚点时，卡片显示整篇笔记**。旧日志任务使用文字说明，而不是原生来源卡片。只有依赖两端都纳入导出时，才生成有向依赖边。导出**不会**固定 ID、添加源锚点、接受候选项或写入任务。

**布局、说明文字和分组只是快照。移动卡片或编辑说明卡片不会分配成员或改变任务状态。** 编辑关联文件使用原生 Markdown 和正常索引，而非 Canvas 专用写入路径；说明／分组不会自动随源编辑变化。再次导出生成新布局，不更新旧画布。查看文件须启用 Obsidian 的 **Canvas 核心插件**。Orbit 写入公开格式并正常打开文件，不使用未公开的 Canvas API。

使用最新 `workspace.query` 返回的 ID 调用 Identity 的 `api.request({ operation: 'workspace.canvas', ids, title })`，或用查询所得 ID 调用 Board 的 `api.exportCanvas(ids, { title })`。`title` 可选，API 默认为 `Orbit tasks`；提供时须非空白且不超过 160 个字符。页首对候选项使用 `Orbit mentions & requests`。返回值为 `{ path, count, snapshot: true }`。每次操作重新获取对应 API。如果创建成功但历史记录失败，重试前检查错误中报告的文件；重试会另建一份快照。

## 决策与所有者意图

Decisions 提供 `/decision`、`/vote` 建议，也接受 `/决策`、`/投票`，并注册可由 Obsidian 核心 Slash commands 功能调用的命令。Markdown 围栏只含决策 ID。Board 任务／候选项操作及 Agent `decision.propose` 可创建草案提案，并把引用笔记保存到 `Agent/collaboration/decisions/`。

**已保存定义即使处于草案状态也不可变。** 修改问题／选项／资格／模式／Other 设置／法定人数／截止时间须新建提案。草案表示投票尚未开放，不表示已保存定义可以编辑。只有所有者显式开放、关闭／重开或结束决策。把已关闭且已记录的结果应用到关联任务，是独立的经审阅／确认的所有者操作；多数票、法定人数、截止时间、链接或扫描器绝不自动执行。

决策 `priority` 可选 `none`、`low`、`medium`、`high`、`urgent`，既有记录缺省时为 `none`，之后**只有所有者**可以更新，不属于不可变投票定义。进行中的卡片使用优先级边框，不展示原始哈希／UUID；复制引用仍是明确操作。任务／决策的 `permission` 缺省为 `team`，另支持 `participants`／`owner` 及明确 `editors`，作为本地编辑保护。文档在 frontmatter 中使用相同取值的 `orbit_priority`、`orbit_permission`（缺省为 `team`）和 `orbit_editors`，通过 Identity 的 **Set document priority and permission** 设置：有编辑权限的人都可修改优先级，只有所有者可修改权限或编辑者；提及继承所在文档的优先级。这些控件**不是 ACL**，绝不放宽决策所有权、定义不可变及本人选票规则。

在**最终任务写入**时，决策应用重新检查实时提供者、捕获的操作者／所有者及已审阅的决策头事件。提供者重载、所有者变化或更新的决策版本都会停止应用，而不是仅依赖先前审阅。这些是本地写入保护，**不保证分布式事务**；任务编辑与意图／完成历史分别写入。

选票是透明、归操作者所有的记录，含本人的 Other 文本。更新／撤回保留旧输入。无效、冲突及已撤回选票不计入结果；法定人数按人而非选择次数统计。离线关闭**不是全局截止屏障**：迟到选票可能是在该设备看到关闭之前投出的。客户端时钟不是可信服务器时间。正式结论前须同步、解决冲突并审阅；结果是所有者声明，不是冻结／签名的统计。

## 本地提醒

可选的 [Orbit Notify 适配器](../orbit-notify/README.zh-CN.md) 读取同一收件箱，提供 macOS／Windows 原生横幅、分“动态”和“待处理”两部分的右侧栏收件箱及延后。它还以只读命令读取笔记库的 Git 历史（`git-history.js`、`activity.js`）：其他成员的提交到达后，连同发送者通知每位成员与其有关的事，例如提及（包括 `@all`）、对其文字或页面的评论、回复、对其文字的编辑以及决策结果。Agent 会话可以用 `notify.review` 请操作者审阅已完成的工作。连续的更新在每次刷新中合并为一条收件箱条目和一个横幅。每个身份首次基线静默处理，后续到达通过独立设备本地投递回执去重。不增加居中弹窗回退、Git 写入、Git 传输或后台推送服务器，实际可见性由系统权限与专注设置控制。其构建生成的原生模块来自 `Pi/pi-notify/shared/notification.js`，不维护第二份实现。Identity 的 `remindersEnabled` 控制状态提示；Notify 另有本地横幅开关。参见[通知协议（英文）](CONTRACT.md#notifications-and-git-activity)和[设计说明（英文）](../../docs/orbit-notifications-design.md)。

Identity 管理 **ReminderService**：设备本地的应用内收件箱、常驻 **Orbit reminders: …** 状态计数及新条目状态提示，**不自动弹出提醒 Notice**。使用 **Orbit Identity: Show my reminders** 打开；启用 Orbit Notify 后，该命令和状态计数会打开 Notify 的收件箱。**Open item** 将 `task` 提醒交给 Board、`decision` 交给 Decisions、`document` 交给 Comments 插件打开，`page` 提醒直接打开其页面。**Acknowledge on this device** 只消除本设备该版本提醒。Identity 本地 **`remindersEnabled` 默认为 `true`**，控制新条目状态提示及其本地 `shown` 回执记录；关闭后收件箱及待处理计数仍可用，不改变共享状态。明确操作的错误／验证 Notice 属于独立反馈，仍保留。

服务在协作变化、带 `orbit_reviewers` 的页面 front matter 变化及每分钟定时器触发时，检查**当前 Git 操作者**本地可用的索引／日志记录：

- 有效指派及显式提及／决策请求候选项；不自动将候选项接受为任务。
- 没有截止日期的已指派任务：**Deadline needs confirmation**，不编造或写入日期。
- **三天内**（包括今天）到期或已逾期的已指派任务：**Due soon**／**Overdue**，条件仍满足时使用每日本地日历提醒键。
- 带 **`status: review`**、已指派且未归档的整篇文档记录：待编辑审阅，**即使执行状态已完成／已取消仍提醒**。编辑审阅与执行状态分开；归档记录被排除。
- 开放决策中有资格、尚无有效未撤回本人选票的参与者；草案或到期开放决策的所有者也收到行动／审阅提醒。不自动投票、关闭、结束或应用结果。
- 他人在未删除、无冲突的任务／决策／文档评论中通过显式登录名／无歧义别名或 `@all` 进行的提及，也包括选区主题。文档／选区提醒要求 Orbit Comments 的评论服务提供已验证、当前允许的来源绑定，且根评论未解决、无冲突。缺少服务／绑定时不生成这些提醒；不推断来源重新关联或编辑。
- 允许访问、未归档，且带 `origin: agent`、`status: review` 及列出操作者的 `orbit_reviewers` 的页面：**Agent page waits for your review**（Agent 页面等待你审阅），直到有人移除 `status: review`。这类页面只显示这一条审阅提醒，不再另显示文档审阅提醒。

冲突记录被排除；阻止操作的设置／工作区／日志诊断会使收件箱不可用。操作者／范围失效及诊断错误会立即清空并重新渲染已打开的收件箱，避免保留旧操作者内容。其他成员只有在共享数据通过外部同步到达其设备、且运行 Obsidian／Identity 后，才会收到自己的提醒。**不实现推送、邮件或离线远程投递。多设备投递／验收仍未经验证。** 本地轮询不是同步或投递证明。

Agent 请求 **`reminders.list`** 和 **`reminders.ack`** 访问同一收件箱。列表 `kind` 为 `task`、`decision`、`document` 或 `page`；文档／选区评论提及使用 `document`，Agent 页面审阅使用 `page`，整篇文档任务／审阅提醒仍使用 `task`。每行都带有 `category`。提醒 ID 按对象保持稳定（每项任务指派、文档审阅、投票、草案、评论提及和审阅页面各一个）；只有即将到期、已逾期和到期决策提醒每日更新。本次升级一次性改变了 ID，因此升级前已确认的提醒可能再出现一次。已展示／已确认回执保存在 **`<config>/plugins/orbit-identity/reminders.json`**，不进入日志或共享状态，须排除在 Git／同步之外。`shown` 记录新条目状态提示，不证明收件箱条目已读。确认不完成工作、不清除审阅、不投票，也不证明其他成员收到提醒；记录变化和每日截止键可产生新提醒。重置本地回执可能让旧提醒重新出现。请求／结果及回执限制见 [CONTRACT.md（英文）](CONTRACT.md#local-reminder-service)。

## 存储、历史与迁移

| 笔记库位置 | 职责 |
| --- | --- |
| `Agent/collaboration/events/` | 成员、旧任务、评论、本人回应、共享视图、决策和选票的不可变 UUID JSON 日志事件；新事件写在这里。 |
| `Agent/collaboration/index/` | 按观察者生成的派生 Markdown 快照，包含来源上下文。 |
| `Agent/collaboration/history/` | 仅追加的意图、完成和观察记录。 |
| `团队/成员与分工/<alias> (@<login>)/任务与待办.md` | 新任务的权威来源：成员状态节中的稳定 ID 任务块。 |
| `团队/成员与分工/<alias> (@<login>)/个人看板.md`、`团队/进展汇报/周报/<alias> (@<login>)/` | 个人看板链接及受管理周报文件夹。 |
| `Agent/collaboration/member-folders/` | 所有权映射及可恢复的文件夹操作；与文件夹标记一同保留。 |
| 带 `orbit_kind: document-task` 的监控 Markdown | 显式加入的整篇文档任务；执行字段存于 frontmatter，保留原正文及编辑审阅。 |
| `Agent/collaboration/tasks/` | 早期逐任务 Markdown 笔记，仍可读取，不静默迁移。 |
| `Agent/collaboration/decisions/` | 生成的提案引用笔记，不是第二套定义存储。 |
| `Agent/collaboration/canvases/` | 新建的 JSON Canvas 1.0 快照，含关联来源文件、说明文字、分组及已纳入项之间的依赖边。 |
| `Agent/collaboration/members.json` | 可选名册来源的派生快照，不是自行加入证据。 |
| `Agent/collaboration/settings.json` | 共享扫描／名册设置。 |
| `Agent/collaboration/tasks.base` | 任务笔记的原生 Bases 定义。 |
| `.orbit-collab/events/` | 仍读取的旧日志；已验证事件逐字节镜像到新目录，原件保留。 |
| `<config>/plugins/orbit-identity/data.json`、`creation-baseline.json` | 设备本地偏好与创建跟踪路径，绝不是共享操作者覆盖。 |
| `<config>/plugins/orbit-identity/reminders.json` | 设备本地的已展示／已确认提醒回执，不是共享投递或接受证据。 |
| `<config>/plugins/orbit-comments/data.json` | Orbit Comments 的设备本地页边设置。 |
| `<config>/plugins/orbit-notify/data.json` | Orbit Notify 的设备本地通知状态（schema 2）：偏好、回执、合并时间、Git 读取位置及收件箱，不含笔记或评论文字。 |

两处日志中的相同 UUID 相同事件会去重，不重复计数；不同副本阻止写入，须保留并审阅。迁移不删除旧文件夹，也不把旧任务转换为 Markdown。身份有效时，启动可创建受管理存储、镜像事件及持久化派生索引；“加载始终不写任何内容”的旧假设不再成立。

外部来源历史用 **`observedBy` 和 `actor: null`** 记录观察者，不伪造 Git／导入／手动变化的作者。显式插件操作记录操作者，并在适用时记录意图／完成对。中断操作可能留下意图而没有完成；重试前查看当前来源／历史。**索引是派生数据，历史仅追加。** 编辑任务笔记不会擦除旧来源快照。

### 因果冲突与容量

日志事件包含协议版本、实体／ID、操作者登录名、ISO 时间、因果父事件和字段补丁。覆盖依据因果关系，而不是时钟排序。独立字段合并；不同并发值保持显式冲突，不计入数量／选票统计。兼容的同时首次成员卡片／选票／回应保留所有根事件：同值收敛，异值须解决。

解决操作观察所有当前头事件，并提供全部冲突字段。本地日志写入串行化，对已审阅版本使用预期头事件保护。损坏、未知字段／协议、缺失父事件、意外文件和 Git 冲突标记会阻止写入。内存中最后完整日志快照可带诊断继续读取，但重启不能从无效数据重建它。不得自动选择“ours/theirs”、删除事件来隐藏故障，或把原生文件编辑视为分布式事务。

限制仍为**单日志事件 64 KiB、10,000 个不同日志事件、每实体 1,000 个事件**。超过容量前停止写入，仍可读取。日志每五秒及聚焦时轮询，Markdown 随监控文件事件／显式扫描更新。该有界设计面向小型工作区，没有历史压缩；接近容量前安排经审阅的迁移，不得删除历史腾空间。

## 本地 Agent CLI

`agent.mjs` 是本地桥接程序，**不是无头 Obsidian 替代品**。它需要运行中的桌面 Obsidian、已启用且在 PATH 上可用的 `obsidian` CLI，以及当前 Identity 插件；`decision.*` 还需要 Decisions，`notify.*` 还需要 Notify。请求使用与界面相同的本地操作者、路径检查、所有权和版本保护；桥接程序不调用模型。

将以下示例请求保存为 `request.json`：

```json
{"operation":"workspace.query","member":"@me"}
```

在本目录执行，把示例替换为**精确的已注册笔记库名称**和该笔记库的**绝对根路径**：

```sh
node agent.mjs --vault "Example Vault" --path "/absolute/path/to/vault" --input ./request.json
```

三个参数都必填。桥接程序先向 Obsidian 查询所选笔记库路径，比较解析后的根目录，再发送请求，仅有注册名称不足够。它输出 JSON 结果或错误；宿主没有返回结果时，重试写入前先检查 Obsidian，因为操作可能已成功。请求／结果文件包含笔记文字时应保持私有。

显式创建使用 `document.create`（默认 `Author: []`，操作者仅作审计记录），追加贡献者使用 `document.author`，受保护的 frontmatter 编辑使用 `document.update`；确定性索引使用 `workspace.query`／`workspace.scan`，[Canvas 快照](#canvas-快照)使用 `workspace.canvas`，受保护编辑／接受使用任务操作，提案及主动所有者操作使用决策操作。`reminders.list`／`reminders.ack` 查询或确认当前操作者的[本地提醒](#本地提醒)，绝不代表共享完成状态或远程回执。`notify.review` 请操作者审阅已完成的工作（一个横幅和一条“动态”），`notify.list` 读取通知收件箱；供审阅的 Agent 页面应带 `origin: agent`、`status: review` 和 `orbit_reviewers`。[CONTRACT.md（英文）](CONTRACT.md) 定义所有请求字段、所需当前 `expectedHeads`／任务版本、默认值和失败语义。不要把编辑派生 JSON 索引当作另一套 API，也不要让扫描器推断作者／决策。

## 构建、安装与分发

开发需要 **Node.js 22.19+**，无需下载包／构建依赖。运行需要 **Obsidian 桌面版 1.5.0+** 及 Identity 可调用的 Git。不支持移动端；Canvas／Tasks／Bases／CLI 需要对应可选宿主功能。查看须启用 Canvas 核心插件，Tasks 仍为可选依赖，原生 Bases 集成通过功能检测启用，不提高最低宿主版本。

在仓库根目录执行：

```sh
node Obsidian/orbit-collab-core/build.mjs
```

按各插件文档使用安装器，或将其 **`main.js`、`manifest.json`、`styles.css`** 复制到 `<vault>/<config>/plugins/<id>/`。替换前禁用插件，将已安装的使用方与 Identity 同时更新，然后先启用 Identity，再启用使用方。不要把本核心目录或源码适配器当插件安装。安装器不会启用插件或修改 Git／同步设置。使用稳定副本，保留本地安装链接／配置。

外部 Git／同步分发应明确纳入共享协作记录和相关 Markdown，每个插件只放行上述三个分发文件。`data.json`、`creation-baseline.json`、`reminders.json`、布局、缓存、备份和 `community-plugins.json` 留在本机。如果父目录被忽略，也要显式放行；通过 `git check-ignore --no-index` 检查，不能强制加入整个配置目录。迁移期间保留旧事件。成员在本机启用插件并刷新本人身份，不得复制身份缓存或启用列表来配置身份。

## 隐私与信任边界

不使用模型、遥测、头像／身份网络请求或付费服务。本套件**不提交、拉取、推送，也不实现同步**；Orbit Notify 只用 `rev-parse`、`cat-file`、`merge-base`、`log`、`diff` 和 `blame` 读取 Git 历史。五秒日志轮询是本地刷新，不是传输。如果需要且获授权，五秒 Git 间隔属于另行配置的 **Obsidian Git**，不是 Orbit 集成功能。共享 JSON／Markdown 可能包含被监控源文本、标签、登录名、评论、选票、Other 回答及旧版本。Canvas 导出还保留说明文字、人员、来源路径及依赖；没有锚点时文件卡片可能展示整篇笔记。后续源编辑或排除设置不会擦除已有快照。扫描前排除敏感路径，传输、访问和备份由外部管理。软删除、后续编辑或卸载不能擦除 Git／历史／备份中已有的副本。

Git noreply 身份是**署名，不是认证**。仓库编辑者可以冒充操作者或修改历史。普通 UI／API 所有权检查是协作规则，不是 ACL 或密码学审计。提供本地应用内提醒，但不提供推送／邮件或离线远程提醒投递、实时共编／在线状态、不记名投票、完整 Linear／Notion 对等功能、任意数据库构建器或跨记录回滚保证。

## 验证与发布状态

在仓库根目录执行离线检查：

```sh
node Obsidian/orbit-collab-core/build.mjs --check
node --test Obsidian/orbit-collab-core/test/*.test.cjs Obsidian/orbit-identity/test/*.test.cjs
node --test scripts/release-policy.test.mjs
```

`--check` 比较生成文件，不重新构建。在本目录运行 `npm run check` 会对每个共享模块和词典文件、Comments 适配器及安装器做语法检查，然后运行 `build.mjs --check`。夹具覆盖共享规则及适配器／安装器；原生 Markdown、署名、重复任务和提案回归仍在扩充。请对当前集成源码运行上述命令；早先结果不能证明本次升级通过，也不承诺固定测试数量。离线检查不是宿主验收或发布批准。仅语法级 LSP 输出不是类型检查；本 JavaScript 实现使用运行时验证。

2026-10-20 在隔离的 Obsidian 1.14.4 中检查了评论服务移交、页边便签、全员提及、基于合成仓库的 Git 动态以及 Notify 收件箱；见[验收记录（英文）](../../docs/orbit-upgrade-verification.md)。**其他宿主 UI 交互、其他主题下的原生渲染、Canvas／Tasks／Bases 交互、Identity 提醒收件箱／状态计数／提示行为、系统横幅的实际显示及跨设备同步／投递仍未经验证。** 真实 Properties／提及／斜杠界面、嵌入式实时预览输入框及中文输入法输入、按宽度切换的 Board 布局、拖放、键盘／主题、Canvas 来源卡片／锚点渲染与编辑、Tasks 重复规则、Bases 属性协调、实时预览生命周期、CLI 执行、崩溃及多设备冲突都需要隔离宿主验收。不要仅为验证使用私有／共享笔记库或付费模型调用。已安装文件、本地构建或手动同步都不是验收证据。

发布策略登记仍是阻碍：现行策略没有登记这个协作插件组合，通常只允许每次发布一个已登记工具。同步开发 0.0.2 不代表可绕过此限制。发布前维护者须按已批准的[发布流程（英文）](../../docs/releases.md)解决登记／分组，再相对 `origin/main` 验证候选版本。获批发布分支登记后，验证器调用形式为：

```sh
node scripts/release-policy.mjs --base origin/main --head HEAD --branch "$APPROVED_RELEASE_BRANCH"
```

变量应设为获批且已登记的分支；这不是当前可通过的发布步骤。记录实际检查结果、跳过项和剩余宿主工作。本指南或本地安装不意味着发布到 npm、Community Plugins 或 GitHub Release。

## 卸载与许可证

保存所需草稿，禁用／移除目标插件目录；链接安装只移除链接。保留原生笔记、`Agent/collaboration/` 与旧 `.orbit-collab/events/`。移除 Identity 会使使用方只读／不可用；删除插件不擦除署名、任务笔记、历史或 Git 副本。共享历史删除须另行协调授权。

[MIT](../../LICENSE) © 2026 Orbit Labs contributors。见[更新日志](CHANGELOG.zh-CN.md)。
