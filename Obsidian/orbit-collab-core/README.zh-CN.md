# Orbit 协作核心

[English](README.md) | 简体中文 · [产品文档](../../docs/human/zh-CN/orbit-collab/index.md) · [智能体规范（英文）](../../docs/agent/orbit-collab/README.md) · [Orbit Core](../orbit-core/README.zh-CN.md)

基于 [Orbit Core](../orbit-core/README.zh-CN.md)，为**独立的 Obsidian 桌面插件**提供共享协议、Markdown 工作区服务、可重复构建、本地 Agent CLI 与离线检查。本目录不能作为插件安装。**作为 Orbit 协作套件 0.0.9 一起发布（Identity、Board、Decisions 0.0.9；Comments、Notify、Sync 0.0.8；Orbit Split View 0.0.7、Diagrams 0.0.2、Orbit Cards 0.0.5——0.0.8 及以前名为 Tweet Card——以及 Orbit Projects 0.0.1，当前包含面向 0.1.0 的 0.1.0-dev.11 开发构建）。请将所有已安装的 Orbit 插件与当前 Identity 构建同时更新。** 协议 API 版本 1 与插件版本不同。

| 插件 | 职责 |
| --- | --- |
| [Orbit Identity](../orbit-identity/README.zh-CN.md) | Git noreply 操作者、自动自行加入、别名、成员及 `@all` 提及高亮、受管理成员文件夹、人员控件、安全署名、文档优先级／权限、协作日志／工作区服务（删除只隐藏、可恢复，决策可归档）、Agent 页面审阅服务、评论服务槽位、回执随账号同步到每台设备的提醒、套件的界面语言，以及共享的 Orbit UI 组件库样式表；从 0.1.0 开发版起还有文件夹负责人与权限、给新成员的新手指南和“重建缓存并清理”。 |
| [Orbit Board](../orbit-board/README.zh-CN.md) | 列表、表格、看板和白板四种布局的任务（0.1.0-dev.6），支持拖放和子任务，状态、优先级、截止日期和负责人可就地修改，成员进度、带关联文档和日期选择器的原生 Markdown 任务、可通过对话框转为任务的提及、带审阅轨迹的“审阅”页、决策、讨论页、行内讨论、历史、白板快照与可选 Bases 视图，每个页签的显示选择保存在本机；从 0.1.0 开发版起还有任务关系（父任务、子任务、关联任务、前置任务）和位置在每台设备间共享的白板。 |
| [Orbit Decisions](../orbit-decisions/README.zh-CN.md) | Markdown／斜杠入口、草稿提案、一键投票的透明选票／“其他”回答、所有者明确结论、经审阅的任务应用、可撤销的所有者删除、归档，以及推动页面审阅的审阅决策。 |
| [Orbit Comments](../orbit-comments/README.zh-CN.md) | 评论服务及全部讨论串；以正文旁的页边便签（放不下页边时用浮层）提供 Markdown 文档／选区讨论，评论随所评文字的编辑移动，以及选区操作、成员色下划线、赞同／不赞同、本人解决／重新打开、分两级且可撤销地删除自己的评论，以及共享的看板讨论页。 |
| [Orbit Notify](../orbit-notify/README.zh-CN.md) | 只读的 Git 动态（包括分配给你的新任务）、带横幅测试的 pi-notify macOS／Windows 原生横幅适配器、分“动态”和“待办”两个标签页的通知收件箱（点击条目先跳到确切位置再标为已读，待办可归档，渲染内容摘录，待办上有完成它的操作）、Agent 审阅请求、合并与延后；已读、归档和稍后提醒在同一账号的每台设备上一致，每台设备的动态历史相同，别人仍在编辑的修改在完成后只通知一次，发布记录会变成附带可复制 Agent 提示词的更新待办；从 0.1.0 开发版起还有团队动态：一条列出团队自你上次查看以来（或今天、7 天内、30 天内）所做事情的动态流，按日期、成员或文件夹分组。 |
| [Orbit Sync](../orbit-sync/README.zh-CN.md) | 桌面端 Git 同步：在一个提交、获取、合并、推送的周期内完成，并接管 Obsidian Git 的自动同步；合并不留冲突标记（段落内逐词合并），冲突记录以统一的冲突卡片显示，编辑会话写入提交尾注并显示在线状态（“@x 正在编辑”），正在使用的笔记会更快拉取，可为 Agent 暂停，并同步团队的插件设置、维护者的侧栏布局、主题、代码片段和插件构建，同时保留每个账号自己打开的标签页，并维护 `.gitignore` 中的受管理区块；从 0.1.0-dev.6 起，团队启用的编辑规则不允许的修改会保留在成员的设备上。 |
| [Orbit Split View](../split-explorer/README.zh-CN.md) | 原名 Split Explorer。把文件列表分为“人工”和“智能体”两个分区，显示同样的文件夹，分布在侧栏的三个窗格中（两层用固定 26 px 可横向滚动图标选择的一级文件夹，下方是智能体区），提供右键“本栏选项”，记录和 AI 审计有各自的视图，名称以日期开头的项目从新到旧排列：拖放会把条目移入指针下的文件夹，归档保留原目录结构，每次拖放都可撤销；在套件中跟随 Identity 的语言和登录名（也用来展开成员自己的文件夹）以及 Orbit Sync 的团队设置。由 `build.mjs` 从 `src/` 打包并注入独立的 `orbit-core-styles` 样式层。 |
| [Diagrams](../diagrams/README.zh-CN.md) | 用当前主题的颜色绘制 Mermaid 图表并适应所在空间，附全尺寸查看、热力图类型和报告渲染错误的 `api.check`；在套件中跟随 Identity 的语言和 Orbit Sync 的团队设置。由 `build.mjs` 从 `src/` 打包并注入独立的 `orbit-core-styles` 样式层。 |
| [Orbit Cards](../tweet-card/README.zh-CN.md) | 原名 Tweet Card（插件 ID `orbit-tweet-card`）。把单独成行的链接在实时预览和阅读视图中渲染为统一、跟随主题的卡片：X 帖子，以及从 0.1.0 开发版起标题为 "card" 的 GitHub Issue、拉取请求、仓库和提交（启用 Orbit Projects 时由它提供）和其他 https 网页，从 0.1.0-dev.6 起卡片可像图片一样调整宽度（宽度保存在链接文字中）；从套件 0.0.6 起跟随 Identity 的语言和 Orbit Sync 的团队设置。由 `build.mjs` 从 `src/` 打包并注入独立的 `orbit-core-styles` 样式层。 |
| [Orbit Projects](../orbit-projects/README.zh-CN.md) | 随 0.0.9 加入并在 0.1.0-dev.9 扩展。把项目文件夹绑定到 GitHub 仓库（`Tools/obsidian/projects.json`，由维护者维护，也可在文件夹右键选择 **绑定 GitHub 仓库…**）：默认采用跟随 Git 同步身份的 `"auto"` 免配置连接（支持按成员本机隔离覆盖与显式跨账号确认），在项目视图中安全渲染议题和拉取请求，用成员的 GitHub 账号审阅，并把最终页面以拉取请求发布；GitHub 的内容不会写入库，自定义 `apiBase` 严格保存在本机存储。它是套件中唯一持有 GitHub 令牌的插件。 |

## 设计与参考

设计借鉴公开文档中的交互模式，不复制专有代码、品牌或素材，**不声称完整复现 Linear／Notion**。

