# Orbit Board

[English](README.md) | 简体中文

为桌面版 Obsidian 提供紧凑、适配主题的工作区，汇集 Markdown 任务、成员进度、提及／请求和决策。**0.0.2 尚未发布。请同时更新 Orbit Identity、Orbit Board、Orbit Decisions 和 Orbit Comments。** Linear／Notion 的交互模式只是参考，不表示完整功能对等，也不表示已上架 Community Plugins。参阅[更新日志](CHANGELOG.zh-CN.md)和[协作协议（英文）](../orbit-collab-core/CONTRACT.md)。

## 功能

- **任务（Tasks）**显示四个主要列表：**待处理、进行中、待验收、已完成**。看板宽度约 880 px 及以上时并排显示为列，更窄时显示为上下堆叠、可折叠的列表。**待规划、已取消**默认折叠，不计入进度。使用过页首的列表／看板切换后，布局不再随窗格宽度变化。仍可按负责人分组。
- 任务卡片保持简洁：复选框和最多三行的 Markdown／LaTeX 标题，下方一行显示负责人头像（点击可更改）、截止日期标签（逾期时为红色）、子任务进度和评论数。优先级为卡片左边缘着色，高和紧急另带旗标。悬停或键盘聚焦时出现小工具栏：**Open in document**（在文档中打开）、**Edit task**（编辑任务）、**Add subtask**（添加子任务）和 **Propose decision**（发起决策；已关联时为 **View linked decision**，查看关联决策）。未分配且没有其他信息的卡片不额外占一行：“+”分配按钮和评论按钮并入该工具栏。其他情况下“+”保持淡显，悬停或聚焦时才完整显示；只读卡片不显示“+”。其他字段在任务详情中查看。
- 子任务以缩进卡片显示在父任务下方，并以细线相连。父任务显示已完成／总数进度，可折叠子任务；显示在其他列的子任务会注明其父任务。
- **提及（Mentions & requests）**按文档分组成行，列出所有指向成员的块：标题下的整个章节、列表项及其子列表、段落、标注块或整篇文档。每行显示粒度标签、“文件 › 标题”路径和渲染后的 Markdown 块（含 LaTeX），超过约十行时折叠并提供 **Show more**（展开）。一键按钮可将其转为任务（不修改原文）、发起决策、打开来源或打开讨论。
- **决策（Decisions）**显示可折叠并带计数的 **Open decisions**（未关闭决策：草稿、进行中）与 **Closed decisions**（已关闭决策）列表。未关闭的行带有按优先级着色的左边框，已关闭的行淡化显示。
- **讨论（Posts）**按类型分为可折叠的分区，汇集与某位成员相关的任务、提及、决策和文档讨论，并嵌套显示回复。它读取同一个评论日志，不另建存储。
- 点击任意卡片上的评论按钮，讨论会**直接在该卡片下方内嵌展开**，使用 Obsidian 自带的 Markdown 编辑器及实时预览；不弹出评论窗口，也没有浮动面板。所有评论控件都由 [Orbit Comments](../orbit-comments/README.zh-CN.md) 提供。
- 搜索框位于页签旁。同一行紧凑控件包含成员圆形标识、**All**（全部）、**My tasks**（我的任务；在 Tasks 以外的页签为 **Related to me**，与我相关）、进度和显示已启用筛选数量的 **Filters**（筛选）；分组与共享视图从 Filters 打开。每个页签分别记住自己的成员筛选：Tasks 和 Decisions 默认显示全部成员，Mentions & requests 和 Posts 默认显示与你相关的内容。
- 日常操作绝不弹出右上角通知。Board 操作的错误显示在对应行或 Board 状态行中；操作成功和后台刷新都不弹出提示。标签和诊断信息从不显示原始 ID 或哈希值。
- 成员圆形标识只来自名册／自行登记的账户及当前操作者，不把仅出现在任务文字中的账户当作成员。未知指派保留在来源记录中，以文字显示；按负责人分组时，只有非成员指派的任务归入 **Other assignments**，不额外创建成员列。不获取远程头像。
- 已有待办保留在原 Markdown 中。新任务是各成员专用 `团队/成员与分工/<alias> (@<login>)/任务与待办.md` 中的受管理块，每种状态一个标题。在 Board 上更改任务状态时，任务块会移到对应标题下；任务的评论以列表形式显示在该任务下方。该成员文档是权威来源；旧 `Agent/collaboration/tasks/<uuid>.md` 笔记仍可读取，不静默迁移。
- 通过结构化 Markdown 扫描器索引提及与决策请求候选项，**不是模型／AI 推理**。将提及转为任务时创建独立任务并保留来源上下文；如果你是负责人之一，任务记入你自己的任务文档。**绝不改写来源**。
- 优先级可标注任务，也可标注文档。笔记的 `orbit_priority` 适用于其中的提及，Tasks 优先级表情（🔺 紧急、⏫ 高、🔼 中、🔽 或 ⏬ 低）设置待办的优先级。文档的优先级和权限控件位于 **Mentions & requests** 中该文档的分组标题处。
- 只有显式设置 `orbit_kind: document-task` 才将整篇笔记作为任务。执行字段保存在 frontmatter，与 `Author` 贡献者、明确的 `orbit_owner` 和编辑审阅标记 `status: review` 分开；任务更新保留正文。
- 使用 Identity 本地提醒收件箱、常驻状态计数及新条目状态提示，覆盖指派、缺失截止日期、即将到期／逾期工作、审阅、决策参与和评论提及。不自动弹出提醒 Notice；提示与确认仅限本设备，不是远程通知。
- 保留筛选、共享视图、依赖、评论、历史和冲突控件，高级任务字段默认折叠。
- 将筛选后的 Tasks 或 Mentions & requests 导出为新的 JSON Canvas 1.0 快照，包含来源链接及已纳入项之间的依赖边；编辑 Canvas 布局不会修改任务。
- 可选使用 Tasks 7.2+ 完成原生复选框任务，并通过功能检测注册原生 Bases 自定义视图。普通 Board 视图不依赖这两项集成。

