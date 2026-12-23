# Orbit in Obsidian 个人效率版：设计

[English](design.md) | 简体中文

这是 Orbit in Obsidian 个人效率版的契约：产品的规则、它写入的文件，以及代码遵守的规则。[README](../README.zh-CN.md) 是给使用者的指南。[开发指南](development.zh-CN.md)说明怎样构建、检查和发布。

## 只有一个人

Orbit in Obsidian 个人效率版服务于一个人和他自己的库。每一项任务、选择记录、审阅和通知都是他的，所以产品里没有“别人”这个概念：

- **没有人员。** 没有账号、登录、成员、作者、负责人、所有者、权限或管理员：界面里没有，文件里没有，Agent 的请求里也没有。
- **没有 `@`。** 笔记里的 `@名字` 是普通文字。没有任何代码会高亮、补全或保存提及。
- **没有团队功能。** 没有投票、讨论、动态帖子、共享设置、成员文件夹，也没有同步引擎。Git 只读取。
- **没有团队用语。** 界面上的文字不出现这些词：团队、协作、成员、负责人、所有者、作者、提及、权限、决策、投票、讨论、分配、与我相关、维护者、管理员（英文：team、collaboration、member、assignee、owner、author、mention、permission、decision、vote、maintainer、admin）。“评论”（comment）可以使用。构建时会检查。

代码不保存任何身份，只有一个例外。评论记录像团队协作版的记录那样写明是谁写的，用占位符 `me` 代表使用者本人。这个占位符在每个库里都一样，不指任何人的名字，也从不显示。这样，同一个读取模块可以用于两个版本。

## 插件

| ID | 名称 | 安装 | 负责 |
| --- | --- | --- | --- |
| `orbit-personal` | Orbit in Obsidian 个人效率版 | 总是 | 记录服务：存储、任务、选择记录、归档和附件、笔记的属性、提醒、审阅、评论、笔记的历史、设置、Agent 的请求、正文宽度、新手指南 |
| `orbit-board` | Orbit Board | 总是 | 用列表、表格、看板和白板显示任务，旁边是详情；另有选择记录、审阅和评论标签页 |
| `orbit-notify` | Orbit Notify | 总是 | 待办、Agent 的通知和评论、系统横幅、其他插件提供的条目、改动日志和统计 |
| `orbit-split-explorer` | Orbit Split View | 总是 | 分成人工区和智能体区的文件列表 |
| `orbit-diagrams` | Orbit Diagrams | 总是 | Mermaid 图表、热力图和文件夹图 |
| `orbit-pdf` | Orbit PDF | 总是 | PDF 导出；没有 `orbit-personal` 也能工作 |
| `orbit-projects` | Orbit Projects | `--with-network` | 连接到 GitHub 仓库的文件夹；把笔记发布为议题 |
| `orbit-tweet-card` | Orbit Cards | `--with-network` | 把链接显示成卡片 |

其他插件每次使用时，都通过 `app.plugins.plugins["orbit-personal"]?.api` 找到记录服务，并检查 `version === 1`。它的组成部分有 `workspace`（任务）、`choices`、`reviews`、`lifecycle`、`comments`、`properties`（属性的顺序）、`router` 和 `request`。

- `api.status()` 返回 `{ state, message }`。`state` 是 `starting`、`ready`、`failed`（启动中止，`message` 说明原因，刷新会再试一次）或 `stopped`（插件已停用）。只有 `ready` 时，`api.ready()` 才为真。
- `api.settle()` 立即完成到期的工作：读取有变化的任务文件，扫描有变化的笔记。没有变化时什么都不读。看板在每次操作前调用它。`api.refresh()` 重新读取任务库和整个库，只用于明确的刷新。
- 笔记变化后 250 毫秒扫描，任务文件变化后 80 毫秒重新读取。
- 状态或问题变化时触发 `orbit-personal:changed`，任务变化时触发 `orbit-workspace:changed`；其他内容对应 `orbit-choices:changed`、`orbit-reviews:changed`、`orbit-personal:comments` 和 `orbit-lifecycle:changed`。

路由器 `app[Symbol.for("orbit.shared.v1")].router` 用来跨插件打开位置。`orbit-personal` 注册 `changes.open`；看板注册 `board.openTask`、`board.openChoice` 和 `board.openSection`。Orbit Projects 不注册路由，其他插件使用它的 `api`。

## 存储

除了 Split View 的规则，Orbit 在库里保存的内容都在顶层的一个文件夹 `Orbit/` 里。使用者会打开的在这个文件夹的顶层，只给插件读的在 `Orbit/data/`。

### 位置

路径来自 `core/store-layout.js` 里的 `place(key)`。其他模块都不自己拼写路径。