| 官方参考 | 本实现的借鉴 |
| --- | --- |
| [Linear 任务属性](https://linear.app/docs/issue-property) | 区分创建者和负责人；状态、优先级、标签及截止日期。 |
| [Linear 筛选](https://linear.app/docs/filters) | AND 组合成员／属性筛选及“我的任务”。 |
| [Linear 自定义视图](https://linear.app/docs/custom-views) | 所有者可编辑的共享筛选／分组／排序，含符号值 `@me`。 |
| [Linear 个人资料](https://linear.app/docs/profile) | 一致的人员控件；可编辑 Git 元数据弱于认证账号。 |
| [Notion 看板](https://www.notion.com/help/boards) | 宽窗格显示状态／负责人状态列，窄窗格显示分组可折叠的列表，并支持拖放移动。 |
| [Notion 数据库属性](https://www.notion.com/help/database-properties) | 原生任务笔记及 Bases 中类型化的人员／选项／日期／关系字段。 |
| [Notion 评论与提及](https://www.notion.com/help/comments-mentions-and-reminders) | 具名讨论、本人评论编辑、提及候选项和本地应用内提醒；不意味着支持推送／邮件或离线远程投递。 |
| [Notion 点赞工作流](https://www.notion.com/help/guides/create-and-use-an-upvote-formula-for-team-decisions) | 按人员透明计数；使用专用选票协议，不声称 Notion 原生拥有此协议。 |
| [JSON Canvas 1.0 规范（英文）](https://jsoncanvas.org/spec/1.0/) | 新 `.canvas` 白板文件中的原生 Markdown 文件卡片、快照说明／分组及已纳入项之间的依赖边，不使用未公开的 Canvas API。 |

界面默认使用**简体中文**，可在 Identity 的语言设置中切换为 **English**（Orbit Sync 共享该设置时它是团队设置）。界面文字和错误消息（包括扫描器、协作日志、评论协议及白板错误）在 `Obsidian/orbit-core/locales/` 的词典中都有中文条目（[Orbit Core](../orbit-core/README.zh-CN.md)）；少数协作日志诊断（例如“Invalid deleted records.”和“Linked comment is missing or conflicted.”）仍显示英文。源码标识符和已保存用户文字不随语言变化。界面使用 Obsidian 主题变量和共享的 Orbit UI 组件库：每个使用组件库的插件包都会在每个文档中注入一次它的样式表（`orbit-core/ui/kit-styles.js`），辅助模块 `ui-kit.js`（0.1.0-dev.6）构建按钮、分段控件、单行工具栏、搜索框、标签、弹出面板、列表行和可折叠分组（此外还有彩色标签、卡片、对话框布局、属性列表和表单字段），并以本地圆形首字母标识显示成员，每位成员在所有插件中颜色一致，不获取远程头像。评论输入框使用 Obsidian 自带的嵌入式 Markdown 编辑器（实时预览模式），回退方案是文本框加实时预览；任务说明以及 Board 和 Decisions 的其他多行字段也使用同一编辑器（`live-editor.js`）。渲染内容不作为原始 HTML 执行，链接和嵌入由宿主渲染器处理。日常和后台事件绝不弹出 Notice：明确操作的错误显示在视图、对话框或行内，只有没有打开的视图可以显示错误时、删除决策后（对话框已关闭，因此用“决策已删除。”加**撤销**的 Notice），或已删除决策的引用笔记无法移到回收站时，才保留 Notice。拖动有键盘替代方式（手动排序和可排序列表中的 Alt+↑／↓，行菜单中的“上移”“下移”）；界面组件还提供可排序的列表行和分区面板；不常用的任务字段收在**更多字段**中。日期统一用日期选择器选择，只保存明确的选择，不会每按一个键就保存。点击单选选项即立即保存；从 0.1.0-dev.5 起，多选选票在最后一次点击 1.5 秒后或焦点离开时只保存一次；只有“其他”回答需要点击**保存回答**。视图保持打开时，普通刷新应保留未保存输入。

### 一个服务，轻量适配器

Identity 实例化运行中的协作日志、工作区服务和本地 **ReminderService**，并提供评论服务槽位，由 Orbit Comments 以其 `CommentsService` 填充。使用方每次操作重新获取 `app.plugins.plugins["orbit-identity"]?.api` 并要求 API v1，不能跨重载缓存提供者或另建存储。Board 与 Decisions 可分别启用，但协作数据都依赖 Identity，讨论串依赖 Orbit Comments。它们的版本化 API 提供导航及显式操作；仅建立链接不会结束决策或改变任务状态。

[CONTRACT.md（英文）](CONTRACT.md) 与 [docs/agent/orbit-collab/（英文）](../../docs/agent/orbit-collab/README.md) 是字段、API 与 JSON 请求的权威参考。[build.mjs](build.mjs) 通过 [Orbit Core](../orbit-core/README.zh-CN.md) 从 `src/` 打包全部 10 个插件（插件表为 `plugins.mjs`），将所需共享模块去掉注释后嵌入每个插件的 `main.js`，把组件库的样式层变成包内的字符串模块，由 `kit-styles.js` 在每个文档中注入一次（任何插件都不必等待 Identity 先加载样式，每个插件的 `styles.css` 只含自己的规则），给每个包打上套件构建标记 `<套件版本>+<Identity 的 BUILD>`，并从 pi-notify 重新生成 `native-notification.js`；它拒绝未知的参数。配套技术文档保持英文。

| 共享模块 | 职责 |
| --- | --- |
| `core.js` | 协作日志、身份及记录规则；用不含内容的回执隐藏记录的删除（`purge`、`restore`），以及决策的归档标记（`archive`、`unarchive`）。 |
| `markdown.js`、`workspace.js`、`personal-tasks.js` | 结构化 Markdown 扫描器、工作区服务及成员任务文档；从 0.1.0-dev.5 起，无法索引的笔记会被单独搁置（隔离），已关闭的任务会分卷到按季度的页面。 |
| `relevance.js` | “与我相关”的唯一定义（0.1.0-dev.5），供 Board、`workspace.query`、Notify 以及 Identity 的提醒使用（[与我相关（英文）](CONTRACT.md#related-to-me)）。 |
| `history-compact.js`、`board-layout.js` | 把任务历史一次性整理进历史包，以及白板按设备保存的位置文件（0.1.0-dev.5；[索引快照与历史（英文）](CONTRACT.md#index-snapshots-and-observation-history)、[白板位置（英文）](CONTRACT.md#whiteboard-positions)）。 |
| `identity-extension.js`、`member-folders.js`、`people.js`、`person-style.js` | 提及高亮、受管理成员文件夹、人员控件及共享成员颜色。 |
| `permissions.js`、`document-metadata.js` | 记录与文档的优先级、权限及署名规则。 |
| `access.js` | 来自 `<Tools>/obsidian/access.json` 的文件夹负责人、编辑者和职责，以及成员能否修改某个路径的判断（0.1.0-dev.5；[负责人与权限（英文）](CONTRACT.md#owners-and-permissions)），从 0.1.0-dev.6 起还有 `restricts`。打包进 Identity，由它以 `api.access` 提供；从 0.1.0-dev.6 起也打包进 Orbit Sync，在成员设备提交时执行规则（[提交时执行编辑规则（英文）](CONTRACT.md#edit-rules-at-commit-time)）。 |
| `comments.js`、`comment-*.js`、`discussion.js`、`delete-button.js`、`live-editor.js` | 评论协议、锚点、范围、回应、分两级删除的行内讨论串（可撤销的删除并保留占位，以及需确认、同样可撤销的永久删除）、决策使用的两步删除按钮（`delete-button.js`）及实时预览输入框。`comment-topics.js` 存放讨论页的纯函数主题工具（`discussionTopics` 等），由 `comments.js` 原样再导出。从 0.1.0-dev.5 起，`discussion.js`、`comment-panel.js`、`comments.js`（连同 `comment-reactions.js`、`comment-topics.js` 和 `anchor-hints.js`）、`comment-ranges.js` 和 `comment-selection.js` 只打包进 Orbit Comments；Orbit Decisions 取用 `delete-button.js`，讨论串通过 Orbit Comments 渲染。`live-editor.js` 和 `comment-render.js` 打包进 Board、Decisions 和 Comments。`comment-anchor.js` 中的锚点规则由所有读取协作日志的构建共用。 |
| `review-state.js`、`review.js`、`trajectory.js` | Agent 页面审阅：从 front matter 读取状态的规则，以及从 0.1.0-dev.6 起判断页面等谁处理的统一规则（`waitsFor`、`reviewRequester`），Identity 的 `ReviewService`（`api.reviews`：状态流转、审阅请求、审阅决策、时间线），以及 Board、Decisions 和 Notify 共用的审阅界面和审阅轨迹。 |
| `date-picker.js` | 日期字段及其弹出层（输入日期、快捷选择、月历），供 Board、Decisions 和 Notify 使用。 |
| `excerpt.js` | 把笔记片段单独渲染成与笔记中一致的样子：整块、去缩进、补齐代码围栏和公式（`excerptLines`、`excerptRange`），以及精确选区的显示 Markdown（`quoteMarkdown`）。供 Notify、Board 和 Comments 使用。 |
| `reveal.js` | `revealInNote` 在笔记中打开某个位置；位置移动后按内容键、块 ID、引文、行号或标题重新找到，并短暂高亮；`flashElement` 可高亮任意元素。从 0.1.0-dev.5 起，`newLeaf` 选择打开的位置（`reuse`、`current`、`tab`、`split`、`window`），`clickMode` 和 `openPlace` 按一次点击的方式打开某个位置。套件的[导航规则（英文）](CONTRACT.md#navigation-matrix)以它为基础。 |
| `pickers.js` | Board 和 Decisions 的字段控件：任务、决策和笔记选择器、标签块、词条、组合框和周期字段，以及状态和优先级标签的色调。 |
| `task-graph.js` | 任务关系（0.1.0-dev.5）：任务之间的连线（父任务、前置任务、关联任务）、新连线的检查、构成循环的连线和分层布局，供看板的关系和白板布局使用（[CONTRACT（英文）](CONTRACT.md#shared-ui-modules)）。打包进 Identity 和 Board。从 0.1.0-dev.10 起，本文件只为共享引擎 `../orbit-core/tasks/task-graph.js` 设定团队选项（提及和请求不算正式任务），Orbit in Obsidian 个人效率版也使用这个引擎。 |
| `windowed-list.js` | 长列表每次显示 30 行，列表末尾进入视野时再显示 30 行（0.1.0-dev.5），用于 Board、Notify、Identity 的对话框、Orbit Projects，以及从 0.1.0-dev.6 起的改动视图（[CONTRACT（英文）](CONTRACT.md#shared-ui-modules)）。从 0.1.0-dev.10 起，它直接转到 `../orbit-core/ui/windowed-list.js`。 |
| `ui-kit.js` | 界面组件库的辅助模块（0.1.0-dev.6）：按钮、图标按钮、分段控件、放不下时收进“更多”的单行工具栏、搜索框、筛选标签和值标签、弹出面板、开关、列表行、可折叠分组、头像组和头像筛选、状态与优先级图标、句中链接和相对时间，以组件库的样式类直接生成 DOM，样式表在 Identity 中（[CONTRACT（英文）](CONTRACT.md#shared-ui-modules)）。打包进 Identity、Board、Decisions、Comments、Notify、Orbit Sync 和 Orbit Projects。 |
| `ui-widgets.js` | 界面组件库的小组件和图表（0.1.0-dev.7；图表位于 `../orbit-core/ui/ui-charts.js`，各插件包直接引用它）：像手机主屏幕一样由多种尺寸的卡片组成的网格，带可拖动、调整大小和移除卡片的编辑模式；数值、变化标签、条形列表、分段条、进度条、图例、图表提示框和数据表，以及数字格式；还有支持悬停和键盘操作的 SVG 图表（迷你折线图、折线图、柱状图、日历热力图、打卡图、关系网络图、词云）。样式是组件库的 `charts` 样式层。两个模块的代码中都没有“人”的概念；从 0.1.0-dev.10 起，该文件直接转到 `../orbit-core/ui/`，Orbit in Obsidian 个人效率版也使用那里的同一份代码（[CONTRACT（英文）](CONTRACT.md#shared-ui-modules)）。打包进 Orbit Notify，它的[统计面板（英文）](CONTRACT.md#statistics-dashboard-010-dev7)用这两个模块绘制；面板和各类组件位于 `../orbit-core/stats/stats-view.js` 和 `stats-widgets.js`（Notify 的 `src/` 文件直接转到那里），同样与 Orbit in Obsidian 个人效率版共用。 |
| `stats.js` | Notify [团队统计（英文）](CONTRACT.md#team-statistics-010-dev7)的计算（0.1.0-dev.7）：按可见文字计算字数和行级增减、关键词、本地日期、指标汇总、公开透明的活跃度评分、热力等级和关系权重。纯函数，代码中没有“人”的概念；从 0.1.0-dev.8 起，本文件直接转到 `../orbit-core/stats/stats.js`，Orbit in Obsidian 个人效率版也使用那里的同一份代码。打包进 Orbit Notify。 |
| `store-layout.js`、`store-pages.js`、`store-move.js` | 协作存储在两种结构中的位置、仓库当前使用的结构、存储为自身写入的页面（README 页面；旧 `tasks.base` 已在 0.1.0-dev.8 停用），以及迁移到结构 2 和整理旧文件夹；迁移会保留有人改过的页面，并修复被移动笔记中的相对链接（[存储结构（英文）](CONTRACT.md#store-layouts)）。`store-pages.js` 和 `store-move.js` 只打包进 Orbit Identity。 |
| `diff.js`、`changes.js` | 修改提醒、摘录和改动视图共用的行与词级差异，以及成员在笔记中改了什么：`revealChange` 在笔记中高亮一次修改，`openChanges` 打开改动视图，从 0.1.0-dev.6 起是笔记旁的标签页，带有像 Git 图一样的历史栏和按编辑者筛选；`changes.js` 打包进 Identity、Comments 和 Notify，三者共用一次视图注册（[共享界面模块（英文）](CONTRACT.md#shared-ui-modules)）。 |
| `notify-sections.js` | Notify 待办和动态标签页的分区（[分区（英文）](CONTRACT.md#to-do-and-activity-sections)）。 |
| `categories.js` | Board 页签与 Notify 分区共用的种类：统一的顺序、名称、图标和色调（[共享界面模块（英文）](CONTRACT.md#shared-ui-modules)）。 |
| `anchor-hints.js` | 存储中 `anchors/` 文件夹里的共享提示，让每台设备在编辑之后都能重新找到评论的原文段落（[跟随文字（英文）](CONTRACT.md#following-the-text)）。 |
| `reminders.js`、`notifications.js`、`native-notification.js` | 提醒（稳定 ID、类别、Agent 页面审阅，回执保存在账号状态中）及 Notify 投递状态（schema 3：回执、合并时间、Git 读取位置、动态格式、最近改动的记录和收件箱，合并只在显示时进行）；`native-notification.js` 由 pi-notify 生成。 |
| `account-state.js` | [账号状态（英文）](CONTRACT.md#account-state)：在 `Agent/collaboration/accounts/` 中按账号、插件命名空间和设备各写一个文件，读取时按“最新写入优先”合并，用于同一 GitHub 账号的所有设备必须一致的内容（提醒回执、Notify 的已读和归档、打开的标签页，以及从 0.1.0-dev.5 起新手指南的状态和团队动态的上次查看）。支持按键前缀设置保留期和永不裁剪的前缀、永不过期的键（`forever`，0.1.0-dev.5），文件保持在约 900 KB 以下（先裁剪保留期最短的键），写入失败后自动重试，且本次写入不受设备时钟偏差影响。打包进 Identity、Comments（用于设备 ID）、Notify 和 Orbit Sync。 |
| `editing.js` | [编辑会话（英文）](CONTRACT.md#editing-sessions-and-presence)：`Orbit-Editing` 提交尾注，以及 Orbit Sync（发送方、在线状态）和 Notify 动态（接收方）共用的暂缓、过期、分组和在线时长。 |
| `git-history.js`、`activity.js` | Orbit Notify 动态背后的只读 Git 历史读取器和动态分类器；它把提交分组为编辑改动（`groupChanges`），让每台设备得出相同的动态行。`activity.js` 只打包进 Orbit Notify；`git-history.js` 也打包进 Identity（审阅时间线以及负责人与权限的历史）、Comments（他人在笔记中改了什么）和 Decisions（已删除笔记中的决策块）。从 0.1.0-dev.7 起，`git-history.js` 还为 Notify 的统计读取数据（`dayIndex`、以数据流方式读取的 `patchLog`、`addedFiles`、`fileEvents`），并能询问 Git 是否忽略某个路径（`ignored`）。 |
| `canvas.js` | 白板快照。 |
| `diagnostics.js` | 套件的[诊断记录（英文）](CONTRACT.md#diagnostics)：每个应用一个汇集器（`app.orbitDiagnostics`），以 JSON Lines 收集所有插件的错误、警告和慢操作，不含笔记文本；由 Identity 写入存储中的 `log/diagnostics/<YYYY-MM>/<账号>--<设备>.jsonl`。 |
| `store-catalog.js` | [存储目录（英文）](CONTRACT.md#store-catalog)（`catalog.json`）：供智能体使用，列出存储中的每个位置及其格式、格式版本、写入者和保留方式。只打包进 Orbit Identity。 |
| `vault-paths.js` | 团队仓库中[智能体文件夹的名称（英文）](CONTRACT.md#agent-folder-names)（`Tools/`、`Guides/`、`Memory/` 等及其旧的小写名称），按仓库中实际存在的拼写解析。 |
| `schedule.js` | `frameBatched`：一次变化会触发多个事件，视图对它们只在每个动画帧重绘一次；使用最新的参数，在给定的或当前活动的窗口中执行，100 毫秒兜底，隐藏窗口重新显示时立即执行；它转到 `../orbit-core/runtime/schedule.js`，帧调度、启动调度、变更总线和可见性运行时位于 `../orbit-core/runtime/`（[CONTRACT（英文）](CONTRACT.md#shared-ui-modules)）。 |
| `i18n.js` | 以英文文字为键、默认中文的界面词典，词典位于 `../orbit-core/locales/`（`shared/` 供两个套件共用，`collab/` 属于 Orbit in Obsidian 团队协作版）；最先查找 `ui-dialogs.js`，第一个含有该键的词典生效。每个键在一个套件中只有一种中文，在一个文件中只定义一次。`shared/ui-widgets.js` 收录组件库小组件和图表的文字，`shared/stats.js` 收录共用统计面板的文字，`collab/stats.js` 收录 Orbit in Obsidian 团队协作版的部分。插件以函数形式注册词典，在第一次查中文时才执行。 |
| `plugins.mjs` | 套件的插件表（清单 ID → 文件夹），由 `build.mjs`、`install.mjs` 和测试运行器读取。 |
| `reminder-targets.js` | 提醒的导航矩阵（`openReminderTarget`、`revealPage`、`revealSource`、`revealThread`、`resolveMovedPage`）；`reminders.js` 在一个版本内继续导出它们。 |
| `agent.mjs`、`build.mjs`、`install.mjs` | 本地 Agent CLI 桥接（仅为命令行工具）、构建器和安装器。`install.mjs --plugin` 只接受套件内的 ID 或文件夹；除非用 `--plugin` 指定，`--from` 必须包含套件的全部插件；`--config` 是一个文件夹名；`--enable` 通过临时文件写入 `community-plugins.json`；缺少插件、插件名错误或 `community-plugins.json` 损坏时，安装器给出明确提示，且不写入任何文件。 |

## 身份、作者与名册

桌面 Git 读取器使用参数数组而非 shell，要求 Obsidian 仓库就是 Git 仓库根目录。只接受 GitHub noreply `user.email`（`login@users.noreply.github.com` 或 `123456+login@users.noreply.github.com`），规范化登录名，且没有手动操作者覆盖。如果本人卡片缺失，Identity 自动用当前操作者的登录名标签登记本人，因此启用且身份有效时可能写入共享数据。

成员标签作为别名，只在无歧义时解析；`@login`、唯一 `@alias` 及 `@{alias with spaces}` 保持稳定登录名署名。`@all`、`@所有人` 和 `@everyone`（也包括 `@{all}`）提及名册中的所有成员，绝不视为登录名或别名；这些词作为别名被保留。可选的共享 `rosterSource` **只读取 Markdown 表格第一列中反引号括起的有效登录名**。不读取角色，也不创建其他人的自行加入事件。仅来自名册的建议与真实自行登记的卡片仍可区分。成员选择器修改选中的作者／负责人／参与者，不改变本地操作者。自我登记不是任命、权限列表或认证。

**`Author` 是规范的 GitHub 贡献者列表**，支持多个登录名。显式 **`Author: []`** 表示没有署名贡献者，阻止自动用操作者署名或旧字段回退。**`orbit_owner` 表示独立、明确的所有权**，贡献者不会因列入列表而获得所有者权限。旧标量 `orbit_author` 仅在 `Author` 缺失时作为兼容读取回退；还须缺少 `orbit_owner` 才提供旧所有权。笔记的文档策略允许编辑的人（默认整个团队）都可以添加和移除贡献者（`document.author` 追加一位已登记成员，`document.authors` 添加、移除或设定整个列表）；这些操作都不转移所有权。编辑人类分区笔记的正文时，编辑者会被加入 `Author`，`updated` 设为今天，静默进行，不进入撤销历史。显式规范化编辑保留有依据的旧所有权；扫描不批量迁移作者。

原生新笔记署名默认开启，但要求**捕获的 `Vault.create` 意图**、允许且未被 Git 跟踪的路径、有效操作者，以及没有已有的 `Author`、`author`、`orbit_author`、`authors` 属性（包括空值）。人类分区中符合条件的新笔记及显式人工创建命令使用 `added`、`updated`、`Author: [<actor>]` 和明确的 `orbit_owner`，按统一顺序排列，并尽可能直接写进创建的文本，**不添加人员标签**；在智能体分区新建的笔记只带日期。不会普遍依据文件系统创建事件署名，也不在启动时补填。Git／导入／已有／离线文档不会被重新署名为观察者。使用 `Vault.create` 的本地插件／导入器会被视作本地创建者，应保留原件及原作者；本地创建意图不是人工创作证明。

**Agent `document.create` 是可靠的显式创建入口，但默认使用 `Author: []`。** 操作者只是审计 actor，不是推断出的贡献者或所有者。适用时在 `content` frontmatter 中提供有依据的贡献者及所有权。明确的规范值（包括空贡献者列表）优先；仅在允许回退时规范化旧输入。添加缺失日期，缺省 `origin` 为 `agent`，不生成人员标签。未知历史作者保持未知。

捕获的创建意图绑定**实际创建的 `TFile` 和创建时的操作者**。只有同一文件重命名到允许路径时才转移意图，删除／替换时清除。署名会重新检查文件和捕获的操作者；外部导入不能只因复用路径而继承意图。公开的 `api.refresh({ identity: true })` 会转发选项，调用方可要求在刷新协作日志之外重新读取 Git 身份。

**文档属性**（`properties.js`，由 Identity 以 `api.properties` 提供）是整个套件统一的模型：标准顺序（`added`、`updated`、`created`、`Author`、`Agent`、`origin`、`status`、审阅相关字段、`orbit_*` 字段、`workspace`、`aliases`、`tags`、`cssclasses`、`sources`、`editor-width`，最后是 `orbit_related` 和 `orbit_published`）、Obsidian 属性类型、每类笔记（人工笔记、Agent 页面、成员看板页面、智能体文件）的必需和可选字段，以及它会并入标准字段的遗留字段（`orbit_author`、`author`、`authors`、`agent`、`agents`、`reviewed_by`、`reviewed_at`、`review_basis`）。从 0.1.0-dev.5 起，Identity 写入 front matter 时统一使用一种规范格式，即 Obsidian 自己的写法（`properties.plan`、`serialize`）。**规范文档属性**（`document.normalize`）一次整理一篇笔记，**规范全部文档属性**（`document.normalizeAll`）报告一个文件夹或整个仓库的情况，并可由维护者以一次提交应用；两者都绝不猜测日期或人员。

**改名的文档**（`path-moves.js`，由 Identity 以 `api.moves` 提供）由 Git 的改名检测加上本次会话中的改名（包括文件夹）推导得出：`resolve(path)` 给出原先位于 `path` 的文档的当前路径，`history(path)` 给出把它带到这里的移动，有新的移动时触发 `orbit-moves:changed`。看板任务的关联、决策的关联页面、评论讨论和通知都借助它跟随改名，不新增记录，移动也不发通知。见 [CONTRACT.md（英文）](CONTRACT.md#document-properties)。

Identity 自动管理 `团队/成员与分工/<alias> (@<login>)/` 及 `团队/进展汇报/周报/<alias> (@<login>)/` 成员／周报文件夹，并无需用户操作地创建两个受管理成员文件：`个人看板.md` 链接页和不含任务的 `任务与待办.md`。它们是 Orbit 管理的看板数据（`orbit_kind: personal-board`／`personal-tasks`、`Author: []`、一行中性的“由 Orbit 自动维护”提示），不是 Agent 撰写的正文：不带 `origin: agent` 或 Agent 横幅，新笔记署名也不会改动它们。如果扫描范围、Identity 本地排除或 Obsidian 的“已排除的文件”覆盖了它们，状态栏会说明原因，而不是静默失败。新任务使用成员专用的 `任务与待办.md`。别名变化只通过 **`app.fileManager.renameFile`** 重命名能证明受管理所有权的文件夹；要求启用内部链接更新，并检查同名冲突／所有权／路径／操作者，保护受影响的已打开或未保存笔记。不接管或覆盖已有手写文件夹、受保护路径或符号链接。中断后保留文件夹标记及 `Agent/collaboration/member-folders/` 映射，不保证多文件夹事务。详见 [Identity 保护规则](../orbit-identity/README.zh-CN.md#受管理成员文件夹)。

## 确定性的 Markdown 工作区

扫描器按扫描范围工作，使用 Markdown 语法和固定规则，**不是模型／AI 推理**。共享 `Agent/collaboration/settings.json` 默认值：

| 字段 | 默认值 |
| --- | --- |
| `version` | `1` |
| `watchedFolders` | `[""]`，新的扫描范围包含整个仓库中安全的 Markdown |
| `excludedFolders` | `["templates", "attachments", "tools", "memory", "guides", "materials", "collaboration", "Agent/templates", "Agent/attachments"]` |
| `rosterSource` | `""`，关闭 |
| 固定扫描限制 | `maxFiles: 5000`、`maxFileBytes: 1048576` |

这些默认值只在不存在 `settings.json` 时使用。已有显式配置保持不变，升级不会静默扩大或缩小扫描范围。文件夹条目是仓库相对前缀，不是通配符；看板的**扫描范围**对话框编辑共享包含／排除列表。受管理成员任务文档及早期 `Agent/collaboration/tasks/` 笔记独立于扫描范围被纳入，其他协作数据不作为任务输入扫描。**受保护路径、Identity 本地排除及 Obsidian 可用的排除 API 仍适用。** 隐藏段、不安全路径及私有／归档名称（`private`、`archive`、`archives`、`archived`、`私有`、`私人`、`归档`，不区分大小写）被阻止。排除设置无效或原文不安全／有冲突时停止操作，而不是扩大范围。物理路径别名不能绕过受保护的源文件夹，也不能越出仓库根目录。无效的扫描范围在修复并成功重新验证前持续阻止操作；后续扫描／刷新不会静默清除故障或恢复更宽的默认范围。被移除的共享设置须恢复并审阅。

**归档内容在所有地方都视为不存在。** 含 `Archive` 路径段的路径，或被 Obsidian“已排除的文件”覆盖的路径（`metadataCache.isUserIgnored`，例如 TeamHub 的 `Archive/`），不会进入扫描、查询、候选、计数、提及补全、评论、讨论、讨论页、提醒、通知或白板导出。归档笔记里的决策块只显示一张不可操作的只读卡片。原文移入归档后，其记录立即移出索引，历史只记录一条精简的 `moved-to-archive` 观察（仅含记录 ID）；这些原文上的讨论不再显示，协作日志条目保留不变。`includeArchived` 只显示带 `orbit_archived` 标记的记录。这项保护是内置的，不要把 `Archive` 加入 `excludedFolders`。Orbit Split View 可能列出的隐藏（点开头）路径会被扫描器、成员文件夹和所有仓库事件处理忽略。

- 已有待办保留在原 Markdown 中。结构化标题、嵌套列表、显式提及／唯一别名及 `#decision`、`#decision-needed`、`#决策`、`#待决策` 请求提供候选项上下文。代码／注释／链接及类似邮箱的文本不是指派。**显式提升提及会创建独立任务**：原文的文字和复选框状态保持不变，只多一个稳定的块 ID，这样之后修改提及时任务仍与它保持关联。
- 提及的归属按结构确定：标题上的 @提及覆盖整个章节，列表项上的覆盖其子列表，段落、标注块首行或整篇文档上的覆盖该块。只是继承提及的子块不再重复列出；其中的待办仍是独立任务，嵌套在该块之下。在已列出的提及块内，又提到其他人的正文也不再单独列出：这些人并入该块的负责人，而待办、已固定的块和 `#decision` 请求仍单独提取。标题会去掉开头提及留下的分隔符（`- @alice ：每天…` 的标题为 `每天…`）。Excalidraw 绘图不被扫描，`@orbit/sdk` 之类的包名也不是提及。记录包含 `source.structure`、`source.headings` 标题路径、`childIds` 及跨文件统计的已完成／总数 `progress`。文档的 `orbit_priority` 会被继承，Tasks 优先级表情（🔺 ⏫ 🔼 🔽 ⏬）设置待办的优先级。
- 新看板／Agent 任务是 `团队/成员与分工/<alias> (@<login>)/任务与待办.md` 中按状态分节的稳定 ID 受管理块；状态变化会把任务块移到对应标题下。每项任务下有一行易读信息，显示父任务、负责人、优先级、截止日期、关联文档（`文档：`，每项任务最多 20 个）及回到所接受提及的文档和标题的链接；任务评论以 `@login · 时间：内容` 列表项投影在 `评论：` 下，回复缩进。生成的标签使用中文，投影时间在所有设备上都使用团队时间（UTC+08:00）。接受提及时打开看板的“转为任务”对话框（标题、负责人、优先级、截止日期等；Agent 请求 `task.accept` 不经对话框，接受同样的 `values`）；也可以用“关联到任务”把提及关联到已有的成员任务（任务的 `mentions` 列表；请求 `task.link` 和 `task.unlink`），如果接受者是负责人，任务记入其本人文档；未分配的子任务存放在父任务所在的任务文档中。看板编辑器和“转为任务”对话框默认把截止日期设为一周后。带分隔标记的元数据／内容及主锚点保护无关手写正文；格式错误或有歧义时停止写入。早期 `Agent/collaboration/tasks/<uuid>.md` 笔记仍支持 frontmatter，要求主复选框的 **`^orbit-<uuid>` 与 `orbit_id`** 匹配。两种格式都不能拿无关复选框代替。
- 整篇笔记作为任务须显式设置 **`orbit_kind: document-task`**。`orbit_assignees`、`orbit_status`、`orbit_due`、`orbit_decision` 将指派、执行状态、截止日期及决策链接保存在 frontmatter。未显式加入时，指派／审阅可产生候选项，不会静默接受为执行任务。文档任务编辑保留正文及编辑审阅标记 **`status: review`**；缺省执行状态为 `backlog`，审阅、正文或决策链接均不推断执行状态或结果。无需主复选框。参阅 [Board 示例](../orbit-board/README.zh-CN.md#文档任务)。
- 行内待办支持标题／状态／人员编辑；高级字段属于受管理任务笔记、显式加入的文档任务或旧协作日志任务。受保护的 `document.update` 要求当前完整 `expectedHash`；普通文档可更新指派／优先级／决策链接／权限元数据，但执行状态／截止日期编辑须显式加入文档任务。工作流更新保留 `Author`（包括 `[]`）；操作者只作审计记录，不追加为贡献者。显式追加贡献者使用 `document.author`。受管理复选框／状态协调依据已观察到的变化，不猜测初始不一致的胜出值。
- 原文编辑检查**完整文档哈希**和选定块。持久任务／提及评论或决策链接（不包括独立文档评论）写入前先固定持久 ID，使用块锚点或整篇文档的 `orbit_document_id`；这是有意的原文编辑，不是整体转换，也不随意改选另一个相同段落。
- 原文写入在 **`Vault.process` 回调内**重新检查实际 `TFile`、路径／当前路径查找结果、当前扫描范围及捕获的操作者。原文移动、被替换或新被排除，扫描范围无效或操作者变化时停止写入。重复的未固定 ID 不会与已固定的同类项冲突，包括该项移动或文字改变的情况。
- 行内完成在可用时使用 **Tasks 7.2+ `apiV1.executeToggleTaskDoneCommand`**，由 Tasks 处理重复规则。缺少重复任务 API 时阻止完成重复任务，不做近似实现。Orbit 没有独立重复任务引擎，也绝不猜测缺失日期；截止提醒不会为工作排期。看板阻止完成重复任务笔记；请使用行内 Tasks 待办，不复制受管理笔记的身份。

从 0.1.0-dev.6 起，看板以四种布局显示任务：**列表**（默认，34 px 高的行排在可折叠的分组中）、**表格**（表头固定在顶部，点击列标题排序）、**看板**（按分组排成列的紧凑卡片）和**白板**。两行页首依次是页签、搜索、**筛选**、**显示**（布局、分组、排序及顺序、字段、密度、**显示已完成**、**显示已取消**）和该页签的主要操作，第二行是成员头像、**与我相关**、已启用筛选的标签和进度；较窄时收进**更多**，不再换行。状态、优先级、截止日期和负责人可就地修改；拖动行或卡片可更改分组字段并设为子任务，子任务缩进显示在父任务下，并显示已完成／总数进度。每台设备按页签和账号保存自己的显示选择（本地存储），没有选择的项使用团队默认。**任务／提及／审阅／决策／讨论**页分别提供任务、按文档分组的提及（整篇被指派的笔记是一行文档）、按状态分组（待审阅、需修改、已修改·待复审、已通过）的待审阅 Agent 页面、决策（未结束的决策、已结束、已归档）以及讨论主题，都是可折叠分组中的行，常用操作在指针移到行上时出现；每个页签各自保留成员筛选。讨论直接在每一行或卡片下方行内展开并嵌套回复，草稿由内存 Map 持有，共用评论协作日志而不另建存储。受管理 Markdown 评论投影是派生内容，每次协作日志刷新时按任务更新；手动修改后须审阅才能替换。这些是本地索引数据的视图，不是实时在线状态或仓库 ACL。Identity 另行根据这些数据生成本地提醒；视图不提供远程投递。

## 文档与选区评论

[Orbit Comments](../orbit-comments/README.zh-CN.md) 拥有 `CommentsService` 及全部讨论界面：正文旁页边中的便签（实时预览、源码模式和阅读视图）、放不下页边时原文旁的浮层（不再有评论侧栏）、文档／原文节气泡，以及 Board 和 Decisions 通过其 API 显示的行内讨论。未启用时，Identity 的 `api.comments` 为 `null`，Board 和 Decisions 不显示评论控件。看板的讨论页把文档、任务、提及／请求和决策讨论（包括主题缺失项）汇集到一个列表中，支持类型（任务、提及、决策、文档）、成员和文字筛选；主题像“提及”页一样按文档分组，点击后按[导航规则（英文）](CONTRACT.md#navigation-matrix)前往对应位置。每个讨论主题包含类型、标题路径、作者、被提及成员、评论数、最近活动、最新评论及与所选成员的关联。全部复用 `renderDiscussion` 和**同一个评论协作日志**。只有评论作者可编辑或删除评论。**删除**只是可**撤销**的软删除：仍有回复的已删除评论保留为“此评论已删除”占位。**永久删除**会先请你确认，再用删除回执把该评论连同回复（删除文档根评论时为整个讨论串）及这些评论的回应一起隐藏，同样可以**撤销**；记录仍留在仓库和 Git 中，删除者本人（或应其要求的 Agent）可以恢复。只有根评论作者可解决／重新打开。已解决的讨论串保留历史，重新打开前拒绝新回复。已归档决策的讨论只读。

Identity 以 `api.comments` 提供已注册的服务，包括 query/capture/add/edit/remove/undo/resolve/reattach/open/react/reactions，并显式检查评论／主题／父评论／原文版本。工作区使用**已有的共享扫描范围**自动索引所有允许的 Markdown 元数据，包括普通正文：新范围默认覆盖安全仓库，绝不静默扩大已有配置。文档评论不固定或改写任意源 Markdown。根快照保存完整原文／文本哈希、UTF-16 范围、引用及上下文；文字变化后讨论串跟随其段落：先用记录的确切位置，否则用引文和上下文中明显最佳的匹配，否则标为脱离／有歧义；共享的锚点提示把移动后的位置带到其他设备。不可变讨论串 ID 在会话内跟随同一文件的重命名。重载后或在另一设备上，讨论绑定到带其唯一既有文档 ID 的页面，否则绑定到捕获路径上的页面，即使该页面此后已修改；范围按[跟随文字（英文）](CONTRACT.md#following-the-text)的规则重新找到。本机未观察到的重命名可能要求本人明确重新关联。完整字段见[使用方协议（英文）](CONTRACT.md#document-comments-and-consumer-api)。

讨论在行内展开：直接位于看板的每一行或卡片以及每张决策卡片下方、任务详情中，以及文档讨论串的页边便签或浮层中。只有回复或新建评论时才出现输入框；它是 Obsidian 自带的嵌入式 Markdown 编辑器（实时预览模式，通过功能检测启用），回退方案是自动增高的文本框加原生实时预览；Cmd/Ctrl+Enter 发送，Escape 关闭输入框并保留草稿，不打断中文输入法输入。回复时输入框移到该评论下方。每级回复缩进一个头像列，最多缩进两级，更深的回复显示“↳ 别名”。讨论串会折叠：看板的行、卡片和对话框在一行摘要后只显示最新一条评论，讨论页在**展开全部 N 条评论**后显示最新两条，一条评论下超过两条的回复收在**展开其余 N 条回复**后。你自己评论的**更多操作**（⋯）中有**删除**；会连带回复或整个讨论串时，还有红色的**永久删除**。已保存评论使用受生命周期管理的原生 Obsidian Markdown／LaTeX 渲染，仅显示最新代次的异步输出，不插入原始 HTML。讨论及输入框样式位于 Orbit Comments 的样式表中，Identity 保留提及标签样式。在输入框中键入 `@` 会打开 Identity 的成员选择列表，其中的 **@所有人** 行插入 `@all`。选择文字立即显示操作，无需右键且不抢焦点；支持建议快捷键 `Mod+Shift+M`、指针及 Shift＋方向键。CM6 源码装饰为重叠范围叠放每位作者的成员色下划线；阅读选区／覆盖线要求完整节精确映射，否则安全拒绝。排除及脱离／有歧义／过期范围绝不使用猜测标记。宿主 `@codemirror/view`／`@codemirror/state` 保持外部模块，通过 `registerEditorExtension` 注册，不安装或打包副本。

**Like 和 Dislike** 使用独立、归操作者所有的 `reaction` 协作日志记录，ID 为 `<comment UUID>--<login>`，`value` 为 `like|dislike|neutral`。再次选择当前回应即撤回为中立。写入检查本人回应／评论／主题／原文版本，不修改他人评论。相同并发根选择收敛，不同值在本人明确解决／撤回前不计数，计数按成员去重。这不是决策选票或通知确认。`api.comments.react/reactions` 和 JSON `comment.react/comment.reactions` 共用原存储及容量限制。参见 [Comments 使用与限制](../orbit-comments/README.zh-CN.md#位置下划线与回应)。

Comments 只保存页边设置（`data.json`；Orbit Sync 共享时作为团队设置并即时生效）、本机是否显示已解决讨论的选择（本地存储，从 0.1.0-dev.5 起）及用于锚点提示的设备 ID（从 0.1.0-dev.5 起取自 Identity 的设备 ID），不保存恢复草稿。引用及上下文是共享协作日志数据；关闭视图／重载会丢失内存中的未保存草稿。页边便签和浮层不是原生 Word 评论、修订跟踪或 `.docx` 实现。2026-10-20 的隔离宿主检查覆盖了页边便签、下划线分层和草稿便签，2026-10-21 的隔离检查覆盖了改版及可撤销的两级删除（见[验收记录（英文）](../../docs/orbit-upgrade-verification.md)）。输入法输入、其他主题及多设备同步仍未经验证。

## 白板快照

看板的**更多操作 → 将可见条目导出为白板**导出筛选后的“任务”或“提及”，**不导出“决策”或“讨论”页**。每次按 [JSON Canvas 1.0 规范（英文）](https://jsoncanvas.org/spec/1.0/) 新建 **`Agent/collaboration/canvases/<uuid>.canvas`**，包含 **1–200 个查询所得的唯一任务／候选项 ID**。选择为空、超出上限、包含缺失项或冲突项时会被拒绝，已有白板绝不覆盖。要求有效操作者，且协作日志／工作区没有诊断问题。

原生文件卡片链接权威的源 Markdown 及现有块锚点；**没有锚点时，卡片显示整篇笔记**。旧协作日志任务使用文字说明，而不是原生原文卡片。只有依赖两端都纳入导出时，才生成有向依赖边。导出**不会**固定 ID、添加源锚点、接受候选项或写入任务。

**布局、说明文字和分组只是快照。移动卡片或编辑说明卡片不会分配成员或改变任务状态。** 编辑关联文件使用原生 Markdown 和正常索引，而非白板专用写入路径；说明／分组不会自动随原文编辑变化。再次导出生成新布局，不更新旧白板。查看文件须启用 Obsidian 的**白板**（Canvas）核心插件。Orbit 写入公开格式并正常打开文件，不使用未公开的 Canvas API。

使用最新 `workspace.query` 返回的 ID 调用 Identity 的 `api.request({ operation: 'workspace.canvas', ids, title })`，或用查询所得 ID 调用 Board 的 `api.exportCanvas(ids, { title })`。`title` 可选，API 默认为 `Orbit tasks`；提供时须非空白且不超过 160 个字符。看板自身的导出使用按界面语言生成的标题 `Orbit tasks`／`Orbit mentions & requests`（中文为 `Orbit 任务`／`Orbit 提及与请求`）。返回值为 `{ path, count, snapshot: true }`。每次操作重新获取对应 API。如果创建成功但历史记录失败，重试前检查错误中报告的文件；重试会另建一份快照。

## 决策与所有者意图

Decisions 提供 `/decision`、`/vote` 建议，也接受 `/决策`、`/投票`，并注册可由 Obsidian 核心 Slash commands 功能调用的命令。Markdown 围栏只含决策 ID。看板任务／候选项操作会打开 Decisions 预填好的**发起决策**对话框，看板的**新建决策**和 Decisions 的 `api.create` 打开同一个创建对话框，Agent `decision.propose` 则直接保存草稿；这样创建的决策会在 `Agent/collaboration/decisions/` 中获得引用笔记。所有者可以连同选票和讨论删除决策：它会从所有视图中消失，未被改动的引用笔记移到回收站，**撤销**（或之后的恢复）会把这些全部带回。所有者也可以归档决策：归档后结果和讨论仍可查看，但不再接受投票、评论或所有者修改，并单独列出，直到取消归档。Agent 页面的审阅决策会推动该页面的审阅：选择其**通过**或**需修改**选项会改变页面的状态和横幅。

**团队切换到决策格式 2 之前，已保存的定义即使处于草稿状态也不可变。** 在此之前，修改问题／选项／资格／模式／“其他”设置／法定人数／截止时间须新建提案。每位成员的设备都运行能读取[决策格式 2](CONTRACT.md#team-settings-and-decision-format-2)的版本后，维护者在 `Agent/collaboration/team.json` 中开启它，此后所有者可以直接修改定义。已投的票都会保留：在问题、选项、模式或“其他”设置修改前投出的票会被标记，相应投票人会被提醒重新查看并投票（修改截止时间、最少人数或投票人名单不会提醒任何人）；新定义不再接受的票（选项已删除、已关闭“其他”、单选投票中选了多项、投票人已不在资格名单中）在重新投票前不计入结果。格式 2 还能把决策关联到任务、页面和其他决策，并记录平票时拍板成员的选择。只有所有者开始、结束或重新开始投票；结束投票时按投票结果确定结论（见 [Orbit Decisions](../orbit-decisions/README.zh-CN.md)）。截止时间到达时不会写入任何内容：每台设备都根据自己已有的记录计算投票何时截止及其结果（`decisionState`，见[计算出的投票状态（英文）](CONTRACT.md#computed-vote-state)），平票由拍板成员的选择决定；在决策格式 2 下，截止时无人投票或投票人数不足的投票每次顺延 3 天。把已结束的结果应用到关联任务，是独立的经审阅／确认的所有者操作；多数票、法定人数、截止时间、链接或扫描器绝不自动执行。

决策 `priority` 可选 `none`、`low`、`medium`、`high`、`urgent`，既有记录缺省时为 `none`，之后**只有所有者**可以更新，不属于不可变投票定义。卡片显示优先级标签，不展示原始哈希／UUID；复制引用仍是明确操作。任务／决策的 `permission` 缺省为 `team`，另支持 `participants`／`owner` 及明确 `editors`，作为本地编辑保护。文档在 frontmatter 中使用相同取值的 `orbit_priority`、`orbit_permission`（缺省为 `team`）和 `orbit_editors`，通过 Identity 的**设置文档优先级与权限**或看板的**文档属性**设置：有编辑权限的人都可修改优先级，只有所有者可修改权限或编辑者；提及继承所在文档的优先级。这些控件**不是 ACL**，绝不放宽决策所有权、定义规则及本人选票规则。

在**最终任务写入**时，决策应用重新检查实时提供者、捕获的操作者／所有者及已审阅的决策头事件。提供者重载、所有者变化或更新的决策版本都会停止应用，而不是仅依赖先前审阅。这些是本地写入保护，**不保证分布式事务**；任务编辑与意图／完成历史分别写入。

选票是透明、归操作者所有的记录，含本人的“其他”文本。更新／撤回保留旧输入。无效、冲突及已撤回选票不计入结果；法定人数按人而非选择次数统计。离线结束**不是全局截止屏障**：迟到选票可能是在该设备看到结束之前投出的。客户端时钟不是可信服务器时间。正式结论前须同步、解决冲突并审阅；结果是所有者声明，不是冻结／签名的统计。

## 本地提醒

可选的 [Orbit Notify 适配器](../orbit-notify/README.zh-CN.md) 读取同一收件箱，提供带本机横幅测试的 macOS／Windows 原生横幅、分**动态**和**待办**两个标签页的右侧栏收件箱（已读动态收进**已读**组；待办保持原位，由你手动归档；渲染内容摘录）、延后（**稍后提醒**），并在每条待办上提供完成它的操作（审阅意见、**完成**、**设置截止日期**、**转为任务**、投票或回复）。它还以只读命令读取仓库的 Git 历史（`git-history.js`、`activity.js`）：其他成员的提交到达后，连同发送者通知每位成员与其有关的事，例如提及（包括 `@all`）、分配给其的任务、对其文字或页面的评论、回复、对其文字的编辑以及决策结果。Agent 会话可以用 `notify.review` 请操作者审阅已完成的工作。连续的更新在每次刷新中合并为一条收件箱条目和一个横幅。同一账号的每台设备显示相同的历史：提交按 Orbit Sync 的会话尾注（没有尾注时按作者和时间）分组为编辑改动，仍在编辑中的改动暂缓到完成后再通知，新设备会安静地载入最近 30 天的动态。已读、待办归档、稍后提醒和已送达的横幅属于[账号状态（英文）](CONTRACT.md#account-state)；让重放保持安静的投递回执仍保存在本设备的 `data.json` 中。维护者提交的[发布记录（英文）](CONTRACT.md#release-records)会变成一条动态和一条带**复制更新提示词**的更新待办，直到本设备运行该版本。不增加居中弹窗回退、Git 写入、Git 传输或后台推送服务器，实际可见性由系统权限与专注设置控制。其构建生成的原生模块来自 `Pi/pi-notify/shared/notification.js`，不维护第二份实现。Identity 的 `remindersEnabled` 控制状态提示；Notify 另有自己的横幅开关。参见[通知协议（英文）](CONTRACT.md#notifications-and-git-activity)和[设计说明（英文）](../../docs/orbit-notifications-design.md)。

Identity 管理 **ReminderService**：应用内收件箱、**提醒：…**（Reminders: …）状态计数及新条目状态提示，**不自动弹出提醒 Notice**。这个计数是没有 Orbit Notify 时的备用显示：Notify 运行时它隐藏，由 Notify 的 **待办 …**（To-do …）计数（其待办标签页中未完成的待办数）代替。使用 **Orbit Identity: 查看我的提醒**（Show my reminders）打开收件箱；启用 Orbit Notify 后，该命令会打开 Notify 的收件箱。在 Identity 自己的收件箱中，**打开条目**（Open item）将 `task` 提醒交给 Board、`decision` 交给 Decisions、`document` 交给 Comments 插件打开，`page` 提醒直接打开其页面。**标为已读**（Acknowledge）会在该账号的每台设备上消除该版本提醒。Identity 的 **`remindersEnabled` 默认为 `true`**（Orbit Sync 共享时是团队设置），控制新条目状态提示及其 `shown` 回执；关闭后收件箱及待处理计数仍可用，不改变共享状态。明确操作的错误／验证 Notice 属于独立反馈，仍保留。

服务在协作变化、带 `orbit_reviewers` 的页面 front matter 变化及每分钟定时器触发时，检查**当前 Git 操作者**本地可用的索引／协作日志记录：

- 有效指派及显式提及／决策请求候选项；不自动将候选项接受为任务。
- 没有截止日期的已指派任务：**截止日期待确认**（Deadline needs confirmation），不编造或写入日期。
- **三天内**（包括今天）到期或已逾期的已指派任务：**即将到期**／**已逾期**（Due soon／Overdue），条件仍满足时使用每日本地日历提醒键。
- 带 **`status: review`**、已指派且未归档的整篇文档记录：待编辑审阅，**即使执行状态已完成／已取消仍提醒**。编辑审阅与执行状态分开；归档记录被排除。
- 投票尚未截止时，有资格、尚无有效未撤回本人选票的参与者，以及选票受修改影响的投票人（`decision-edited`：在问题、选项、模式或“其他”设置最近一次修改前投出，或新定义不再接受）；草稿的所有者收到处理提醒。这些提醒都依据[计算出的投票状态（英文）](CONTRACT.md#computed-vote-state)。在决策格式 2 下，截止时无人投票或投票人数不足的投票每顺延一次 3 天，都会把新的截止时间告诉拍板成员（`team.json` 中的 `tieBreaker`，未指定时为所有者；`decision-unanswered`）。投票截止后，平票等待拍板时提醒拍板成员（`decision-tie`）；格式 2 开启之前，无人投票或投票人数不足的投票保持等待，也会提醒拍板成员；所有者和有资格的成员收到 `decision-ended`（“投票已截止，点击查看结果”），提醒中从不写出结果。Agent 页面的审阅决策不产生这些提醒，下方页面的审阅提醒就是这次审阅唯一的待办；处于审阅中的页面通过 `orbit_review_decision` 关联的决策，以及标题以 `审阅：` 开头、选项恰好为 `approve` 和 `revise` 的决策，都算作审阅决策。提醒从不投票、结束投票、记录结论或应用结果。
- 他人在未删除、无冲突的任务／决策／文档评论中通过显式登录名／无歧义别名或 `@all` 进行的提及，也包括选区主题。文档／选区提醒要求 Orbit Comments 的评论服务提供已验证、当前允许的原文绑定，且根评论未解决、无冲突。缺少服务／绑定时不生成这些提醒；不推断原文重新关联或编辑。
- 允许访问、未归档的待审阅 Agent 页面（`origin: agent`、`status: review`、`orbit_reviewers`）：页面待审阅时，每位审阅人收到 **Agent 页面等你审阅**（Agent page waits for your review）；每轮修改完成后，每位审阅人收到一次 **页面已修改，等你复审**（Revised page waits for your re-review）；要求修改期间，每位作者收到 **审阅人要求修改你的页面**（Changes were requested on your page）。审阅进入下一步时，对应提醒消失。这类页面只显示这一条审阅提醒，不再另显示文档审阅提醒。

冲突记录被排除；阻止操作的设置／工作区／协作日志诊断会使收件箱不可用。操作者／扫描范围失效及诊断错误会立即清空并重新渲染已打开的收件箱，避免保留旧操作者内容。其他成员只有在共享数据通过外部同步到达其设备、且运行 Obsidian／Identity 后，才会收到自己的提醒。**不实现推送、邮件或离线远程投递。多设备投递／验收仍未经验证。** 本地轮询不是同步或投递证明。

Agent 请求 **`reminders.list`** 和 **`reminders.ack`** 访问同一收件箱。列表 `kind` 为 `task`、`decision`、`document` 或 `page`；文档／选区评论提及使用 `document`，Agent 页面审阅使用 `page`，整篇文档任务／审阅提醒仍使用 `task`。每行都带有 `category`，审阅行还带有 `review`（状态）和 `round`（轮次）。提醒 ID 按对象保持稳定（每项任务指派、文档审阅、投票、草稿和评论提及各一个，审阅页面按页面、状态和轮次各一个，平票或无人回应的投票按决策和截止时间各一个，受修改影响的选票按决策和修改各一个）；只有即将到期、已逾期和到期决策提醒每日更新。已转为任务或已被决策关联的提及／请求、已归档的决策和审阅决策，不再单独产生提醒。本次升级一次性改变了 ID，因此升级前已确认的提醒可能再出现一次。已展示／已确认回执是保存在 `Agent/collaboration/accounts/<login>/identity--<device>.json` 中的[账号状态（英文）](CONTRACT.md#account-state)，因此在该账号的每台设备上都有效；它们不含内容，但每位成员都能读到，保留 180 天（提醒仍在列表中时会续期）。每台设备会把它早先的 **`<config>/plugins/orbit-identity/reminders.json`** 中的回执复制一次，并保留该文件不变，直到“重建缓存并清理”将其删除（0.1.0-dev.5）；没有设备 ID 的设备继续使用该文件。`shown` 记录新条目状态提示，不证明收件箱条目已读。确认不完成工作、不清除审阅、不投票，也不证明其他成员收到提醒；记录变化和每日截止键可产生新提醒。删除回执可能让旧提醒重新出现。请求／结果及回执限制见 [CONTRACT.md（英文）](CONTRACT.md#local-reminder-service)。

## 存储、历史与迁移

| 仓库位置 | 职责 |
| --- | --- |
| `Agent/collaboration/events/` | 成员、旧任务、评论、本人回应、共享视图、决策和选票的不可变 UUID JSON 协作日志事件；新事件写在这里。只有打包流程会在历史记录包写入并读回核对之后移除事件文件；删除只是隐藏记录。 |
| `Agent/collaboration/packs/` | 已完结的协作日志主题的不可变历史记录包（正文 `<uuid>.json`，索引 `<uuid>.index.json`）：已结束或草稿状态的决策、已解决的文档讨论串和删除记录（任务的讨论串从不移动）。启动时只读取索引；需要某些记录时才读取正文；写入已打包的主题前，会先把它的事件写回松散文件（见[分层存储与容量（英文）](CONTRACT.md#storage-tiers-and-capacity)）。旧版本不读取此文件夹。 |
| `Agent/collaboration/purged/` | 不含内容的删除回执（`{schema, id, actor, at, entities}`）：记录谁在何时删除了哪些记录，从不包含其文字。它们是共享协作记录；设备收到回执后即隐藏被删除的记录，恢复时移除回执。 |
| `Agent/collaboration/flags/` | 不含内容的记录标记；`archived` 把一项决策设为只读并单独列出，直到其所有者取消归档；`tiebreak`（决策格式 2）记录拍板成员对平票投票的选择。2026-10-21 之前的构建会忽略此文件夹。 |
| `Agent/collaboration/team.json` | 团队设置：拍板成员和决策格式；每位成员都准备好后，由维护者切换到格式 2（见[团队设置](CONTRACT.md#team-settings-and-decision-format-2)）。文件指定了拍板成员时，只有该成员可以修改它。文件缺失或无效时使用格式 1，并沿用本设备上一次读到的有效拍板成员（从未读到过时不指定）；文件缺失期间，只有该拍板成员可以重新写入它。 |
| `Agent/collaboration/devices/` | 每台成员设备一条就绪记录（`<login>--<device>.json`：登录名、设备 ID、版本、决策格式、时间），记录缺失或版本变化时由 Identity 写入。 |
| `Agent/collaboration/index/` | 0.1.0 之前的版本按观察者写入的派生快照，包含原文上下文；从 0.1.0 起，每台设备把自己的快照保存在 `<配置目录>/plugins/orbit-identity/index/`；从 0.1.0-dev.5 起，任何版本都不再读取这个文件夹，在过去 30 天有记录的每台设备都运行 0.1.0-dev.5 或更新版本后，“重建缓存并清理”中维护者的一步会删除它（[索引快照（英文）](CONTRACT.md#index-snapshots-and-observation-history)）。 |
| `Agent/collaboration/diagnostics/`、`catalog.json`（结构 2：`log/diagnostics/`、`catalog.json`） | 从 0.1.0 起的[诊断记录（英文）](CONTRACT.md#diagnostics)（每台设备每月一个 JSON Lines 文件），以及维护者设备写入的[存储目录（英文）](CONTRACT.md#store-catalog)。 |
| `Agent/collaboration/accounts/` | [账号状态（英文）](CONTRACT.md#account-state)：`<login>/<namespace>--<device>.json`，只由文件名中的设备写入，读取时按“最新写入优先”合并。包括 Identity 的提醒回执和新手指南的状态（`identity`）、Notify 的已读、待办归档、快照、稍后提醒和团队动态的上次查看（`notify`），以及该账号打开的标签页（`workspace`）。不含内容，但每位成员都能读到。 |
| `Agent/collaboration/boards/`（结构 2：`state/boards/`）、`log/explorer/`（结构 2） | 从 0.1.0-dev.5 起：看板的[白板位置（英文）](CONTRACT.md#whiteboard-positions)，每台设备一个文件，以及 Orbit Split View 的更改历史，每台设备每月一个文件（结构 1 中仍在 `.split-explorer-history/`）。每台设备只写自己的文件，Orbit Sync 从不为它们产生冲突。 |
| `Agent/collaboration/releases/` | [发布记录（英文）](CONTRACT.md#release-records) `<tool>-v<version>.json`，安装某个版本时由维护者写入并提交；Notify 把每条记录变成一条动态和一条更新待办。 |
| `Agent/collaboration/history/` | 仅追加的意图、完成和观察记录。各设备超过 30 天的记录会移入 `history/packs/`（正文和索引），见[历史记录协议（英文）](CONTRACT.md#index-snapshots-and-observation-history)。 |
| `团队/成员与分工/<alias> (@<login>)/任务与待办.md` | 新任务的权威来源：成员状态节中的稳定 ID 任务块。 |
| `团队/成员与分工/<alias> (@<login>)/个人看板.md`、`团队/进展汇报/周报/<alias> (@<login>)/` | 个人看板链接及受管理周报文件夹。 |
| `Agent/collaboration/member-folders/` | 所有权映射及可恢复的文件夹操作；与文件夹标记一同保留。 |
| 扫描范围内带 `orbit_kind: document-task` 的 Markdown | 显式加入的整篇文档任务；执行字段存于 frontmatter，保留原正文及编辑审阅。 |
| 带 `origin: agent` 和 `orbit_reviewers` 的 Agent 页面 | front matter 中的审阅状态（`status: review`、`orbit_review`、`orbit_review_round`、`orbit_review_decision`），以及正文首行的红色 `> [!danger] Agent 撰写 · …` 横幅，两者都由 Identity 的审阅服务写入（见 [Agent 页面审阅（英文）](CONTRACT.md#agent-page-reviews)）。 |
| `Agent/collaboration/tasks/` | 早期逐任务 Markdown 笔记，仍可读取，不静默迁移。 |
| `Agent/collaboration/decisions/` | 生成的提案引用笔记，不是第二套定义存储。删除决策时，未改动的引用笔记会移到回收站；恢复决策时会重新创建它。 |
| `Agent/collaboration/canvases/` | 新建的 JSON Canvas 1.0 白板快照，含关联原文文件、说明文字、分组及已纳入项之间的依赖边。 |
| `Agent/collaboration/members.json` | 可选名册来源的派生快照，不是自行加入证据。 |
| `Agent/collaboration/settings.json` | 共享扫描范围／名册设置。 |
| `.orbit-collab/events/` | 仍读取的旧协作日志；已验证事件逐字节镜像到新目录，原件保留。 |
| `<config>/plugins/orbit-identity/data.json` | 偏好（Orbit Sync 共享时是团队设置，即时生效；0.1.0-dev.12 之前的构建还保存 `creation-baseline.json`，之后的构建会忽略它），绝不是共享操作者覆盖。 |
| `<config>/plugins/orbit-identity/reminders.json` | 早先版本的提醒回执，复制到账号状态一次后保持不变，直到“重建缓存并清理”将其删除（0.1.0-dev.5）；在没有设备 ID 的设备上仍是回执的存放处。不是共享投递或接受证据。 |
| `<config>/plugins/orbit-identity/journal-cache/`、`rollover.json` | 从 0.1.0-dev.5 起：本机已解析日志文件的缓存，让启动时不必读取未变化的文件，以及本机上一次把已关闭任务分卷到季度页面的时间。只在本机，从不进入 Git。 |
| `<config>/plugins/orbit-identity/index/sources.cache.json`、`snapshots/moves-index.<device>.json` | 从 0.1.0-dev.12 起：本机对扫描范围内笔记的解析缓存（重启后立即显示上次的任务列表，只重新读取期间改过的笔记；其中包含扫描范围内笔记的摘录），以及本机的文档移动索引和从 Git 读取的生命周期事实（启动时只读取更新的提交）。只在本机，不要放进 Git 或外部同步；**重建缓存并清理** 会删除二者。 |
| `<config>/plugins/orbit-board/data.json` | Orbit Board 的团队默认显示（Orbit Sync 共享时是团队设置）：布局（从 0.1.0-dev.5 起还有白板，从 0.1.0-dev.6 起还有表格）、分组、每个页签的排序，以及从 0.1.0-dev.6 起的顺序、字段、密度、**显示已完成**和**显示已取消**，此外还保留旧版本仍会读取的旧键。从 0.1.0-dev.6 起只有维护者设备上的**设为团队默认**会写入它。 |
| Obsidian 本地存储 `orbit-board-view:<login>` | 从 0.1.0-dev.6 起：本机为该账号保存的看板显示选择，按页签区分（布局、分组、排序、字段、密度、筛选、**含 @all**、折叠的分组）；从不写入 `data.json`、Git 或同步。 |
| `<config>/plugins/orbit-comments/data.json` | Orbit Comments 的设置（Orbit Sync 共享时是团队设置，即时生效）：页边、页边折叠和页边宽度。从 0.1.0-dev.5 起，页边是否显示已解决讨论由每台设备自己选择（本地存储 `orbit-comments-show-resolved`），已停用的 `listFilter` 和 `listSort` 不再保留。 |
| `<config>/plugins/orbit-notify/data.json` | Orbit Notify 的通知状态（schema 3）：偏好（Orbit Sync 共享时是团队设置），以及本设备的投递回执、合并时间、Git 读取位置、动态格式和收件箱，不含笔记或评论文字。 |
| Obsidian 本地存储 `orbit-notify-device` | Notify 在本机为该仓库保存的横幅测试回答、已迁移到账号状态的登录名、已显示待办的标题，从 0.1.0-dev.5 起点击通知后在哪里打开和启动时是否打开团队动态，以及从 0.1.0-dev.6 起团队动态的分组、筛选和折叠的分组；不是文件。 |
| Obsidian 本地存储 `orbit-changes-seen`、`orbit-changes-display` | 本机为该仓库记录的成员上次查看某篇笔记改动的时间（按账号和笔记），以及从 0.1.0-dev.6 起改动视图的显示选择（**含属性**、**并排**）；不是文件。 |
| `<config>/plugins/orbit-sync/device.json`、`config-state.json` | Orbit Sync 的本机设置、保存的 Obsidian Git 原值，以及设置同步的状态（包括受信任的维护者）；从不纳入 Git。 |
| `.git/orbit-sync/held-merges.json`、`held-aside/`、`held-conflicts/`、`access-last.json`、`access-audit.json` | 从 0.1.0-dev.6 起，在 Git 文件夹内：拉取开始但尚未完成的合并（合并进被保留的笔记，以及等待输入停顿的打开笔记）和被保留移动的配对、拉取期间暂时移开的被保留文件、被保留修改的冲突记录（直到修改同步出去）、成员设备上最后读到的编辑规则，以及维护者设备上对越过编辑规则的拉取提交的检查（[提交时执行编辑规则（英文）](CONTRACT.md#edit-rules-at-commit-time)）。从不进入笔记库、Git 历史或同步。 |
| `<Tools>/obsidian/sync.json`、`<Tools>/obsidian/plugins/`、`<Tools>/obsidian/layout.json`、`<Tools>/obsidian/protection.json`（`Tools/` 或 `tools/`） | Orbit Sync 的[团队设置（英文）](CONTRACT.md#team-settings)：同步策略、共享的插件设置值、维护者的侧栏布局（见[团队布局（英文）](CONTRACT.md#team-layout-and-account-tabs)）和[受保护的路径（英文）](CONTRACT.md#protected-paths)；只有维护者可以修改。 |
| `<Tools>/obsidian/access.json`、`<Tools>/obsidian/projects.json` | 从 0.1.0-dev.5 起：团队的[文件夹负责人与权限（英文）](CONTRACT.md#owners-and-permissions)，以及 [Orbit Projects（英文）](CONTRACT.md#orbit-projects-in-the-suite)把项目文件夹绑定到 GitHub 仓库的设置；只有维护者可以通过 Identity 和 Orbit Projects 修改。从 0.1.0-dev.6 起 Orbit Sync 读取维护者提交的 `access.json`，规则启用时把它不允许的成员修改保留在成员设备上。 |
| `<config>/plugins/orbit-split-explorer/data.json` | Orbit Split View 的设置：Orbit Sync 共享时是团队设置，设备专属的 `author` 和 `history` 除外。 |
| `<config>/plugins/orbit-diagrams/data.json` | Diagrams 的设置：Orbit Sync 共享时全部是团队设置。 |
| `<config>/plugins/orbit-tweet-card/data.json`、`cache.json` | Orbit Cards 的设置（Orbit Sync 共享时是团队设置；TeamHub 中缓存大小和刷新间隔按设备保存），以及从 0.1.0-dev.5 起保存在 `cache.json` 中、只留在本机的卡片缓存。 |
| `<config>/plugins/orbit-projects/data.json`、`cache.json` | Orbit Projects 的设置（只有 API 地址是团队设置）和本机的 GitHub 回答缓存；粘贴的 GitHub 令牌只保存在 Obsidian 的密钥存储中。 |
| Obsidian 本地存储 `orbit-identity-device` | 本设备的随机 ID，用作 `Agent/collaboration/devices/` 中就绪记录及本设备账号状态文件的名称；不是文件。 |
| Obsidian 本地存储 `orbit-identity-team` | 本设备上一次从 `team.json` 读到的有效拍板成员，在该文件缺失或无效期间使用；不是文件。 |

两处协作日志中的相同 UUID 相同事件会去重，不重复计数；不同副本阻止写入，须保留并审阅。迁移不删除旧文件夹，也不把旧任务转换为 Markdown。身份有效时，启动可创建受管理存储、镜像事件及持久化派生索引；“加载始终不写任何内容”的旧假设不再成立。

外部原文历史用 **`observedBy` 和 `actor: null`** 记录观察者，不伪造 Git／导入／手动变化的作者。显式插件操作记录操作者，并在适用时记录意图／完成对。中断操作可能留下意图而没有完成；重试前查看当前原文／历史。**索引是派生数据，历史仅追加。** 编辑任务笔记不会擦除旧的原文快照。

### 因果冲突与容量

协作日志事件包含协议版本、实体／ID、操作者登录名、ISO 时间、因果父事件和字段补丁。覆盖依据因果关系，而不是时钟排序。独立字段合并；不同并发值保持显式冲突，不计入数量／选票统计。兼容的同时首次成员卡片／选票／回应保留所有根事件：同值收敛，异值须解决。

解决操作观察所有当前头事件，并提供全部冲突字段。本地协作日志写入串行化，对已审阅版本使用预期头事件保护。损坏、未知字段／协议、缺失父事件、意外文件、无效的删除回执或记录标记和 Git 冲突标记会阻止写入。内存中最后完整的协作日志快照可带诊断继续读取，但重启不能从无效数据重建它。不得自动选择“ours/theirs”、删除事件来隐藏故障，或把原生文件编辑视为分布式事务。

限制：**单个协作日志事件 64 KiB**；只有活跃条目（可见记录的松散事件）达到 **50,000 条**时才停止写入新事件；单条记录拒绝第 1,001 个事件；事件更多的记录也不会导致加载失败（超过 1,000 个事件时只读，超过 5,000 个时略去并给出提示）。协作日志的大小不会导致加载失败：已完结的主题会移入历史记录包，需要时才载入（见[分层存储与容量（英文）](CONTRACT.md#storage-tiers-and-capacity)）。达到上限时仍可结束决策、解决或删除评论，也仍可删除、归档和打包；其中删除和打包能腾出空间。协作日志每五秒及聚焦时轮询，只读取新增或改动过的文件；Markdown 随扫描范围内的文件事件／显式扫描更新。

## 本地 Agent CLI

`agent.mjs` 是本地桥接程序，**不是无头 Obsidian 替代品**。它需要运行中的桌面 Obsidian、已启用且在 PATH 上可用的 `obsidian` CLI，以及当前 Identity 插件；`decision.*` 还需要 Decisions，`notify.*` 还需要 Notify，`sync.*` 还需要 Orbit Sync，从 0.1.0-dev.5 起 `projects.*` 还需要 Orbit Projects。请求使用与界面相同的本地操作者、路径检查、所有权和版本保护；桥接程序不调用模型。

将以下示例请求保存为 `request.json`：

```json
{"operation":"workspace.query","member":"@me"}
```

在本目录执行，把示例替换为**精确的已注册仓库名称**和该仓库的**绝对根路径**：

```sh
node agent.mjs --vault "Example Vault" --path "/absolute/path/to/vault" --input ./request.json
```

三个参数都必填。桥接程序先向 Obsidian 查询所选仓库的路径，比较解析后的根目录，再发送请求，仅有注册名称不足够。它输出 JSON 结果或错误；宿主没有返回结果时，重试写入前先检查 Obsidian，因为操作可能已成功。结果以文件形式写在请求副本旁边，最后、原子地写出；CLI 可能在慢请求结束前就返回，桥接程序因此最多等两分钟读取结果文件。请求／结果文件包含笔记文字时应保持私有。

请求文件须为 UTF-8 编码的 JSON，最大 1 MiB。请求文字从不经过 `obsidian` CLI，因为 CLI 可能把长参数中的非 ASCII 文字变成 U+FFFD：Obsidian 读取一份私有临时副本（用后删除），先校验其 SHA-256，插件才收到请求。因此内容逐字节送达，否则请求以 `[damaged]` 失败，不写入任何内容；见[传输规则（英文）](CONTRACT.md#agent-querywrite-interface)。自己调用 `obsidian` CLI 时，也不要把长文字或非 ASCII 文字放进参数。

显式创建使用 `document.create`（默认 `Author: []`，操作者仅作审计记录），追加贡献者使用 `document.author`，受保护的 frontmatter 编辑使用 `document.update`；确定性索引使用 `workspace.query`／`workspace.scan`，[白板快照](#白板快照)使用 `workspace.canvas`，受保护编辑／接受使用任务操作，提案及主动所有者操作使用决策操作。`reminders.list`／`reminders.ack` 查询或确认当前操作者的[本地提醒](#本地提醒)，绝不代表共享完成状态或远程回执。`notify.review` 请操作者审阅已完成的工作（一个横幅和一条“动态”），`notify.list` 读取通知收件箱；从 0.1.0-dev.7 起，`notify.stats` 读取最近 7、30、90 或 365 天的[团队统计（英文）](CONTRACT.md#team-statistics-010-dev7)（按成员和整个仓库逐日计算的数字、活跃度评分、关键词和成员之间的关系）；供审阅的 Agent 页面应带 `origin: agent`、`status: review` 和 `orbit_reviewers`。`review.list` 和 `review.timeline` 读取审阅，`review.request` 为页面创建审阅决策（从 0.1.0-dev.6 起，Agent 修改过的已通过页面也会回到“待审阅”并进入新的一轮），`review.revised` 报告修改已完成；Agent 从不通过审阅或要求修改。从 0.1.0-dev.5 起，`access.get` 和 `access.check` 读取[负责人与权限（英文）](CONTRACT.md#owners-and-permissions)（`access.set` 和 `access.remove` 只供维护者使用），`board.layout.get` 和 `board.layout.set` 读写白板位置，`document.normalizeAll` 报告不规范的 front matter，`maintenance.status` 和 `maintenance.clean` 查看并执行“重建缓存并清理”，`history.compact` 整理旧的任务历史（维护者），`projects.list` 和 `projects.status` 读取 Orbit Projects 的绑定和连接状态；从 0.1.0-dev.6 起，`sync.access` 列出 Orbit Sync 因编辑规则保留的修改，并可放弃、恢复或继续保留其中一项。[CONTRACT.md（英文）](CONTRACT.md) 定义所有请求字段、所需当前 `expectedHeads`／任务版本、默认值和失败语义。不要把编辑派生 JSON 索引当作另一套 API，也不要让扫描器推断作者／决策。没有任何请求可以删除评论或决策：这只能在界面中进行，或通过 Identity 的 `api.purge`；清理类请求只删除缓存、残留文件和已在历史包中的记录。`journal.receipts` 列出删除记录，`journal.restore` 撤销操作者本人的删除，只能应用户要求使用。

## 构建、安装与分发

开发需要 **Node.js 22.19+**，无需下载包／构建依赖。运行需要 **Obsidian 桌面版 1.5.0+** 及 Identity 可调用的 Git。不支持移动端；白板／Tasks／Bases／CLI 需要对应可选宿主功能。查看须启用白板核心插件，Tasks 仍为可选依赖，原生 Bases 集成通过功能检测启用，不提高最低宿主版本。

在源码仓库根目录执行：

```sh
node Obsidian/orbit-collab-core/build.mjs
```

套件的开发、调试、修复和升级遵循其[开发规范（英文）](docs/development.md)：每一轮先收集证据，并行工作前先定好协议，在隔离环境中做端到端测试，然后安装、发送分发通知并写双语修复记录。构建器从 `src/plugin.js` 打包 `plugins.mjs` 中的每个插件；全部十个插件都要构建，包括 Orbit Split View 和 Diagrams。

按各插件文档使用安装器，或将其 **`main.js`、`manifest.json`、`styles.css`** 复制到 `<vault>/<config>/plugins/<id>/`。替换前禁用插件，将已安装的使用方与 Identity 同时更新，然后先启用 Identity，再启用使用方。不要把本核心目录或源码适配器当插件安装。各插件自带的安装器不会启用插件或修改 Git／同步设置；下面的一步安装程序会启用它安装的插件，但不修改任何 Git 或同步设置。使用稳定副本，保留本地安装链接／配置。

**一步安装程序（0.1.0）。** `Obsidian/installer/` 中有 `install.sh`（macOS 和 Linux；在 Mac 上可双击 `Install-Orbit.command`）和 `install.ps1`（Windows PowerShell 5.1 及以上；可双击 `Install-Orbit.cmd`）。它们从 Obsidian 的 `obsidian.json` 中找到笔记库（或使用 `--vault`），确定要安装的版本（最新版、加 `--pre` 时包含开发版，或用 `--version` 指定），只通过 HTTPS 下载，解压之前用发布版的 `SHA256SUMS` 核对每个压缩包，只接受预期插件的三个构建文件，安装到 `<vault>/.obsidian/plugins/<id>/` 而不动 `data.json`，把插件加入 `community-plugins.json`，任何一步失败都会全部恢复原样。它们不需要管理员权限；Obsidian 打开着该笔记库时会等待（使用 `--yes` 时直接停止），并提供 `--dry-run`、`--offline <文件夹>` 和 `--uninstall`（保留设置）。在团队笔记库中（有 `Tools/obsidian/sync.json` 或 `collaboration-plugins.json`，或 `.git/orbit-sync/` 中有 Orbit Sync 的状态），它们什么也不改，因为团队的构建由 Orbit Sync 带来：维护者可以用 `--team-vault` 仍然安装，而 `--uninstall` 在这里从不执行。要安装比笔记库中更旧的构建，需要 `--downgrade`。每个版本都拒绝装进含有另一个版本的笔记库，安装、升级和卸载都一样：Orbit in Obsidian 团队协作版在运行 Orbit in Obsidian 个人效率版的笔记库（有 `orbit-personal` 或 `orbit-pdf`）中停止，因为两个版本共用三个插件 ID；提示信息会说明如何先移除另一个版本（`--edition personal --uninstall`）。每个文件都先写入旁边新建的临时文件，之后再检查结果是普通文件；python3 以隔离模式（`-I`）在它们自己的临时文件夹中运行。私有仓库需要 `GITHUB_TOKEN`、`GH_TOKEN` 或已登录的 GitHub CLI；令牌只发送给 api.github.com，从不出现在命令行上。`node Obsidian/installer/package-release.mjs --out <仓库之外的文件夹> --label <版本>` 生成一个发布版的全部附件：每个插件一个确定性的 `<id>-<label>.zip`、四个脚本、`orbit-installer-macos-linux.zip`、`orbit-installer-windows.zip` 和 `SHA256SUMS`。校验和能发现损坏或不完整的下载；它们来自同一个发布版，因此不能防范发布版文件被整体替换。在团队笔记库中，之后由 Orbit Sync 让每位成员保持在维护者提交的构建上。

外部 Git／同步分发应明确纳入共享协作记录和相关 Markdown，每个插件只放行上述三个分发文件。使用 Orbit Sync 时，团队设置以 `tools/obsidian/sync.json`、`tools/obsidian/plugins/<id>.json` 和 `tools/obsidian/layout.json` 分发；维护者的设备会在 `.gitignore` 中维护一个受管理区块，逐个放行共享的 Obsidian 文件（已启用插件的构建、当前主题、已启用的 CSS 片段，以及共享的设置文件 `app.json`、`appearance.json`、`community-plugins.json`、`core-plugins.json` 和 `types.json`；`hotkeys.json` 等个人设置文件仍被忽略），因此新启用的插件无需通配符即可共享。绝不提交 `data.json`、`reminders.json`、`workspace.json`、插件保存在 `snapshots/`、`index/` 和 `delivery/` 文件夹中的设备文件（Identity 的文档移动索引和解析缓存、Notify 的投递状态、Projects 的 GitHub 存储）、缓存或备份。安装某个版本时，维护者提交其[发布记录（英文）](CONTRACT.md#release-records)和更新指南，每位成员都会收到更新待办。`Agent/collaboration/anchors/` 中的锚点提示、Orbit Sync 在 `Agent/collaboration/conflicts/` 中的冲突记录、`Agent/collaboration/purged/` 中的删除回执、`Agent/collaboration/flags/` 中的记录标记，`Agent/collaboration/packs/` 和 `Agent/collaboration/history/packs/` 中的历史记录包，以及团队设置 `Agent/collaboration/team.json`、`Agent/collaboration/devices/` 中的设备就绪记录、`Agent/collaboration/accounts/` 中的账号状态、`Agent/collaboration/releases/` 中的发布记录，以及从 0.1.0-dev.5 起 `Agent/collaboration/boards/`（结构 2：`state/boards/`）中的白板位置和 `log/explorer/`（结构 2）中 Orbit Split View 的历史都是共享记录，应与事件一起分发。若 Git 忽略了某个历史记录包文件夹，Orbit 会在移除任何文件之前停止打包。如果父目录被忽略，也要显式放行；通过 `git check-ignore --no-index` 检查，不能强制加入整个配置目录。迁移期间保留旧事件。成员在本机启用插件并刷新本人身份，不得复制身份缓存或启用列表来配置身份。

## 隐私与信任边界

不使用模型、遥测、头像请求或付费服务。只有 [Orbit Sync](../orbit-sync/README.zh-CN.md) 会提交、获取、合并和推送，使用仓库自己的 Git 和凭据助手，且从不强制推送、重置或变基；Orbit Notify 只用 `rev-parse`、`rev-list`、`cat-file`、`merge-base`、`log`、`diff` 和 `blame` 读取 Git 历史。另有两个插件会发出网络请求：[Orbit Cards](../tweet-card/README.zh-CN.md) 只为接近可见区域的卡片链接从 X、GitHub 和公开的 https 网页获取卡片数据，离线开关打开时从不请求；[Orbit Projects](../orbit-projects/README.zh-CN.md) 用成员自己的令牌调用 GitHub API，事先核对令牌的账号就是 Identity 的操作者；GitHub 的内容不会写入库。协作日志每分钟的检查是本地刷新，不是传输。未使用 Orbit Sync 时，Git 传输由另行配置的 **Obsidian Git** 负责。共享 JSON／Markdown 可能包含扫描范围内的源文本、标签、登录名、评论、选票、“其他”回答及旧版本。白板导出还保留说明文字、人员、原文路径及依赖；没有锚点时文件卡片可能展示整篇笔记。后续原文编辑或排除设置不会擦除已有快照。扫描前排除敏感路径，传输、访问和备份由外部管理。删除你自己的评论或决策时，它连同其回复、回应和选票会被一份只含操作者、时间和记录 ID 的回执隐藏；事件文件仍留在仓库和 Git 中，因此删除可以撤销。无论删除、归档、后续编辑还是卸载，都不会从仓库、Git 历史、备份或尚未同步的设备中擦除这些文字。

Git noreply 身份是**署名，不是认证**。仓库编辑者可以冒充操作者或修改历史。普通 UI／API 所有权检查是协作规则，不是 ACL 或密码学审计。提供本地应用内提醒，但不提供推送／邮件或离线远程提醒投递、实时共编（Orbit Sync 的编辑在线状态来自已同步的提交，会滞后几秒）、不记名投票、完整 Linear／Notion 对等功能、任意数据库构建器或跨记录回滚保证。

## 验证与发布状态

在源码仓库根目录执行离线检查：

```sh
pnpm --dir Obsidian/orbit-collab-core test
node --test Obsidian/orbit-notify/test/*.test.cjs
(cd Obsidian/orbit-sync && npm test)
(cd Obsidian/split-explorer && npm test)
(cd Obsidian/diagrams && npm test)
(cd Obsidian/tweet-card && npm test)
(cd Obsidian/orbit-projects && npm run check && npm test)
node --test scripts/release-policy.test.mjs
```

`pnpm --dir Obsidian/orbit-collab-core test` 先运行 `build.mjs --check`（将原生镜像和生成的构建文件与其源文件比较，不改写它们），再运行 `test/run-suites.mjs`：它以每项测试 60 秒的时限和定时器泄漏检查，运行套件十二个文件夹中的每个测试文件；`node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-board` 只运行一个文件夹，`--lower-ratchets` 在合并后把只降不升的允许清单和预算降到当前代码的水平（[测试指南（英文）](docs/testing.md)）。在本目录运行 `npm run check` 会对本文件夹的每个模块（包括 `e2e/`）做语法检查，然后运行 `build.mjs --check`。夹具覆盖共享规则及适配器／安装器；原生 Markdown、署名、重复任务和提案回归仍在扩充。没有夹具覆盖 `Journal.purge`、`restore`、`archive`、删除回执、记录标记、审阅服务、审阅轨迹、日期选择器、`assigned-task` 动态行、Notify 的待办操作、跳过 Excalidraw 绘图或包名形式的标记；`board-upgrade.test.cjs` 只用替身 `purge` 检查评论删除菜单、占位及永久删除确认，`native.test.cjs` 检查把提及转为任务时会固定原文。请对当前集成源码运行上述命令；早先结果不能证明本次升级通过，也不承诺固定测试数量。离线检查不是宿主验收或发布批准。端到端场景（两位成员、同一账号的两台设备、裸远程仓库、两种测试库中的合成笔记，其中一种与 TeamHub 当前结构一致，本地的 GitHub API 替身，以及从旧版本升级）只在[测试指南（英文）](docs/testing.md)所述的隔离测试环境（`e2e/`）中运行，绝不针对团队仓库；同一环境也用来生成成员新手指南的带标注截图（`e2e/guide.mjs`，0.1.0-dev.6）。仅语法级 LSP 输出不是类型检查；本 JavaScript 实现使用运行时验证。

2026-10-20 在隔离的 Obsidian 1.14.4 中检查了评论服务移交、页边便签、全员提及、基于合成仓库的 Git 动态以及 Notify 收件箱；2026-10-21 的隔离检查覆盖了改版，随后又覆盖了“审阅”页、审阅轨迹、可撤销的删除、归档、日期选择器、“转为任务”对话框及 Notify 的待办。见[验收记录（英文）](../../docs/orbit-upgrade-verification.md)；删除回执、归档标记和审阅状态在多设备间的表现仍未验证。**其他宿主 UI 交互、其他主题下的原生渲染、白板／Tasks／Bases 交互、Identity 提醒收件箱／状态计数／提示行为、系统横幅的实际显示及跨设备同步／投递仍未经验证。** 真实 Properties／提及／斜杠界面、嵌入式实时预览输入框及中文输入法输入、看板的各种布局、拖放、键盘／主题、白板原文卡片／锚点渲染与编辑、Tasks 重复规则、Bases 属性协调、实时预览生命周期、CLI 执行、崩溃及多设备冲突都需要隔离宿主验收。不要仅为验证使用私有／共享仓库或付费模型调用。已安装文件、本地构建或手动同步都不是验收证据。

十个插件（Orbit Split View 从套件 0.0.3 起加入，基线为 0.0.4；Diagrams 从套件 0.0.5 起加入，基线为 0.0.1；Orbit Cards（原名 Tweet Card）从套件 0.0.6 起加入，基线为 0.0.4；Orbit Projects 从 0.1.0 开发版起加入）和本核心作为同一个工具 `orbit-collab`（分支 `orbit-collab`，标签 `orbit-collab-v<套件版本>`）按[发布流程（英文）](../../docs/releases.md)一起发布，套件名为 **Orbit in Obsidian 团队协作版**。套件有自己的版本，写在 [`suite.json`](suite.json)，同时列出每个插件在这次发布中的版本；本包的版本与套件版本相同。每个插件保留自己的版本：发布的文件（`main.js`、`styles.css`、除版本号外的 `manifest.json`）有变化时升一个补丁号，没有变化时保持不变。Identity 携带套件版本，设备记录因此写出套件构建号 `<套件版本>+<YYYY.MM.DD>`。规则见[Orbit in Obsidian 团队协作版的版本（英文）](../../docs/releases.md#orbit-collab-versions)。用以下命令验证候选版本：

```sh
node scripts/release-policy.mjs --base origin/main --head HEAD --branch orbit-collab
```

在发布 PR 中记录实际检查结果、跳过项和剩余宿主工作。GitHub Release 附带每个插件的构建文件；不发布到 npm 或 Community Plugins。

## 卸载与许可证

保存所需草稿，禁用／移除目标插件目录；链接安装只移除链接。保留原生笔记、`Agent/collaboration/` 与旧 `.orbit-collab/events/`。移除 Identity 会使使用方只读／不可用；删除插件不擦除署名、任务笔记、历史或 Git 副本。所有者在界面中删除自己的评论或决策时，会连带隐藏其他成员在其下的回复、回应和选票，直到该所有者恢复它们；删除共享历史须另行协调授权。

[MIT](../../LICENSE) © 2026 Orbit Labs。见[更新日志](CHANGELOG.zh-CN.md)。