## 要求与安装

- **Obsidian 桌面版 1.5.0+**，不支持移动端。同一笔记库启用匹配的 [Orbit Identity](../orbit-identity/README.zh-CN.md) API v1。写入需要它提供的 GitHub noreply 操作者；Board 设置或名册条目不能覆盖该身份。
- **[Orbit Comments](../orbit-comments/README.zh-CN.md)** 提供全部评论按钮、内嵌讨论、任务详情中的讨论及 Posts 讨论。未启用时，卡片和列表行不显示评论按钮，任务详情和 Posts 显示“请启用 Orbit Comments 以读写评论。”。Orbit Comments 加载、重载或卸载时，Board 会刷新讨论，未发送的草稿会保留。
- **Orbit Decisions** 是提案和投票控件的可选依赖。决策所有者须显式开放／结束决策，并确认把已记录结果应用到任务。
- **Tasks 7.2+** 为可选依赖，需提供 `apiV1.executeToggleTaskDoneCommand` 才能按重复规则切换完成状态。自定义视图需要在提供 Bases API 的宿主中启用 **Bases**；旧宿主仍可使用独立 Board。
- 查看导出的画布需要启用 Obsidian 的 **Canvas 核心插件**。导出使用公开的 JSON Canvas 1.0 文件格式，不使用未公开的 Canvas API。
- 构建和离线检查需要 **Node.js 22.19+** 及完整的相邻核心／插件源码。无需下载包依赖，宿主 API 由 Obsidian 提供；安装脚本需要 Bash。

未发布构建请使用获得授权的可丢弃笔记库。复制或替换文件前关闭 Obsidian。在仓库根目录执行：

```sh
node Obsidian/orbit-collab-core/build.mjs
cd Obsidian/orbit-board
bash install.sh /absolute/path/to/test-vault
```

共享构建器生成 `main.js`；不能单独安装 `src/plugin.js`。安装脚本仅将已构建的 `main.js`、`manifest.json`、`styles.css` 复制到现有笔记库的 `.obsidian/plugins/orbit-board/`。它要求真实的 `.obsidian` 目录，拒绝符号链接形式的来源／目标；已有安装必须显式替换：

```sh
bash install.sh --replace /absolute/path/to/test-vault
```

替换会先暂存副本，保留其他插件文件，并把旧安装留在 `.obsidian/plugins/.orbit-board-backup.*`。备份可能包含本地数据，请保持私有。需要回滚时关闭 Obsidian，将审阅后的备份恢复为 `orbit-board`；不得在回滚时移除共享协作数据。

使用自定义配置目录或手动安装时，将相同三个文件复制到 `<config>/plugins/orbit-board/`，保留本地文件及安装链接。使用稳定副本，不要链接到会切换分支的工作区。在 **Settings → Community plugins（设置 → 第三方插件）** 中先启用 Identity，再启用 Board。安装器不构建、不启用插件、不修改 `community-plugins.json` 或同步设置，也不触碰笔记／历史。不要仅为验证源码而安装到个人配置。

## 快速开始与控件

套件默认使用**简体中文**，可在 Identity 的本地语言设置中切换为 **English**。切换只影响界面，不改变已保存的 Markdown、登录名、状态标识或既有选项文字。下文保留英文控件名，便于与英文模式对应。

