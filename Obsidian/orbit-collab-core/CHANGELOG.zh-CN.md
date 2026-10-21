# 更新日志

[English](CHANGELOG.md) | 简体中文

## Unreleased

### 变更

- 扫描器：在已列出的提及或请求容器内（通过 `orbit_assignees` 或第一行提及指派的文档、标题提到成员的章节、列表项、引用块），正文块不再重复列出；其中提到的人并入该容器的 `assignees`。复选框任务、已固定的块和 `#decision` 请求仍单独提取，并入的人员绝不会加到任务上。
- 扫描器生成的标题会去掉开头提及留下的分隔符（`- @alice ：每天…` 的标题为 `每天…`）。
- `discussion.js`：讨论串可折叠（`renderDiscussion` 新增选项 `collapsed`、`peek` 和 `foldStyle`，句柄新增方法 `compose()`、`fold(bool)` 和 getter `isFolded`），`showComposer` 默认值改为 `false`，`maxVisible` 只作为 `peek` 的链接式别名保留，回复只缩进一级。旧版本标记为 `deleted: true` 的评论不再渲染，其仍有效的回复显示在原位置，计数也不包括它。界面中的删除改为真正删除。
- `notifications.js`：横幅预览通过新的 `preview` 投递选项，在标题（最多 80 个字符）之外加入纯文本的正文摘录（最多 120 个字符）；`NotificationDelivery` 新增 `setRead` 和 `markUnread`。
- `discussion.js`（连同 `live-editor.js`、`comment-render.js` 和 `comment-panel.js`）现在也打包进 Orbit Decisions，供其使用 `deleteButton`。
- `build.mjs`：带 `styles/` 文件夹的插件（Board）按文件名顺序由 `styles/*.css` 生成 `styles.css`；`--check` 会检查它。

### 新增

- 真正删除：`Journal.purge(kind, id, {expectedHeads})` 和 Identity 的 `api.purge` 删除你自己的评论（连同其回复及这些评论的回应；文档根评论连同整个讨论串）或决策（连同其选票和讨论）。先写入不含内容的回执 `Agent/collaboration/purged/<uuid>.json`（`{schema: 1, id, actor, at, entities}`），再从两个协作日志文件夹中移除这些记录的事件文件。加载时跳过回执所列记录的所有事件，拒绝再写入这些记录，任务指向已删除决策的链接保持失效但不阻止编辑。删除任务评论后，Identity 会重写该任务的评论投影。
- `CommentsService.remove(id, {expectedHeads})`；Comments API 新增 `remove` 和 `reveal`；`discussion.js` 导出两步删除按钮 `deleteButton`。
- `build.mjs --out <dir>` 为隔离的测试仓库写入开发副本（`main.js`、`manifest.json`、`styles.css`），不触碰源码仓库中的文件。
- 共享的 Orbit UI 组件库（`orbit-ui-*` 类）位于 Identity 的 `styles.css` 中，Board、Decisions、Comments 和 Notify 都使用它。
- `locales/ui-dialogs.js`，`i18n.js` 最先查找它。
- `renderPerson` 为每个头像和提及标签设置 `data-initials`。
- `notifications.js` 导出 `plainText` 和 `plainTitle`；`activity.js` 导出 `lineKey`。

### 修复

- 不再扫描 Excalidraw 绘图（`*.excalidraw.md`，或 front matter 含 `excalidraw-plugin` 的笔记）中的任务和提及。
- `@orbit/sdk` 之类的包名和路径不再被识别为提及。

### 移除

- 评论界面中的软删除。旧版本写入的事件中的 `deleted` 字段仍然有效。

### 此前未发布的变更