| 键 | 路径 | 内容 |
| --- | --- | --- |
| `root` | `Orbit` | – |
| `marker` | `Orbit/store.json` | `{"schema": 1, "store": "orbit-personal", "layout": 1, "migratedSchema": 2}` |
| `readme` | `Orbit/README.md` | 一页说明，写明这个文件夹里有什么 |
| `tasks` | `Orbit/任务.md` | 0.0.2 到 0.0.9 的任务清单，只读取一次 |
| `projects` | `Orbit/projects.json` | `{schema: 1, projects}`：连接到 GitHub 的文件夹 |
| `canvases` | `Orbit/画布` | 从看板导出的画布 |
| `data` | `Orbit/data` | – |
| `scope` | `Orbit/data/scope.json` | `{schema: 1, watchedFolders, excludedFolders}`，使用者改过之后才有 |
| `docMeta` | `Orbit/data/doc-meta.json` | 保留；没有代码写入它 |
| `attachments` | `Orbit/data/attachments.json` | `{schema: 1, updatedAt, assets}`：附件，以及用到它们的笔记 |
| `tasksDb` | `Orbit/data/tasks` | `<YYYY-MM>/local--<device>.jsonl`：任务 |
| `choices` | `Orbit/data/choices` | `<uuid>.json`：每条选择记录一个文件 |
| `publications` | `Orbit/data/publications` | `<uuid>.json`：哪篇笔记对应哪个议题 |
| `history` | `Orbit/data/history` | `<YYYY-MM>/<device>.jsonl`：任务的改动 |
| `explorer` | `Orbit/data/explorer` | `<YYYY-MM>/<device>.jsonl`：Split View 的历史 |
| `state` | `Orbit/data/state` | `<name>--<device>.json`：跟随使用者到其他设备的状态 |
| `comments` | `Orbit/data/comments` | `<YYYY-MM>/<event>.json`：每条评论和每次改动各一个文件 |

`state/` 里的名称有 `personal`（显示过和已读的提醒）、`notify`（已读标记、归档和推迟的待办、上次查看个人动态的时间）、`lifecycle-ops`（这台设备归档和删除过什么）和 `whiteboard`（位置，是一个 `.jsonl` 文件）。

### 文件的规则

- **一个文件只有一台设备写。** 任务、任务历史、Split View 的历史和状态文件，名称里都带有写入设备的 ID；评论的每次改动都是新文件。所以两台设备不会写同一个文件。读取时把所有设备的文件合在一起。
- **每台设备都可能写入的文件** 有选择记录、`scope.json`、`projects.json`、发布记录和 `attachments.json`。选择记录和 `projects.json` 在每次改动前都会重新读取，并一次替换完成。
- **读不出来的文件** 从不当作空文件，也从不被覆盖。已知的内容保留，Orbit 会自动重新读取：任务、笔记、评论和设置在 2、10 和 60 秒后，之后每分钟一次。任务、笔记、选择记录、扫描范围和设置出了问题时，状态栏会说明。归档记录或统计文件的内容不是 JSON 时，会改用带有 `unreadable` 的名称保留下来。
- **设置。** 插件的 `data.json` 只保存使用者设置的内容，因为同步工具可能把它带到其他设备。它读不出来时，继续使用现在的设置，并先另存一份 `data.unreadable-<hash>.json`，然后才会替换它。
- **任务历史和 Split View 的历史** 保留 24 个月。任务历史从最新的月份往前算，这个月份必须紧接着另一个有记录的月份，而且不在将来，所以时钟出过一次错也不会删掉任何内容。每台设备只删除自己的文件。
- **不创建其他内容**：没用到的功能不会留下空文件夹。

### 存储之外

- 库顶层的 `.split-explorer` 保存使用者为智能体区设置的规则。它在每台设备上应该相同，所以以最后一次保存为准。没有记录服务时，Split View 把历史保存在 `.split-explorer-history/`；存储建立后，再移到 `Orbit/data/explorer/`。
- 只属于一台设备的内容，从不写进库的笔记，也不写进存储：

  | 位置，在 `<config>/plugins/` 之下 | 内容 |
  | --- | --- |
  | `orbit-personal/diagnostics/<YYYY-MM>.jsonl` | 诊断记录，保留三个月 |
  | `orbit-personal/properties/last-run.json` | 撤回最近一次属性整理所需的记录，更早的在 `earlier` 里，一共 50 次 |
  | `orbit-notify/activity/<device>/` | `log.jsonl`、`snapshot.json` 和 `stats/days.json` |
  | `orbit-notify/delivery/<device>.json` | Agent 发来的通知，以及发送过哪些横幅 |
  | `orbit-split-explorer/pending-drop-<device>.jsonl` | 正在进行的移动，以防 Obsidian 中途退出 |
  | `orbit-tweet-card/cache.json` | 保存的卡片 |
  | `orbit-projects/snapshots/` | 上次从 GitHub 读到的列表 |

- Obsidian 的本地存储里有设备的 ID、视图选择、正文宽度、还没发送的评论、上次查看笔记历史的时间，以及 Orbit Projects 已发送到 GitHub 但还没记录下来的内容。
- 安装程序运行时，把原件和一份日志放在 `<config>/.orbit-personal-install-<random>/`。结束时会删除这个文件夹；只有某些内容恢复不了时才会留下。Orbit Projects 和 Orbit Cards 已经安装时会一起更新，只有加上 `--with-network` 才会启用它们。安装程序只在 `--exclude` 要添加文件夹时才读取 `scope.json`。