1. 运行 **Orbit Board: Open board** 或使用侧边栏图标。索引敏感内容前先检查 **Configure watched folders**。
2. 使用 **New task**（新建任务）。保存会在成员专用任务 Markdown 的相应状态标题下添加任务块，而不是隐藏的日志专用任务或逐任务新建笔记。编辑器先显示标题、状态、人员、优先级和截止日期；其他字段位于可折叠的 **Advanced**（高级）分区，底部注明任务将保存到的文档和标题。卡片上的 **Add subtask** 会预填父任务及其负责人。
3. 点击任务标题打开详情和内嵌讨论。**Open in document** 在任务的记录位置打开它：成员任务文档、待办所在行或文档本身。已有行内待办保留在原文件中。
4. 选择成员、**All** 或 **My tasks** 聚焦工作；进度与成员同一行，不包含待规划和已取消任务。搜索框在页签旁。分组、排序、属性筛选及共享视图位于 **Filters**；按 Escape 或点击面板外部可关闭面板，不清空筛选。页首控件可切换列表／看板布局。
5. 审阅 **Mentions & requests** 中的行。**Convert to task without changing the source**（转为任务，不修改原文）创建独立任务，不改写原段落、标题或列表，之后该行显示 **Converted to task**（已转为任务），点击即可打开该任务；也可使用 **Propose decision** 发起提案。
6. 在 **Decisions** 中处理提案和投票，在 **Posts** 中查看讨论，或点击任意卡片的评论按钮在其下方直接回复。**Open task Bases** 打开 `Agent/collaboration/tasks.base`，其笔记级限制见下文。Identity 还会在受管理成员文件夹中提供个人看板链接：`obsidian://orbit-board?member=<login>&panel=tasks` 打开已按该成员筛选的 Tasks（`panel` 也可为 `mentions`、`decisions` 或 `posts`，`vault` 可省略）。
7. 在 **Tasks** 或 **Mentions & requests** 中筛选到 1–200 项，使用页首的 **Export visible items to a new Canvas snapshot**。Decisions 页签不作为导出来源。

| `Orbit Board` 下的命令 | 行为 |
| --- | --- |
| `Open board` | 复用现有 Board 页面或打开标签页。 |
| `New task` | 刷新 Identity，在可写时打开编辑器。 |
| `Refresh shared tasks` | 刷新日志记录和 Board 显示。 |

页首 **Refresh watched folders** 还会重新扫描 Markdown 来源。日志由 Identity 负责每五秒及聚焦时刷新；Markdown 索引随监控文件变化或显式扫描更新。这不是 Git 传输。任何五秒 Git 同步都是另行显式配置的 **Obsidian Git** 行为；Orbit 不配置或执行提交、拉取、推送。

## Canvas 快照