- 协议新增全员提及：`markdown.js` 导出 `BROADCAST_TOKENS` 和 `isBroadcastToken`；`mentionSpans` 为 `@all`、`@所有人` 和 `@everyone` 返回 `{login: "", all: true}` 形式的全员提及片段，`mentions` 和 `resolveAssignments` 将其展开为名册中的全部成员。
- `CommentsService` 只打包进 Orbit Comments，由它注册到 Identity 新增的服务槽位（`api.registerCommentsProvider`）；未启用时 `api.comments` 为 `null`。新增工作区事件 `orbit-identity:loaded`、`orbit-comments:ready` 和 `orbit-comments:unload`。Comments API 新增 `renderDiscussion`、`openDiscussion` 和 `topics`，Board 和 Decisions 的所有讨论都通过它们显示；`renderDiscussion` 接受 `onToggle(open)`，`openDiscussion` 的返回函数带有 `root`。讨论和输入框样式从 Identity 的样式表移到 Orbit Comments。
- 重载后或在另一设备上，文档讨论绑定到捕获路径上的页面（或其唯一的 `orbit_document_id`），即使该页面已修改；范围仍只关联到唯一、完全相同的引用及上下文。
- 为 Orbit Notify 新增只读 Git 历史读取器（`git-history.js`）和动态分类器（`activity.js`），它们只运行 `rev-parse`、`cat-file`、`merge-base`、`log`、`diff` 和 `blame`，从不写入 Git。
- 提醒按对象使用稳定 ID，每行带有 `category`，并新增等待审阅的 Agent 页面（`orbit_reviewers`）的 `page` 类型；启用 Orbit Notify 时，**查看我的提醒**会打开其收件箱。Notify 的投递状态升级到 schema 2（回执、合并时间、Git 读取位置和收件箱）。
- `agent.mjs` 将 `notify.*` 请求（`notify.review`、`notify.list`）交给 Orbit Notify。

- 归档内容在所有 Orbit 插件中都视为不存在：含 `Archive` 路径段或被 Obsidian“已排除的文件”覆盖（`metadataCache.isUserIgnored`）的路径，不会进入扫描、查询、候选、计数、提及补全、评论、讨论页、提醒、通知或 Canvas 导出。`markdown.js` 新增共享辅助函数 `archivedPath`、`hiddenPath` 和 `protectedPath`。
- 来源被删除或移出范围（移入归档、“已排除的文件”、隐藏或排除的文件夹）时，其记录立即移出实时索引，扫描进行中也是如此。移入归档在历史中只记一条精简的 `moved-to-archive` 观察，仅含记录 `ids`；观察者的索引在 `archived` 中保留这些 ID，因此重启后其讨论仍保持隐藏，`history.query` 也能匹配它们。
- `discussionTopics` 接受 `archived(topicKind, id)` 判断函数，`api.comments.archived(kind, id)` 报告来源已移入归档的讨论。讨论页和评论侧栏不再显示它们，日志条目保留不变。
- 成员任务文件是 Orbit 管理的看板数据：新的 `任务与待办.md` 或 `个人看板.md` 使用 `orbit_kind: personal-tasks`／`personal-board`、`Author: []` 和一行中性的“由 Orbit 自动维护”提示，不再写 `origin: agent` 和 Agent 横幅。Identity 为当前成员自动创建这两个文件，新笔记署名会跳过它们；排除规则覆盖它们时会在状态栏说明。
- 由于 Split Explorer 可能列出隐藏（点开头）路径，扫描器、成员文件夹和所有笔记库事件处理现在都忽略它们；旧版 `.orbit-collab/events` 的镜像仍是显式处理。
- 新范围（尚无 `settings.json`）还排除 `templates`、`attachments`、`tools`、`memory`、`guides`、`materials` 和 `collaboration`。已配置的范围永不改动。
- 单个拉丁单词的别名在头像中显示前两个字母（FHGS → FH）。