## 任务

- **一个任务是一系列记录行**，在 `Orbit/data/tasks/<YYYY-MM>/local--<device>.jsonl` 里。每行是 `{schema: 1, op, id, at, rev, values, source}`，`op` 是 `create`、`update`、`delete` 或 `migrate`。`update` 在 `changed` 里写明改了哪些字段，同时仍保存全部的值，这样 0.0.11 也能读取。
- **合并。** 所有设备的所有行按时间排序。`update` 只应用 `changed` 里的字段，所以两台设备改动不同的字段时，两处都会保留。每一行的时间都排在这个任务已知的最后一行之后，所以偏慢的时钟不会让改动失效。跟随笔记改名不算编辑，不会让已删除的任务重新出现。读不出来的行会跳过，并计入诊断记录；文件的其余部分照常读取。
- **字段**：`title`、`description`、`status`、`priority`、`due`、`labels`、`project`、`cycle`、`parentId`、`related`、`blockedBy`、`links`、`note`、`rank`、`archived`、`createdAt`、`updatedAt`。状态：`backlog`、`todo`、`in-progress`、`in-review`、`done`、`canceled`。优先级：`none`、`low`、`medium`、`high`、`urgent`。请求里有其他字段时会被拒绝。标题是一行 1 到 300 个字符；更长的会被拒绝，不会截断。新的截止日期必须是日历上存在的日期。
- **关系。** 新的父任务、前置任务或关联任务，会对照任务图（`core/task-graph.js`）检查，形成环时拒绝。已经存在的关系会保留，即使另一个任务已经删除。
- **`heads`** 标明某人看到的是任务的哪个状态。`expectedHeads` 不一致的改动以 `CONFLICT` 失败。
- **关联会跟着走。** 在 Obsidian 里重命名笔记或文件夹时，任务的 `note` 和 `links` 会跟着更新。
- **历史。** 每次改动都在 `Orbit/data/history/` 里加一行：`created`、`changed` 或 `removed`，写明改动前后的字段。超过 240 个字符的说明只记录哈希值。
- **看板里的详情** 会跟上别处的改动，只保存改过的字段，没保存的文字在十秒内可以撤销找回。同一个字段在别处也改了时，第一次保存显示较新的内容，第二次保存以使用者的为准。

### 笔记中的复选框

- 笔记里的复选框（`- [ ]`）列为 `todo` 类的记录。它有标题和三种状态之一：未完成、已完成（`x`）、已取消（`-`）。其中的 `@名字` 和 `#标签` 都是普通文字。
- 代码、公式和隐藏文字里的复选框不列出；引用和标注里的会列出。
- 勾选和改名只改动那一行，并保留它的块 ID。Orbit 不会添加块 ID。两者都通过打开的编辑器写入，所以还没保存的输入会保留。有两个文字相同的复选框时，要么改对那一个，要么拒绝改动。
- 超过 300 个字符的复选框可以勾选，不能改名。重复的复选框（`🔁`）通过 Tasks 插件勾选；没有这个插件时，拒绝勾选。

### 扫描哪些内容

- 扫描覆盖扫描范围内的笔记：默认是所有笔记，不包括已排除的文件夹、隐藏文件夹、归档文件夹、`Orbit/` 和在 Obsidian 里排除的文件。
- Obsidian 的索引显示含有复选框的笔记都会读取。索引还没有读到的笔记里，读取最近改动的 5,000 篇，状态栏会说明。超过 2 MiB 的笔记会跳过。

## 选择记录

- 一条选择记录是一个文件，`Orbit/data/choices/<uuid>.json`：`id`、`title`、`context`、`options`、`chosenId`、`rationale`、`status`、`priority`、`revisitAt`、`links`（`tasks`、`notes`、`choices`）、`createdAt`、`updatedAt`、`history`（最近 50 步）、`deleted` 和 `rev`。
- `status` 是 `open`、`settled` 或 `archived`。选定一个方案，记录就变为已选定；没有选定方案的记录不能标为已选定。
- 2 到 20 个方案，每个方案有 `label`（200 个字符）、`pros` 和 `cons`（各 1,000 个）。标题最多 300 个字符，`context` 和 `rationale` 各 10,000 个。太长的文字和不存在的日期会被拒绝，不会被改掉。
- 文件和同步工具留在旁边的副本之中，以较新的一份为准。较旧的副本留在磁盘上。
- Agent 用文字发送方案时，文字相同的方案保留原来的 ID，所以已选定的方案不会变成另一个。
- 在笔记里，选择记录是一个 `orbit-choice` 代码块，里面只有 ID。卡片根据文件绘制。
- 删除只是把选择记录标为已删除，`choice.restore` 可以恢复它。在 Obsidian 里改名时，关联的笔记会跟着更新。

## 审阅

页面的属性里有 `status: review` 时，它在等待使用者审阅。`orbit_review` 说明到了哪一步：