页首导出当前筛选后的 **Tasks** 或 **Mentions & requests**，不导出 **Decisions** 页签。每次按官方 [JSON Canvas 1.0 规范（英文）](https://jsoncanvas.org/spec/1.0/) 创建新的 **`Agent/collaboration/canvases/<uuid>.canvas`**。一次导出须包含 **1–200 个唯一的任务／候选项 ID**；空选择或超出上限会被拒绝。已有画布绝不覆盖。导出要求有效的 Identity 操作者，且日志／工作区没有诊断问题。

- 原生项的文件卡片链接到源 Markdown，有现成块锚点时链接到该锚点。**没有锚点时，文件卡片显示整篇笔记。** 导出不会固定源 ID、添加锚点、接受候选项或写入任务。
- 说明文字卡片显示任务标题、人员和状态；旧日志任务使用文字说明，而不是原生来源文件卡片。只有依赖两端都纳入导出时，才生成有向依赖边。
- **布局、说明文字和分组只是快照，不是任务编辑器。** 将卡片移到其他组或编辑说明文字，**不会**分配成员或改变任务状态。再次导出可生成新布局，不会更新旧画布。
- 编辑关联文件使用原生 Markdown 编辑与正常索引。这与移动／编辑说明卡片不同，属于源编辑；快照说明／分组不会自动随之更新。
- 查看文件须启用 **Canvas 核心插件**。Orbit 写入公开文件格式并正常打开文件，不使用未公开的 Canvas API。

自动化使用最新查询返回的 ID，调用 Identity 的 `api.request({ operation: 'workspace.canvas', ids, title })` 或 Board 的 `api.exportCanvas(ids, { title })`。`title` 可选：API 默认为 `Orbit tasks`，提供时必须非空白且不超过 160 个字符。页首对候选项使用 `Orbit mentions & requests`。返回值为 `{ path, count, snapshot: true }`。每次操作重新获取对应 API，不要编造 ID。如果创建成功但历史记录失败，重试前检查错误中报告的文件；再次导出会生成另一份快照。

## 监控 Markdown 与任务笔记

共享范围保存在 `Agent/collaboration/settings.json`。**新范围默认监控整个笔记库中安全的 Markdown**（`watchedFolders: [""]`），排除 **`templates`、`attachments`、`tools`、`memory`、`guides`、`materials`、`collaboration`、`Agent/templates`、`Agent/attachments`**，`rosterSource` 为空；这些默认值只在不存在设置文件时使用。已有显式配置保持不变；升级不会静默扩大范围。Board 文件夹对话框编辑包含／排除前缀，每行一个笔记库相对文件夹，不使用通配符。受管理任务笔记独立于监控文件夹被纳入，但仍遵守受保护路径及 Identity／Obsidian 排除设置。超过 **5,000 篇笔记**或**单个源文件 1 MiB** 时停止扫描；其他协作存储不作为任务输入。

隐藏／私有／归档路径受到保护；物理路径别名不能绕过受保护的来源文件夹，也不能越出笔记库根目录。归档内容（`Archive` 路径段或 Obsidian“已排除的文件”）不会出现在任何标签页、计数或 Canvas 导出中；**Include archived** 只显示标记为已归档的任务，绝不读取归档文件夹。无效的共享范围在修复并成功重新验证前持续阻止操作；刷新不会静默恢复更宽的默认范围。详见 [Identity 范围与排除设置](../orbit-identity/README.zh-CN.md#本地偏好与共享范围)。可选 `rosterSource` 只读取 Markdown 表格第一列中反引号括起的登录名，不导入角色，也不冒充这些成员自行加入。

| 来源 | 行为 |
| --- | --- |
| 已有 Markdown 复选框 | 原位索引为原生待办。显式编辑修改来源，而不是重复的任务数据库。 |
| `@login` 或无歧义的成员别名提及 | 提及候选项，不会自动成为任务。可出现在被提及操作者的本地提醒收件箱中，但不是远程通知。提及覆盖其所在的块：标题下的整个章节、列表项及其子列表，或段落、标注块、通过 frontmatter 指派的整篇文档。仅继承该提及的下级块不再单独列出；其中的待办仍是独立任务，嵌套在其下。代码、注释、链接和类似邮箱的文字不是指派。含空格的别名使用 `@{alias with spaces}`；歧义别名不会选中任何成员。`@all`、`@所有人` 和 `@everyone` 指向所有成员，因此这样的块会为每位成员列出。 |
| `#decision`、`#decision-needed`、`#决策`、`#待决策` | 决策请求候选项；不由模型解释或决定。 |
| 已提升候选项 | 在成员专用任务文档创建任务块并保留来源上下文；**提升操作绝不改写、移动或固定提及来源的锚点**。 |
| 新 Board／Agent 任务 | `团队/成员与分工/<alias> (@<login>)/任务与待办.md` 中对应状态标题下的稳定 ID 任务块，包含受管理元数据、一行易读信息（父任务、负责人、优先级、截止日期、返回来源标题的链接）和 Markdown 内容。任务的评论以 `@login · 时间：内容` 的形式列在 `评论：` 下方，回复缩进显示。未分配的子任务保存在父任务旁。 |
| 显式文档任务 | `orbit_kind: document-task` 将整篇笔记纳入 frontmatter 执行跟踪，无需主复选框，也不转换正文。 |
| 早期逐任务笔记 | `Agent/collaboration/tasks/<uuid>.md` 仍受支持，保留 frontmatter 及匹配的主复选框。 |
| 旧日志任务 | 仍通过 Identity 读取／编辑，不会静默转换为 Markdown。 |

受管理任务块保留稳定的主复选框锚点及带分隔标记的元数据／内容。状态变化在各节之间移动受管理块，保留无关正文和下级清单。锚点或分隔标记缺失／重复时停止写入，不能通过重生成整篇手写文档来修复。早期单任务笔记仍要求 `- [ ] Review proposal ^orbit-<uuid>` 与 `orbit_id` 匹配。标准 Bases 表格是**每篇笔记一行，不是每个任务块或复选框一行**；同一成员文档中的多项任务请使用 Board。

扫描本身不改写候选项。源编辑检查**完整文档哈希**，而不只是匹配某一行；文档改变就拒绝写入。持久任务／提及评论或决策链接（不包括独立文档评论）写入前，Identity 会固定持久 ID；可能添加 `^orbit-<uuid>`、保留现有锚点并加入 ID 标记，或为整篇文档使用 frontmatter `orbit_document_id`。外部变化以 `observedBy` 和 **`actor: null`** 记录观察历史，不归因于扫描它的成员。未知文档作者仍保持未知。

源写入在 **`Vault.process` 回调内**重新检查实际 `TFile`、其路径／当前路径查找结果、当前范围和捕获的操作者，而不只在异步工作前检查。来源移动、被替换或新被排除时停止写入。重复的未固定项所获 ID 不会与已固定的同类项冲突，即使已固定项移动或文字改变也一样。

### 文档任务

笔记不会仅因含有贡献者、负责人、审阅标记或决策链接而成为执行任务。须显式设置 **`orbit_kind: document-task`**，例如：

```yaml
---
Author: [alice, bob]
orbit_owner: alice
status: review
orbit_kind: document-task
orbit_assignees: [bob]
orbit_status: todo
orbit_due: ""
orbit_decision: ""
---
```

将原正文保留在 frontmatter 下方。`orbit_assignees` 是明确的负责人列表；`orbit_status` 使用下文列出的任务状态；`orbit_due` 为空或 `YYYY-MM-DD`；`orbit_decision` 为空或明确关联的决策 ID。未设置 `orbit_status` 的文档任务索引为 `backlog`，不会从 `status: review` 或正文推断。缺失截止日期仍保持缺失，可产生确认提醒。**不推断执行状态或决策结果。** 关联决策不等于应用结果。

**`Author` 是规范的 GitHub 多贡献者列表，不是所有者列表。** `orbit_owner` 表示明确所有权；`document.author` 追加贡献者，不替换，绝不授予所有权。`Author: []` 阻止自动用操作者署名及旧字段回退。标量 `orbit_author` 仅在 `Author` 缺失时用于兼容读取，还须缺少 `orbit_owner` 才提供所有者。新原生人工笔记获得 `added`、`updated`、`Author` 和 `orbit_owner`，不添加人员标签。Agent `document.create` 则默认使用 `Author: []`；操作者只是审计 actor，不是推断出的作者或所有者。

Board 编辑及文档任务的 `task.update`／`task.toggle` 将写入限制在 **frontmatter**，保留完整正文和编辑审阅标记 **`status: review`**。工作流编辑（包括 `document.update`）更新 `updated`，但保留 `Author`（包括 `[]`），不转移所有权。操作者只作审计记录，不追加为贡献者；显式追加贡献者使用 `document.author`。不会勾选无关复选框、将笔记移入成员任务文档，或在执行状态变为 `done` 时清除编辑审阅。受保护的 Identity `document.update` 使用当前完整 `expectedHash`；也可更新普通文档的指派、优先级、决策链接及权限／编辑者元数据，但编辑执行状态／截止日期须先显式加入文档任务。源文档属性控件不是转换命令。支持的字段和版本保护见 [CONTRACT.md（英文）](../orbit-collab-core/CONTRACT.md)。

### 完成任务与 Bases

行内待办的复选框切换在可用时使用 Tasks 7.2+ 的 `apiV1.executeToggleTaskDoneCommand`，遵守 Tasks 重复规则，不自行近似实现。缺少重复任务 API 时，阻止完成重复任务；请启用兼容 Tasks 版本或在来源中处理。非重复任务可使用受保护的 Markdown 回退。Orbit 没有独立的重复任务引擎，也绝不猜测缺失的截止日期；截止日期确认提醒不会排定一次任务。Board／Bases 会阻止完成重复任务笔记；请使用行内 Tasks 待办，因为不支持复制受管理笔记的主身份。不论 Tasks 输出顺序如何，已完成的行内条目保留原 ID，重复副本获得新 ID。含续行的重复任务必须直接在 Tasks 中完成并审阅锚点，不猜测续行属于哪次任务。

早期单任务笔记提供 frontmatter／Bases 字段及匹配主复选框；新的成员文档则包含多个受管理块。协调过程不会猜测初次观察时状态／复选框不一致的胜出值，不兼容的并发改动需要审阅。

`tasks.base` 包含标准 **Tasks** 表格及 **Orbit Board** 自定义视图。注册通过 Obsidian Bases API 的功能检测完成，既不是硬依赖，也不替代普通看板。自定义视图使用 Base 的任务笔记查询结果，最多显示 500 篇，提供打开来源、完成和人员控件。原生渲染、属性编辑与生命周期行为仍需宿主验证。

## 任务字段、筛选与移动

| 字段 | 新任务默认值／限制 |
| --- | --- |
| Title／Status | 标题必填；状态为 `todo`。可选 `backlog`、`todo`、`in-progress`、`in-review`、`done`、`canceled`。 |
| Assigned to | Board 编辑器默认当前操作者，除非来源列提供其他默认值；用选择器选择一名／多名成员或不分配。旧任务只有一名负责人。 |
| Priority／Due date | `none`，另有 `low`、`medium`、`high`、`urgent`；默认无截止日期，填写时为 `YYYY-MM-DD`。截止日期已过时，卡片上的截止日期标签变为红色。 |
| Description／Labels／Project／Cycle | 为空；描述为 Markdown，在任务详情中渲染；编辑器中的标签以逗号分隔。 |
| Permission／Editors | 既有记录默认为 `team`；`participants` 将本地编辑限制为参与者／指定编辑者，`owner` 限为所有者。只有所有者可修改策略。这是本地协作保护，**不是 ACL**。 |
| 关联笔记／决策／依赖 | 为空。关联与依赖需明确设置，不会排期或自动结束决策。原生任务保留实际来源路径。 |
| Rank／Archived | Board 在已知任务之后选取有限排名，通常间隔 1024；归档为 `false`。 |

行内待办支持受保护的标题、状态和人员编辑；高级字段与排名编辑属于受管理任务、显式加入的文档任务或旧记录。编辑器会禁用不支持的行内字段，不会静默转换来源。描述字段是纯 Markdown 文本；讨论输入框是 Obsidian 自带的 Markdown 编辑器，带实时预览。对来源做结构性修改请使用 **Open in document**。Orbit 不执行原始 HTML；链接、嵌入和预览由 Obsidian 渲染器及已启用插件处理。Agent API 创建任务采用其文档中的默认值，见 [CONTRACT.md（英文）](../orbit-collab-core/CONTRACT.md)。

初始筛选为空，按 **Status** 分组、按 **Manual rank** 排序，**Include archived** 关闭。属性筛选以 AND 组合，搜索不区分大小写。**My tasks** 包含指派给当前操作者的任务，以及由该操作者拥有的未分配任务；仅列入 `Author` 贡献者不满足条件。没有操作者时不匹配任何任务。也可选择 **Unassigned**。成员筛选及进度是索引数据的视图，不是角色或访问系统。

共享保存视图包含筛选、分组和排序；`@me` 对每位读者保持符号含义。只有所有者可更新原视图，其他人另存副本。视图名称／搜索文本是共享内容。布局、活动页签、折叠组、归档可见性和未保存草稿仅在内存中，不是共享偏好。更新不会把变化后的共享视图静默重新应用到当前筛选。有冲突的视图不能应用，也不能在此解决。

可在状态／负责人列间拖动卡片，或在任务编辑器或详情中更改状态。在 **Manual rank**（手动排名）模式下，Alt+↑／↓ 在列内调整已聚焦的受管理任务或旧任务的顺序，Enter 打开该任务；行内待办保持来源顺序。优先级／截止日期排序不提供手动重排。移动检查原显示版本；调整顺序不改变状态或负责人。没有数值排名间隙时停止，不执行部分重编号。不保证分布式锁或多记录回滚。

## 讨论（Posts）

**Posts** 将讨论分为可折叠并带计数的 **Tasks**（任务）、**Mentions**（提及）、**Decisions**（决策）和 **Documents**（文档）分区，最新动态在前。范围行说明当前显示谁的讨论：选择成员时，显示该成员是作者、创建者、负责人、有投票资格者或被提及者的主题；选择 **All** 时显示全部讨论。每个主题显示类型标签、一行 Markdown 标题、“文件夹 › 文件 › 标题”路径、参与者头像、评论数和最后动态时间，并提供打开条目或跳转到来源的按钮。嵌套回复线程直接内嵌显示，默认只显示最近三个线程，并提供 **Show all N comments**（展开全部 N 条评论）；可在任意评论下回复，或使用末尾的 **Write a comment**（写评论）。Posts 有独立的草稿和折叠状态，与任务卡片互不影响。

**Posts 包括任意文档线程、任务／提及／请求／决策讨论及不可用主题**，不局限于仍在任务／决策索引中的主题。来源已移入归档的讨论不显示，其评论仍保留在日志中。文字搜索覆盖标题、来源标签及未删除、无冲突的评论内容。Posts 通过 [Orbit Comments](../orbit-comments/README.zh-CN.md) **0.0.1 Unreleased** 的 API 读取主题；Orbit Comments 提供评论服务、显示在正文旁页边便签中的文档／选区线程及右侧栏目录，请一起更新已安装使用方。未启用 Orbit Comments 时，该页签只显示“请启用 Orbit Comments 以读写评论。”。**Open comment view** 在 Comments 侧栏中打开文档线程。**Open source** 打开主题已确认的来源。`api.openPosts({member?,text?})` 可导航到此聚合视图。

所有视图使用同一个评论日志和 Orbit Comments 的 `renderDiscussion`。根作者可以 **Resolve thread / Reopen thread**；已解决的根阻止新回复，不影响已有文字／历史、任务状态或投票。本人编辑／删除仍检查版本。撰写期间主题、回复目标或你的身份发生变化时，会出现带 **Review latest topic (keep draft)**（审阅最新主题，保留草稿）的简短提示，审阅前不能发布；它不会发布或清空你的文字。文档线程使用不可变根评论 ID 及捕获的来源哈希／UTF-16 引用／上下文，不改写任意来源或猜测替代段落。漂移／重复锚点标为脱离／有歧义。同一文件的安全重命名在会话内可跟随；重载后或在另一设备上，讨论绑定到捕获路径上的页面，即使该页面已修改，因此只有本设备未观察到的重命名可能需要本人明确重新关联，除非唯一既有文档 ID 已确认身份。见[评论协议（英文）](../orbit-collab-core/CONTRACT.md#document-comments-and-consumer-api)。

监控复用 Identity 现有受保护范围：新默认包含安全笔记库 Markdown，但已有明确配置不变。引用／上下文属于共享历史，排除和卸载不会擦除旧副本。Comments 没有另一套共享存储或持久草稿恢复，页边便签和边栏卡片不是 Word／`.docx` 实现。2026-10-20 的隔离宿主检查覆盖了实时预览和阅读视图中的页边便签，以及启用和未启用 Orbit Comments 时 Board 的评论控件（见[验收记录（英文）](../../docs/orbit-upgrade-verification.md)）；输入法输入、其他主题及多设备同步仍未经验证。

## 讨论、决策与故障

- 评论按钮带有评论数，点击后共用讨论会**直接在**任务、提及、决策或 Posts 卡片**下方内嵌展开**，绝不弹窗或浮动；再次点击即折叠讨论，并保留未发送的草稿。任务详情同样内嵌显示讨论。每条评论都可就地回复：回复形成缩进线程；每条评论显示作者头像和成员配色的别名、相对时间及“已编辑”标记，悬停时可回复、编辑、删除、解决讨论和表达回应。`api.openDiscussion(id,{anchor?})` 打开可见卡片的内嵌线程；未启用 Orbit Comments 时报告“请启用 Orbit Comments 以读写评论。”。具备身份的协作者使用同一个日志，不另建存储。只有评论作者可编辑／软删除；旧文本保留在日志／历史／Git 中，删除不是擦除。内存草稿在普通刷新及折叠时保留，关闭视图或重载后丢失；后台刷新不会打断中文输入。受管理任务 Markdown 中的评论投影是派生内容；投影被手动修改时必须保留并审阅，不覆盖。
- 输入框是 Obsidian 内嵌的 Markdown 编辑器，使用实时预览，公式、列表、代码和链接在输入时即渲染；Cmd／Ctrl+Enter 发布，Esc 折叠。宿主不提供该编辑器时，回退为文本框加下方实时预览。已保存评论使用 Obsidian 原生 Markdown／LaTeX 渲染，异步渲染检查代次并清理 Component。**Like 和 Dislike** 切换每个评论／成员唯一的本人回应，再次选择当前项即撤回为 `neutral`。回应拥有独立因果版本，不编辑他人评论，计数去重，冲突在本人明确解决／撤回前不计数。它们不投票或改变任务。[Comments 指南](../orbit-comments/README.zh-CN.md#位置下划线与回应)说明选区操作、建议快捷键 `Mod+Shift+M`、精确源映射及 Identity 色叠层下划线。
- **Propose decision** 用任务上下文和任务的优先级打开 Decisions，默认保存为草案。修改问题须**新建提案**：保存后的定义即使处于草案状态也不可变。仅建立链接不会改变任务状态或结束投票。应用结果是在 Decisions 中独立、经审阅的所有者操作。最终任务写入时重新检查实时提供者、所有者及已审阅的决策头事件；这不保证分布式事务。
- 原生来源过期时须刷新并审阅。日志任务冲突显示在 **Needs resolution**，不计入普通数量；解决时须明确覆盖全部冲突字段。未知字段会安全停止。评论所有者可解决受支持的本人评论冲突；其他人的文字始终只读。
- Identity 缺失／不兼容会显示不可用状态，没有操作者则禁止写入。日志／工作区诊断阻止源编辑。保留损坏原件及冲突双方，不得删除历史来消除错误。失败的源编辑可能留下意图历史，而没有完成记录。

Board 提供 API v1，用于打开／筛选任务及工作区操作。每次操作重新获取 `app.plugins.plugins["orbit-board"]?.api`。协议与 Agent 请求详情统一放在 [CONTRACT.md（英文）](../orbit-collab-core/CONTRACT.md)，不另建 Board 存储实现。

## 本地提醒

运行 **Orbit Identity: Show my reminders** 或激活 Identity 的常驻提醒状态计数。其 **ReminderService** 根据当前操作者本地可用的记录生成本地应用内收件箱及新条目状态提示，**不自动弹出提醒 Notice**：指派与显式提及／请求、缺失截止日期确认、**三天内即将到期**／逾期的每日提醒、已指派文档的审阅、决策参与和评论提及。带 `status: review`、已指派且未归档的文档，**即使执行状态已完成／已取消仍保留审阅提醒**。提醒绝不猜测日期、接受候选项、改变任务／审阅状态或应用结果。

评论提及覆盖他人未删除、无冲突的任务／决策评论及文档／选区主题。文档／选区提醒要求 Orbit Comments 的评论服务提供已验证、当前允许的来源绑定，且根评论未解决、无冲突；缺少服务／绑定时不生成这些提醒。不推断来源重新关联或编辑。**`reminders.list`** 使用 `kind: task`、`decision`、`document` 或 `page`（等待审阅的 Agent 页面）；**Open item** 分别通过 Board、Decisions 或 `orbit-comments` API 打开，`page` 提醒直接打开其页面。整篇文档任务／审阅提醒仍使用 `task`。操作者／范围失效及诊断错误会立即清空并重新渲染已打开的收件箱，避免保留旧操作者内容。

Identity 默认 **`remindersEnabled: true`**，控制新条目状态提示及其本地 `shown` 回执记录；关闭后收件箱及待处理计数仍可用，不改变共享状态。**`reminders.list`** 和 **`reminders.ack`** 使用同一收件箱。已展示／已确认回执保存在 **`<config>/plugins/orbit-identity/reminders.json`**，必须留在本机；`shown` 记录状态提示，不证明已读。确认只消除本设备该版本提醒，不代表工作已完成，也不消除其他成员的提醒。其他成员只有在共享数据同步、运行 Obsidian／Identity 后才会收到自己的本地提醒。可选的 [Orbit Notify](../orbit-notify/README.zh-CN.md) 为这些提醒以及 Git 动态（例如其他成员的提及、评论和编辑）提供原生横幅。**不提供推送、邮件或离线远程投递，也不声称已通过多设备验收。** 详见 [Identity 提醒规则](../orbit-identity/README.zh-CN.md#本地提醒)。

## 数据、隐私与限制

Identity 管理成员／周报文件夹和作为权威来源的成员任务 Markdown，以及 **`Agent/collaboration/events/`、`index/`、`history/`、`member-folders/`、旧 `tasks/`、`decisions/`、`canvases/`、`members.json`、`settings.json`** 及 `tasks.base`。索引／名册快照是派生数据，历史和日志事件仅追加。旧 `.orbit-collab/events/` 继续读取，并逐字节镜像到新事件目录，不删除原件；相同 UUID 的相同事件去重，不一致则阻止写入。

监控来源的文字、任务属性、评论、筛选、登录名、选票和旧版本可能被外部同步共享。导出的画布还保留说明文字、人员、来源路径及依赖；没有锚点时，关联文件卡片可能展示整篇笔记。后续源编辑或排除设置不会擦除已有快照。扫描前配置排除；本地 Identity 偏好／基线、提醒回执及安装备份应留在本机。Board 不另写本地设置文件，不保存凭据；本地提醒服务由 Identity 管理。不提供模型调用、遥测、网络请求、身份认证、Git 提交／拉取／推送、实时在线状态、推送／邮件或离线远程提醒投递。同步、备份及仓库权限由你负责；不声称完整复现 Linear／Notion。

## 开发与验证

在仓库根目录执行：

```sh
node Obsidian/orbit-collab-core/build.mjs --check
node --test Obsidian/orbit-collab-core/test/*.test.cjs Obsidian/orbit-identity/test/*.test.cjs
node --test scripts/release-policy.test.mjs
```

这些离线入口检查生成文件及共享／适配器／安装器回归；覆盖仍在扩充，因此不承诺固定测试数量。请对当前集成源码重新运行检查；早先结果不能证明本次升级通过，离线通过也不表示宿主验收或发布批准。参见[核心验证与发布状态](../orbit-collab-core/README.zh-CN.md#验证与发布状态)。**宿主 UI 交互、原生 Markdown／Canvas／Tasks／Bases 渲染与交互、本地提醒界面及跨设备同步／投递仍未经验证。** 拖放、键盘访问、主题、来源过期竞态及插件重载需在隔离桌面笔记库验收；语法／LSP 输出不等于宿主验收。检查不得使用私有记录或付费模型调用。

## 刷新反馈

后台刷新绝不弹出通知：Identity 周期刷新失败保留在其状态栏和诊断中。Board 操作的错误显示在相关行或 Board 可关闭的状态行中，对话框中的错误显示在对话框内，讨论写入失败显示在保留的草稿旁。操作成功（包括保存共享视图）直接在原处体现结果，不弹出提示。只有在没有打开 Board 视图时显式执行的命令或链接失败，才会弹出通知。Git 通知须单独配置；Orbit 不控制 Git 传输。

## 卸载

1. 保留需要的草稿，在第三方插件中禁用 Board，然后关闭 Obsidian。
2. 只移除 `<config>/plugins/orbit-board/`；链接安装只移除链接。审阅备份内容后再删除 `.orbit-board-backup.*`。
3. 保留原生笔记、`Agent/collaboration/` 和旧 `.orbit-collab/events/`，其他插件／协作者仍使用它们。移除 Board 后任务仍是普通 Markdown，不擦除评论／历史或 Git 副本。共享历史清理须另行授权。

## 许可证

[MIT](../../LICENSE) © 2026 Orbit Labs contributors。