- 讨论直接在每张卡片下方、任务详情中及 Comments 侧栏中行内展开，不再使用相邻面板和右边缘面板。输入框是 Obsidian 自带的嵌入式 Markdown 编辑器（实时预览模式，通过功能检测启用，`live-editor.js`），回退方案是自动增高的文本框加实时预览；Cmd/Ctrl+Enter 发布，Escape 收起，不打断中文输入法输入。回复是按层级缩进的扁平行，较长的讨论可折叠到 **展开全部 N 条评论** 之后；只有草稿撰写期间主题或身份发生变化时才显示审阅提示。
- 提及的归属改为按结构确定：标题、列表项、段落、标注块首行或整篇文档上的 @提及覆盖整个块，只是继承提及的子块不再作为单独条目；其中的待办仍是嵌套在该块下的任务。记录新增 `source.structure`、`source.headings`、`source.headingLink`、`childIds` 及跨文件统计的已完成／总数 `progress`；`values.priority` 来自文档的 `orbit_priority` 或 Tasks 优先级表情。标注块标题去掉 `[!type]` 标记。
- 每项成员任务下新增一行易读信息（父任务、负责人、优先级、截止日期、来源链接），并将任务评论以 `@login · 时间：内容` 列表项投影在 `评论：` 下，按时间排序，回复缩进，已删除评论隐藏。标签固定为中文，时间使用团队时间（UTC+08:00），各设备写入的字节完全相同。每次日志刷新时按任务更新投影，并发编辑后自动重试，不弹出提示；移动状态不再留下多余空行。
- 接受提及时，如果接受者是负责人，任务记入其本人文档；未分配的子任务存放在父任务所在的任务文档中。已接受的任务保留 `sourceHeading`，用于来源链接。
- 在实时预览（别名标签）、源码模式和阅读视图中高亮成员提及。`personColor` 为每位名册成员分配十种精选色相之一，所有插件的头像、提及标签和评论下划线共用；`personInitials` 使用别名的第一个汉字或各单词首字母。已打开的笔记不再阻止别名文件夹重命名：先保存未保存的编辑器，再自动重试重命名。
- 新增 `PRIORITIES`、`normalizePriority`、`canChangePolicy`、`documentPolicy`（未设置权限时为 `team`）、`documentPriority` 和 `documentLogins`，用于任务与文档的优先级／权限。`discussionTopics` 生成的 Posts 主题新增 `kind`、`topicKind`、`path`、`headings`、`authors`、`mentioned`、`commentCount`、`lastActivity`、`latest` 和 `relevance`。
- 补全中文词典：扫描器、成员任务文档、日志、评论协议、Canvas 及 Bases 视图消息均已翻译，并移除过时的 Board 键。日常和后台事件绝不弹出 Notice。`npm run check` 现在对每个共享模块和词典文件做语法检查。

- 在 Identity 现有提醒上增加 Orbit Notify 原生横幅轻量适配器，复用生成的 pi-notify 模块，提供右侧栏收件箱、延后及按接收人区分的本地持久去重；评论提醒增加已知通知人和评论导航。不提供 Git 传输或居中回退，原生系统与多设备验收仍独立于离线检查。

- 新增本人 `reaction` 记录（`like`／`dislike`／`neutral`），保持评论／成员身份不可变，独立检查预期头事件，因果合并并发根，支持本人明确解决冲突／撤回及去重计数。扩展 CommentsService／Identity 请求，不修改他人评论或投票。
- 文档／任务／决策的撰写和讨论共用仅最新代次的原生 Markdown／LaTeX 渲染。新增宿主外部 CM6 选区／装饰、精确或拒绝的阅读映射、成员色叠层下划线、不抢焦点的即时选区操作及建议 `Mod+Shift+M`；清理覆盖渲染资源、覆盖线和监听。新增离线回归夹具，不声称真实宿主验收。

- 新增初始 Orbit Comments 构建及 Identity 管理的评论 API：文档／范围锚点和根解决／重开扩展现有日志，不改写旧事件。不可变主题／父评论 ID、来源／身份／范围／版本检查及本人明确重新关联保护漂移、重复锚点和重命名／重载歧义。复用讨论渲染器，在 Board Posts 汇集文档／提及线程；文档评论绝不改写任意来源或扩大已有范围。补充离线来源竞态、所有权、生命周期及聚合夹具，宿主验收仍需单独进行。