| `status` | `orbit_review` | 含义 |
| --- | --- | --- |
| `review` | 没有、`pending`，或上一轮留下的 `approved` | 等待审阅 |
| `review` | `changes-requested` | 使用者要求修改；在等写页面的一方 |
| `review` | `revised` | 已修改；再次等待审阅 |
| 没有 | `approved` | 已通过（`orbit_reviewed: <YYYY-MM-DD>`） |

- 使用者在看板、Orbit Notify 或 Split View 里通过页面，或要求修改。Agent 用 `review.request` 送审，用 `review.revised` 报告已修改。
- 每一步以页面本身为准，不以 Obsidian 的索引为准，并由 Obsidian 自己的属性写入功能通过打开的编辑器写入。它只改动这三个属性，不在正文里写任何内容。
- 归档的页面不参与审阅。属性读不出来的页面保持不变，并给出提示。
- 没有审阅人名单，也没有多轮审阅。

## 笔记的属性

所有笔记使用同一套属性：`added` 和 `updated`（日期）、`Agent`（由 `程序 · 模型` 组成的列表）和 `Types`（从十二种类型里选的列表）。[README](../README.zh-CN.md#笔记的属性) 说明每个属性的内容，以及哪些名称会改成它们。代码在 `plugins/orbit-personal/src/`：`property-plan.js`（纯函数，文字进、文字出）、`property-service.js`（读写库）和 `property-dialog.js`。

- **顺序。** Orbit 和 Obsidian 使用的属性，顺序由 `core/property-order.js` 里的 `ORDER` 规定：`added`、`updated`、`Agent`、`Types`、`origin`、`status`、`orbit_review`、`orbit_reviewed`、`orbit_kind`、`orbit_period`、`workspace`、`aliases`、`tags`、`cssclasses`、`sources`、`editor-width`。使用者自己的属性排在后面，保持原来的先后。Split View 使用同样的顺序。
- **只改动属性部分。** 下面的正文一个字节都不变，换行符和字节顺序标记也不变。
- **不能确定的保持原样。** 不能按它的类型读取的值，照原样保留，并列在 `kept` 里。两个名称的日期不同时，不会合并。属性重复、夹有注释、有一行不是属性，或超过 2,000 行时，整个属性部分都不改动；Obsidian 读不出来，或改动后它会读到另一个值时，也是这样。
- **一次整理的范围**：Markdown 笔记，不包括隐藏文件夹、`Orbit/`、归档文件夹、在 Obsidian 里排除的文件，以及模板的文件夹（Templater 和 Obsidian 自带的插件）。Excalidraw 绘图不改动。
- **没有说出新内容的标签** 要对照整个库来判断：只有在每一篇带有它的笔记里，标题、文件夹、`Agent` 或 `Types` 都用完整的词说了同样的意思，并且没有正文、查询或数据库文件用到它，才算。`orbit/log` 和 `orbit/agent` 改成 `Types`。
- **由使用者决定。** 窗口先列出每一处改动，然后才改。使用者自己的属性都会保留，除非使用者打开它的开关。`ORDER` 里的属性和名称以 `orbit_` 开头的属性，从不列出来供去掉。
- **怎样撤回。** 改动第一篇笔记之前，先把旧的和新的属性部分写入 `properties/last-run.json`；写不进去时，不改动任何笔记。撤销会撤回最近一次整理，只在新的属性部分还原样存在时，才把旧的放回去；笔记以同样的名称移到了别的文件夹时也一样。保留最近 50 次整理。文件正被占用的笔记会留在记录里，等下次撤销。
- **整理进行时**，读取之后又变了的笔记会跳过，并列出名称。同一时间只进行一次整理。

## 提醒和通知

- **待办** 包括三天内到期或已逾期的任务、等待审阅的页面、复盘日期在三天内的选择记录，以及其他插件通过 Orbit Notify 的 `api.provide(id, { list, onChange })` 提供的条目。
- **通知** 由 Agent 通过 `notify.review` 发来。它们保存 30 天，最多 500 条，留在收到它们的设备上。`key` 相同或内容相同的，只保留一条。
- **横幅**：有新内容时弹出一条，几条同时到达时合并。到期的任务或选择记录，每天会再弹一次。系统拒绝显示的横幅，会在面板里显示，并带有 **重试**。
- **标记跟随使用者**，保存在 `state/notify--<device>.json`：已读、已归档、已推迟、横幅已显示。**明天提醒** 在所有设备上只提醒一次，已经打开过的待办也一样。在 Obsidian 里给页面改名后，它的标记会保留。

## 个人动态

- 改动日志由 Orbit Notify 自己保存，每台设备一份。`log.jsonl` 的一行是一批改动：时间、来源和改动内容（添加、修改、改名、删除、新建或完成任务、审阅的一步）。它只保存路径和 ID，从不保存文字，最多保留 120 天。
- **两种来源。** `local`（我）是紧跟在使用者自己的操作之后、发生在这台设备的 Obsidian 里的改动：30 秒内在这篇笔记里打过字；新笔记在 5 秒内被打开；操作后 3 秒内添加、重命名或删除了文件；点击或用键盘按下按钮后 1.5 秒内的保存；或使用者自己的文件操作后 2 秒内的保存。使用者整理属性的笔记，也算他的改动；由请求整理的不算。`outside`（外部）是其他所有改动。这是根据时间做出的推断，界面上也这样说明。
- 启动时，把库与 `snapshot.json` 比较，所以 Obsidian 关闭期间的改动显示为外部。大小和时间都相同时，才识别为改名。
- 还没写入的内容，在 Obsidian 退出和窗口关闭时写入。Obsidian 最多为此等三秒。
- 移动会记在日志里，但不列出。

## 统计

个人动态的第二个视图：由组件组成的面板，显示近 7 天、30 天、90 天或 1 年。没有排名，没有人员，各台设备的数字也不会合在一起。

- **一个文件**，`stats/days.json`：`{version: 2, last, days}`。每一天有按来源的计数、每个页面增加和删除的字数、按小时的改动、任务和审阅的步骤，以及关键词。`last` 是已经统计到的最后一条日志；启动时，在它之后的日志会补上计数，不含字数。文件保留 400 天。更新版本写的文件，既不读取也不写入。
- **字数** 按看得见的文字计算：不含属性、隐藏块和链接的目标。打开着的笔记，以及最近打开或改动过的 64 篇（每篇在内存里最多 512 KiB），逐行比较改动前后，只计入改变的字；移动的行不计入。其他笔记计入改动前后的字数差。新笔记计入全部字数。笔记的各行只留在内存里，从不写入文件。
- **绘图**（`*.excalidraw.md`）没有字数。
- **关键词** 按页面计数。一次改动最多加入一篇笔记的 40 个词，一天最多保留 400 个，每个词写成 `[word, pages, named, keys]`，其中的键是路径的哈希值，最多保留 12 个。在一段时间里，一个词对每个页面只计一次。至少有三个页面写到它，或者某个页面的名称里有它，它才会显示。面板显示一天的 40 个关键词，一段时间的 60 个。
- **分数**（活跃度，0 到 100）就是 [README](../README.zh-CN.md#统计) 里的表格。每个部分每天最多计到上限，把这段时间折算成每周的量，得分是权重 × √（每周的量 ÷ 每周参考值），最多等于权重。它计入统计有记录以来的日子，至少最近 7 天，最多为所选范围。单独一天的分数不含节奏，换算到 100，每个部分以每周参考值的五分之一为准。
- **面板** 是 `orbit-core/stats/stats-view.js`。它在显示时读取，显示期间有新数字时也会读取。读取 15 秒没有进展就结束，并显示 **重试**。范围、布局和组件保存在设备上。
- **启动。** 布局就绪之后，改动日志和统计先后作为后台任务启动，所以 Obsidian 从不等它们。

## 评论

使用者评论自己的笔记。Agent 替使用者评论、回复和解决。每条评论、回复和改动都是一个 JSON 文件，只写一次，之后不再改动：`{schema: 1, id, entity: "comment", entityId, at, parents, patch}`（`plugins/orbit-personal/src/comment-store.js`）。

- **记录。** 一条评论的各个事件，合并成团队协作版的读取模块所用的记录（`orbit-core/collab/comment-read-model.js`）。一组评论的第一条保存笔记和所评论的内容；每条评论都保存写下它时笔记的版本。一条评论最多 20,000 个字符，一个事件最多 64 KiB。检查不通过的文件，或更新版本写的文件，会搁置一旁，其余照常读取。
- **重新读取。** 读不出来的评论文件，在 2、10 和 60 秒后重新读取。笔记读不出来时，它的评论保留原来的位置。
- **谁写的。** 使用者写的，`authors` 是 `["me"]`；Agent 写的，是 `["agent", "me"]`，并带有 `agent: {harness, model}`。使用者的评论显示“你”；Agent 的显示 `@<Harness>/<Model>` 和 `@Agent`。
- **两台设备。** 两台设备同时做的改动都会保留。每个字段取没有被后续改动取代的最后一次改动。是否已解决、属于哪篇笔记、评论哪段内容，以最新的为准。如果两边的正文不同，或者一台设备删除、另一台设备编辑，这条记录就有冲突，由使用者选择。前一次改动还没到达时，后一次改动会先等着。
- **笔记。** 在 Obsidian 里重命名或移动笔记时，评论会跟着走。多次改名会逐一处理，从改名前评论所在的位置算起。笔记回到评论以前所在的位置时，评论会重新出现，不需要写入。每篇笔记都可以评论，归档的和私人的也可以；Orbit 自己的文件不可以。没有任何代码会自行删除评论。
- **所评论的内容。** 内容被改写后，会沿着笔记的各个版本查找它，版本来自 Git、Obsidian Sync 和文件恢复。评论读取每一个版本（`history-changes.js`），只有历史页面会合并半小时内的版本。第一次没找到后 30 秒会再查一次，某个来源连接上时也会再查，之后最多每五分钟一次，而且只在有人查看评论时才查。确定不了时，这条评论就脱离原文。
- **Agent** 使用 `comment.threads`、`comment.thread`、`comment.select`、`comment.post`、`comment.reply` 和 `comment.state`，字段和结果与团队协作版相同。是谁写的，从不取自请求；`author` 也不能用来筛选。其他 `comment.*` 请求是界面自己用的，以使用者的身份写入。
- **重复发送回复。** `comment.reply` 上的 `requestId`、`expectedTopicHeads` 和 `expectedSourceHash` 让同一台设备上的重试不会重复写入。`requestId` 会成为这条回复的 ID。重试必须与第一个事件的评论组、被回复的评论、正文、程序和模型一致。如果这个 ID、评论组或被回复的评论还在等前一次改动，或者搁置的文件写有这个 ID，或没有写明属于哪条评论，新的写入会以 `CONFLICT` 拒绝。团队协作版不接受这些字段。
- **界面。** 页边、标记、选中文字后的按钮、结构选择、侧栏和评论组视图，都来自 `orbit-core/comments/`。`orbit-personal` 把它们作为子插件，配上一个适配器（`comment-interface.js` 里的 `personalAdapter`）：只有一个人，什么都可以做，没有关于人的文字，没有看板视图，没有永久删除。删除的评论，八秒内可以在页边、侧栏和评论组里找回。之后，没有回复的评论会从列表里消失：整组都已删除时，侧栏、看板和 `comment.threads` 不再列出，`comment.thread` 仍会返回。构建时把 `orbit-core/comments/styles.css` 接在插件的样式表后面。

## 笔记的历史

页面是共用的视图 `orbit-core/collab/changes-view.js`。`orbit-personal` 把它的来源注册为能力 `changes`（`history-source.js`），所以视图自己从不访问 Git 或 Obsidian Sync。所有来源的版本排在同一条时间线上，每个版本都写明来源。

- **Git**，库在 Git 工作区里时可用。列出改动过这篇笔记的提交，重命名前后都算；30 分钟内的提交合为一条。已保存但没提交的内容单独成一条。Orbit 只读取，使用 `orbit-core/node/git-history.js`：不经过 shell，路径作为参数传递，限时 15 秒，不取可选的锁，不延迟抓取。
- **Obsidian Sync**，已开启并连接时可用，通过这个核心插件自己的方法（`getHistory`、`getContentForVersion`）。每个方法使用前都先确认存在。版本的正文只在显示时读取。从不读取 Sync 记录里的姓名和地址。
- **文件恢复**，这个核心插件开启时可用：它在本设备上的快照，只读取。
- **限制。** 超过 1 MiB 的版本不做对比。页面显示最近 300 个版本，并会说明。
- **问题是一种状态，从不弹出错误框**：没有 Git，没有仓库或没有提交，笔记被忽略，Sync 没有连接或读不出来。没有版本的笔记，会说明怎样才能有版本。
- 笔记保存后，或 Git 的 HEAD 移动后 1.5 秒，视图会重新读取。上次查看之后才到达的提交算作新的。历史不在库里写入任何内容；上次查看的时间和提交，保存在设备的本地存储里。

## 归档和附件

- 归档把文件和文件夹移到 `Archive/<YYYY-MM>/`，或移到请求指定的文件夹，它必须在归档文件夹之内。文件夹整个移动。名称已被占用时加上编号。
- 移动后的笔记，其中的相对链接会调整；恢复时，换回原来的链接。
- 任务或选择记录随它最后一篇未归档的笔记一起归档，随其中第一篇回来的笔记一起回来。使用者自己归档的，不会带回来。
- `state/lifecycle-ops--<device>.json` 保存这台设备最近 1,000 次归档和删除。移动第一个文件之前，先写入这条记录。中途退出后，下次启动会确认已经完成的部分，不再移动任何文件，并列出留在原处的内容。早期版本的 `lifecycle-ops.json` 只读取，从不写入。
- 手动把页面移出归档，等于恢复。归档或 `document.delete` 之后，没有变过的文件重新出现在原来的位置，也等于恢复，即使这发生在 Obsidian 关闭期间。同名的新页面不算；在此期间编辑过的页面，要用 `lifecycle.restore` 恢复。
- 删除时，使用者在 Obsidian 里选了哪个回收站，就用哪个。
- `attachments.json` 由库里的内容得出，只有附件或它的使用情况变化时才写入。笔记、画布和数据库文件不算附件。有笔记或画布读不出来时，不会把任何附件当作没有用到而收走。

## Split View

Split View 由 `orbit-core/split-explorer/` 的核心和一个适配器组成：`personal-suite.js`、`personal-reviews.js` 和 `personal-strings.js`。

- 文件属于哪个区，按这个顺序决定：它的属性（默认是 `workspace`）、规则、是否隐藏、所在的文件夹。`AGENTS.md` 默认是一条规则。
- `Types` 决定页面是日志（`Log`、`Changelog`）、Agent 文档（`Research`、`Summary`），还是普通页面（其他类型）。没有 `Types` 时，看标签 `orbit/log` 和 `orbit/agent`，再看规则 `record:` 和 `audit:`。标记页面时写入 `Types`。
- `Orbit/` 始终在智能体区。设置里没有关于 Git 的部分。

## 新手指南

- 这次启动建立了存储时，指南会自动打开。以前就有存储的库会记为 `existing`，什么都不打开。
- `orbit-personal` 的设置里，`guide` 的值是 `shown`（自动打开过）、`dismissed`（使用者关闭了它）或 `existing`。如果指南打开时停用了插件，值仍是 `shown`，下次启动时会再打开。
- 它列出已启用的插件和四个步骤：第一个任务（有任务就算完成）、需要处理的事、笔记的历史，以及 Agent。

## PDF 导出

规则只有一句：PDF 看起来与屏幕上的笔记一样。

- **同一个渲染器，同样的样式。** Obsidian 自己的渲染器把笔记绘制到一个隐藏的窗口里，外层元素与阅读视图相同。应用的样式表按原文复制。`screen` 的规则保留，`print` 的规则去掉，除非使用者要求使用主题的打印规则。
- **纸张用 CSS 描述。** 页面大小、页边距、页眉和页脚是一条 `@page` 规则。表格、公式和很长的代码行会缩放到放得下。
- **各种文字。** 在 macOS 上，应用用一种隐藏的系统字体显示中文、日文和韩文，PDF 无法保存这种字体。打印窗口在每个字体列表后面加上公开的字体（`src/print-document.js`）。
- **打印之后**，在文件末尾追加一段内容，修正书签和字符表（`src/print-document.js`、`src/cjk-text.js`），这样搜索时找到的是写下的字，而不是外形相同的部首。各字体画法不同的部首，按字体名称区分。
- **预览就是文件。** 导出会等当前选项的预览做好。文件就是这份预览，或者是重新打印的所选页码。页码范围只用于这一次导出，不会记住。
- **每篇笔记一个 PDF** 时导出整篇笔记，从不覆盖文件。
- **Obsidian 自带的导出是替换，不是移除。** Orbit PDF 启用时替换笔记视图的一个方法，停用时放回原来的方法。
- **不在库里写入。** Orbit PDF 只写入这些内容：使用者选定位置的 PDF、系统临时文件夹里的预览文件，以及它自己的设置。读不出来的设置文件会另存一份，导出从不替换它。
- **Obsidian 的内部接口**：隐藏的窗口和打印请求，就是 Obsidian 自带导出所用的。只有 `src/print-document.js` 知道它们。

## 图表、项目和卡片

- **Orbit Diagrams** 给 Obsidian 绘制的图表配色，并增加两种代码块：`heatmap` 和 `orbit-folders`。它不向外发送任何内容。
- **Orbit Projects** 每次改动前都重新读取 `Orbit/projects.json`；读不出来的文件从不覆盖。文件夹改名后，连接会跟着更新。登录时先问 `gh auth token`，再问 `git credential fill`，最后查看 Obsidian 的密钥存储。
- **发布** 把笔记里看得见的文字作为一个议题发出，之后都更新这个议题。隐藏的文字、属性、查询（Dataview、Bases、Tasks、Obsidian 的搜索和 Orbit 自己的代码块）、库里的链接和图片，以及本机和本机程序的地址，都不会带出去。私人文件夹、隐藏文件夹和 Orbit 自己的文件夹里的笔记不会发布，也不会发布到默认仓库，除非连接的就是那个私人文件夹。已发出但还没记录的内容会保存在设备上，所以丢失了答复也不会新建第二个议题。
- **Orbit Cards** 只改动独占一行的链接，从不改动代码、公式、注释或属性里的例子，也从不改动使用者写的标题。每次请求前，它都会拒绝本机和本地网络的地址，包括 `198.18.0.0/15`，并且只连接检查过的那个地址。它保留 300 张卡片。

## Agent 的请求

`agent.mjs` 把一个 JSON 请求发给正在运行的插件，并输出结果。`notify.*` 交给 Orbit Notify，`projects.*` 交给 Orbit Projects，`cards.*` 交给 Orbit Cards，其余都交给 `orbit-personal`。[README](../README.zh-CN.md#agent) 说明字段和结果。完整的列表：

| 分组 | 请求 |
| --- | --- |
| 任务 | `workspace.query`、`workspace.scan`、`workspace.canvas`、`workspace.migrate`、`task.create`、`task.update`、`task.toggle`、`task.link`、`task.unlink`、`history.query`、`board.layout.get`、`board.layout.set`、`scope.get`、`scope.set`、`reminders.list` |
| 选择记录 | `choice.list`、`choice.get`、`choice.create`、`choice.update`、`choice.conclude`、`choice.archive`、`choice.delete`、`choice.restore` |
| 审阅 | `review.list`、`review.get`、`review.request`、`review.revised`、`review.approve`、`review.changes` |
| 属性 | `document.normalize`、`document.normalizeAll`、`document.undoNormalize` |
| 归档 | `lifecycle.impact`、`lifecycle.archive`、`lifecycle.restore`、`lifecycle.scan`、`lifecycle.collect`、`lifecycle.health`、`document.archive`、`document.delete`、`document.restore`、`document.attachments`、`document.health` |
| 评论 | `comment.threads`、`comment.thread`、`comment.select`、`comment.post`、`comment.reply`、`comment.state`、`comment.query`、`comment.capture`、`comment.add`、`comment.edit`、`comment.resolve`、`comment.reattach`、`comment.open` |
| 通知 | `notify.review`、`notify.list`、`notify.read`、`notify.stats` |
| 项目 | `projects.list`、`projects.set`、`projects.status` |
| 卡片 | `cards.switch`、`cards.resize`、`cards.refresh` |
| 维护 | `diagnostics.recent`、`diagnostics.stats`、`diagnostics.flush`、`maintenance.rebuild` |

拒绝时会返回一个保持不变的代码，例如 `CONFLICT`、`NOT_FOUND`、`NOT_READY` 或 `INVALID_ARGUMENT`，以及一句可能会改写的说明。

## 早期版本的库

- **0.0.2 到 0.0.9** 把任务保存在 `Orbit/任务.md` 和季度页里，这些页面按属性 `orbit_kind: tasks` 查找。第一次启动会把任务移到 `Orbit/data/tasks/`，并从页面里去掉；页面上的其他文字保留。标记文件里的 `migratedSchema: 2` 表示已经完成。
- **0.0.1** 把记录保存在 `Collaboration/`，插件 ID 是 `orbit-identity`。现在已经没有代码移动它的记录；0.0.9 是最后一个会移动的版本。安装程序会拒绝这样的库，不改动任何内容，并说明该怎么做：先安装 0.0.9，启动一次 Obsidian，再安装本版本。
- 开启 Obsidian Sync 时，第一次启动最多等一分钟，直到 Sync 没有内容要下载。这样，第二台设备收到的是现有的存储，而不是自己再建一个。

## 代码规则

- `core/` 放两个插件共用的内容。只有一个插件使用的模块，放在那个插件的 `src/` 里。
- **网络。** 六个离线插件不发出请求。Obsidian Sync 的版本通过它的核心插件读取。Orbit PDF 从应用自己的地址（`app://`）读取应用的样式表。
- **进程。** 只有两个模块可以写有 `child_process`（`build.mjs` 里的 `PROCESS_MODULES`）：`orbit-personal` 里的 `orbit-core/node/git-history.js`，用来读取 Git；`plugins/orbit-projects/src/auth.js`，用来获取 GitHub 登录。其他任何模块写有它时，构建都会拒绝。
- 任何文件都没有写明人名的字段。
- 代码、测试和样式表里没有注释，只允许脚本首行的解释器声明。名称说明它是什么，规则写成测试，理由写进提交说明或这些文档。
- 插件的 `styles.css` 只放自己的规则。界面组件的样式来自 `orbit-core/ui/kit-styles.js`，每个窗口只加一次。使用界面组件的插件，卸载时都调用 `closeOverlays(this)` 和 `releaseKitStyles(this)`。Orbit Diagrams 和 Orbit Cards 不带界面组件的样式表。
- `onload` 最多等待一批读取。视图先绘制，再加载内容。布局就绪之后的工作交给启动调度器，正在处理的按钮使用 `runBusy`。
- 界面文字都经过 `t()`（`orbit-core/runtime/i18n.js`），以英文文字为键。中文在 `orbit-core/locales/personal/`、`orbit-core/locales/shared/` 或插件的 `src/catalog.js` 里。Split View、Orbit Diagrams 和 Orbit Cards 把两种文字放在代码旁边的表里。
- 后台的失败会成为状态栏里的一个问题或一条诊断记录，从不弹出窗口。
- 共用代码在 `orbit-core/`，用 `npm run sync:core` 从团队协作版的分支取得。插件包不包含 `orbit-core/collab/` 或 `orbit-core/locales/collab/` 的任何模块，除非 `build.mjs` 里的 `SHARED_COLLAB_MODULES` 为它列出。改动这份列表，就要改动本文档：

  | 插件 | `orbit-core/collab/` 的模块 |
  | --- | --- |
  | `orbit-board` | `closed-draft` |
  | `orbit-notify` | `agent-identity`、`agent-tags`、`excerpt`、`flash`、`identities`、`person-style`、`reveal` |
  | `orbit-personal` | `agent-identity`、`agent-tags`、`anchor-follow`、`anchor-track`、`assignees`（这里始终为空）、`changes`、`changes-view`、`closed-draft`、`comment-anchor`、`comment-origin`、`comment-read-model`、`comment-records`、`comment-render`、`comment-selector`、`document-state`、`editing`、`excerpt`、`flash`、`history-source`、`identities`、`mentions`、`notification-links`、`passage-place`、`person-style`、`piece-index`、`reveal`、`row-match`、`row-weigh`、`structure`、`text-rows`、`ui-kit`、`version-map` |