- 定义规范的多贡献者 `Author`、有权威性的 `Author: []`、只追加的 `document.author` 及独立明确的 `orbit_owner`。旧标量 `orbit_author` 仅在 `Author` 缺失时兼容读取；贡献者绝不获得所有权。原生人工创建写入日期／Author／所有者，不添加人员标签；Agent `document.create` 默认空贡献者列表，操作者只作审计记录。
- 扩展协议，说明显式 `orbit_kind: document-task`、frontmatter `orbit_assignees`／`orbit_status`／`orbit_due`／`orbit_decision`、整篇文档身份及受保护的 `document.update`。保留正文、编辑审阅 `status: review` 及 `Author`（包括 `[]`）；工作流更新记录审计操作者，不追加贡献者。显式追加贡献者使用 `document.author`。不推断状态／结果、不自动转换任务、不猜测截止日期；行内重复规则仍交给可选 Tasks API。
- 新增 Identity 管理的 ReminderService，提供本地收件箱、常驻状态计数／提示、**Show my reminders**、`reminders.list` 和 `reminders.ack`，不自动弹出提醒 Notice。根据本地可用共享数据，为当前操作者生成指派、缺失截止日期、三天内到期／逾期每日提醒、审阅、决策参与及评论提及提醒。已指派且未归档的文档，即使执行状态已完成／已取消，仍保留待审阅提醒。
- 明确文档／选区评论提及规则：要求可选 CommentsService 提供已验证、允许的来源绑定，且根评论未解决、无冲突，不推断来源重新关联或编辑。提醒列表 `kind` 增加 `document`，通过可选 `orbit-comments` API 打开；`task`／`decision` 仍通过 Board／Decisions 打开，整篇文档任务／审阅提醒仍使用 `task`。
- 说明操作者／范围失效及诊断错误会立即清空并重新渲染可见收件箱，避免保留旧操作者内容。明确操作的错误／验证 Notice 与提醒分开保留。
- 说明设备本地 `reminders.json` 已展示／已确认回执及每日／版本键。`remindersEnabled` 默认为 `true`，控制新条目状态提示及其 `shown` 回执记录，不影响收件箱、待处理计数或共享状态。已有应用内提醒，但不提供推送／邮件／离线远程投递、共享确认状态或已验证多设备验收。0.0.2 保持未发布，验证／发布门槛不变。

- 说明默认中文的共享界面词典及 Identity 本地英文切换，保留英文协议／源码标识和用户内容。新增决策优先级元数据，仅所有者可更新，进行中卡片显示边框，并使用受生命周期管理的 Markdown 预览。
- 扩展共享协议，加入可选决策优先级／权限／编辑者及决策／回复评论。旧记录缺省为 `none`／`team`；决策仅所有者管理、选票／评论仅本人编辑的规则不变。权限是本地保护，不是 ACL。
- 使用作为权威来源的成员任务 Markdown，包含受管理块／状态分节，保留早期任务笔记／日志任务／历史。显式提升提及会创建独立任务，绝不改写来源；结构化标题／列表和唯一别名提供上下文，不编造作者。
- 说明四个主要任务列表及辅助待规划／已取消、提及行、分组决策及 Posts 线程；嵌套回复复用同一行内讨论模块和视图草稿 Map。
- 说明新范围默认覆盖安全笔记库而保留已有配置，以及带个人看板链接的受保护 `<alias> (@<login>)` 成员／周报文件夹。别名重命名使用 Obsidian 更新链接的 `app.fileManager.renameFile`，不覆盖／接管手写目标，保留所有权／部分操作记录。Git 传输仍是外部 Obsidian Git 配置，不是集成同步功能。

- 阻止通过 Board／Bases 完成重复任务笔记；行内 Tasks 重复规则仍交给其 API。不论输出顺序如何，已完成原条目保留 ID；新条目清除复制的身份／状态标记，并阻止含糊的多行重复任务操作。

### 0.0.2 迭代（尚未发布）

- 三个插件协同进入 0.0.2 开发迭代，保持 API v1 及 Identity 管理的单一日志／工作区服务。发布和发布策略登记仍是独立门槛。
- 新增 Git noreply 自行加入、可选的表格第一列反引号登录名解析、本地首字母／选择器及 `@` 补全；不读取角色或冒充加入。原生新笔记署名要求捕获 `Vault.create` 意图、未跟踪路径及没有作者字段，不依据外部创建／启动补填或猜测历史作者。Agent `document.create` 是显式入口。
- 新增确定性的监控文件夹 Markdown 扫描，遵守受保护路径及 Identity／Obsidian 排除设置。保留原生待办；提及／请求提升须显式接受，创建独立任务而不转换来源，不是模型／AI 推理。
- 创建带稳定主锚点的成员受管理任务块，保留早期逐任务 frontmatter／Bases 笔记。新增紧凑 Board 列表／分列、成员进度及任务／候选项／决策页签；使用 Tasks 7.2+ 遵守重复规则的切换，缺少 API 时阻止完成重复任务。Bases 自定义视图通过功能检测启用；标准表格覆盖任务笔记，不是逐复选框行。
- 新增斜杠决策／投票建议及 Board／Agent 草案提案。定义即使处于草案状态也不可变，修改问题须新建提案；开放、结束及应用已记录结果仍是独立、明确的所有者操作。
- 新数据移到 `Agent/collaboration/` 下的 `events/`、`index/`、`history/`、`tasks/`、`decisions/`、`members.json`、`settings.json` 及 `tasks.base`；保留并读取旧 `.orbit-collab/events/`，逐字节镜像，相同 UUID 的相同事件去重。索引是派生数据，历史保持仅追加。
- 原生编辑使用完整文档哈希保护，持久评论／决策链接写入前固定持久 ID。外部观察使用 `observedBy` 与 `actor: null`，不伪造作者。
- 新增本地 `agent.mjs --vault <exact-registered-name> --path <absolute-vault-root> --input request.json` 桥接，需要运行中的 Obsidian、其 CLI 及当前插件；协议详情统一放在 `CONTRACT.md`。
- 更新等价双语指南和离线检查命令；回归扩充期间不固定测试数量，也不声称通过。宿主交互、原生渲染和跨设备同步仍未经验证，不声称 Git 同步、认证、完整 Linear／Notion 对等或已经发布。

- 新增 [JSON Canvas 1.0（英文）](https://jsoncanvas.org/spec/1.0/) 导出，来源是 Board 筛选后的 Tasks 或 Mentions & requests，不含 Decisions：将 1–200 个查询所得的唯一 ID 保存为新的 `Agent/collaboration/canvases/<uuid>.canvas`，绝不覆盖已有画布。原生文件卡片链接 Markdown／现有块锚点，无锚点时显示整篇笔记；旧任务使用文字说明，已纳入项之间的依赖变为边。导出不固定来源，也不写入任务。
- 提供 Identity 请求 `{ operation: 'workspace.canvas', ids, title }` 和 Board `api.exportCanvas(ids, { title })`，标题为可选字符串。布局、说明文字和分组都是快照，移动／编辑说明卡片不会分配成员或改变任务状态。编辑关联文件使用原生 Markdown 与正常索引。查看须启用 Canvas 核心插件，不使用未公开的 Canvas API。说明快照隐私及部分成功后的重试处理。
- 创建意图绑定实际创建的 `TFile` 和捕获的操作者，仅在同一文件重命名时转移，删除／替换时清除。外部导入不能通过复用路径继承意图；使用 `Vault.create` 的本地导入器仍视为本地创建者，应保留原件及原作者。
- 无效的共享范围在修复并重新验证前持续阻止操作；拒绝通过物理路径别名进入受保护的来源文件夹或越出笔记库根目录。在源处理回调内重新检查实际 `TFile`、路径／当前路径查找结果、范围及操作者，并防止重复的未固定 ID 与已固定的同类项冲突。
- 决策应用在最终任务写入时重新检查提供者／所有者／决策头事件，不保证分布式事务。公开的 `refresh({ identity: true })` 向 Identity 刷新实现转发选项。
- 要求对当前集成源码重新检查，不在 README 中固定数量，也不暗示本次升级已通过。要求保持 Obsidian 桌面版 1.5.0、可选 Tasks 和功能检测式原生 Bases。宿主 UI／Canvas／Tasks／Bases 交互及跨设备同步仍未经验证。仍是 0.0.2 Unreleased，不表示发布或发布策略批准。

### 初始实现（0.0.1，尚未发布）

- 新增供独立 Identity、Board、Decisions 插件使用的协议 v1，以及无依赖的可重复构建。
- 新增具名不可变事件、因果字段合并、显式冲突和本人选票／评论编辑保护。
- 保留并发首次选票及成员卡片，阻止过期界面操作，并在落盘前拒绝超容量写入。
- 新增离线核心、适配器及安装器检查，并说明信任、时钟、同步、容量和发布限制。
