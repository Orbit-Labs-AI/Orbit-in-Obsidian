# Orbit Decisions

[English](README.md) | 简体中文

在 Markdown 中进行透明、具名的决策：提出问题，明确保存本人选票，查看每个人的选择，再由创建者主动记录并应用结果。**0.0.2 尚未发布。请同时更新 Orbit Identity、Orbit Board、Orbit Decisions 和 Orbit Comments。** 计数和法定人数不会替你作决定。

这是本地优先的协作工具，不是不记名投票服务、身份认证系统或完整的 Linear／Notion 替代品。参见[更新日志](CHANGELOG.zh-CN.md)。

## 要求与安装

- **Obsidian 桌面版 1.5.0+**，不支持移动端。
- 同一笔记库启用匹配的 **[Orbit Identity](../orbit-identity/README.zh-CN.md)，API v1**。它提供本地 GitHub noreply 操作者、人员控件、Markdown 服务和日志。写入前配置／刷新身份；Decisions 没有 OAuth／令牌或手动身份覆盖。
- **[Orbit Board](../orbit-board/README.zh-CN.md)，API v1** 是任务导航和任务上下文提案的可选依赖，投票不要求其视图保持打开。
- **[Orbit Comments](../orbit-comments/README.zh-CN.md)，API v1** 渲染所有决策讨论。未启用时，笔记中的决策块不显示评论按钮，决策对话框显示“请启用 Orbit Comments 以读写评论。”，`openDiscussion` 也报告同样的信息。投票不需要它。
- 构建／离线检查需要 **Node.js 22.19+** 和完整仓库源码，无需下载包依赖。只有安装脚本需要 Bash；运行时宿主 API 由 Obsidian 提供。

在仓库根目录执行：

```sh
node Obsidian/orbit-collab-core/build.mjs
cd Obsidian/orbit-decisions
bash install.sh /absolute/path/to/test-vault
```

未发布构建请使用获得授权的可丢弃笔记库。替换文件前禁用 Decisions 或关闭 Obsidian。安装器要求现有 `.obsidian` 目录，只把构建后的 `main.js`、`manifest.json`、`styles.css` 复制到 `.obsidian/plugins/orbit-decisions/`。它保留其他文件，拒绝符号链接形式的构建文件／配置目录／插件目录／目标；不构建、不安装其他插件、不启用功能，也不触碰设置、笔记或历史。不能单独安装源码适配器；三个文件的复制不是原子升级。

手动安装或使用自定义配置目录时，将相同三个文件复制到 `<config>/plugins/orbit-decisions/`，保留本地文件及安装链接。使用稳定副本，不依赖会切换分支的工作区。在 **Settings → Community plugins（设置 → 第三方插件）** 中先启用 Identity、刷新身份，再启用 Decisions。已安装的 Orbit 插件应一起升级并重新加载。不要仅为验证源码而安装到个人配置。

## 创建、提案与打开

套件界面默认使用**简体中文**。可在 Identity 的本地语言设置中选择 **English**；已有决策文本、选项、协议值及登录名不会被翻译。必要时重新打开已有对话框。下文保留英文控件名，便于与英文模式对应。

1. 在 Markdown 编辑器输入 **`/decision`** 或 **`/vote`** 并选择建议，也支持 **`/决策`**、**`/投票`**。建议适用于 YAML、代码围栏和注释之外、只有斜杠命令的行。Obsidian 核心 **Slash commands** 功能也可调用已注册的 **Insert a new decision** 命令，这是独立的宿主入口。
2. 输入 **Question**（问题）和 **Options**（选项），选择 **Priority**（优先级，默认 `none`）。权限、预设、参与者、投票模式、Other、最低投票人数、截止时间和任务链接位于 **Advanced**（更多选项）。如果投票需要等待创建者审阅，在其中勾选 **Save as draft**，然后点击 **Create & insert**。选项标签只能在**创建前**编辑。
3. 也可在 Board 的任务或提及行上使用 **Propose decision**（发起决策），它预填任务上下文、参与者和优先级，并默认创建**草案提案**。Agent 的 `decision.propose` 同样创建草案。这些入口把引用笔记保存到 `Agent/collaboration/decisions/<uuid>.md`。
4. 由创建者显式开放已保存草案。参与者选择选项后点击 **Save ballot**，仅选择不会保存。
5. 创建者另行关闭投票、记录结果／理由；需要时审阅并确认任务修改。统计或扫描器不会自动完成这些步骤。

| `Orbit Decisions` 下的命令 | 用途 |
| --- | --- |
| `Insert a new decision` | 绑定编辑器创建，并安全插入引用。 |
| `Browse decisions or open the selected reference` | 打开选中的 UUID、JSON 引用或完整围栏；否则打开 **Decisions**（决策）列表。命令 ID `open-decision` 不变，已有快捷键继续有效。 |

笔记引用**只包含**一个已存在决策的 UUID：

````markdown
```orbit-decision
{"id":"123e4567-e89b-42d3-a456-426614174000"}
```
````

粘贴这个合成示例不会创建决策。格式错误的 JSON、额外字段及无效 ID 会被拒绝；缺失记录显示不可用状态。定义存在日志中，而不是围栏内。阅读视图、已渲染的实时预览块及独立弹窗使用相同投票控件。同一决策的多个引用共享已保存选票，但各自保留独立的内存草稿。已归档笔记（含 `Archive` 路径段或被 Obsidian“已排除的文件”覆盖）中的决策块不可操作：只显示**已归档**提示和问题，没有选票、负责人操作或讨论，也不能在其中插入决策。

### 浏览决策

**Decisions**（决策）列表把所有决策分为 **Open decisions**（未关闭决策，含草稿和进行中）与 **Closed decisions**（已关闭决策）。每个类别及状态列表均可折叠并显示数量；已关闭默认折叠，折叠状态在本次会话中保留。未关闭列表按优先级、再按标题排序。每行只占一行：状态标签、Markdown 标题、优先级标签、人员（创建者及受邀投票人，最多三位），以及 **Discussion**（讨论）、**Copy reference**（复制引用）、**Open decision**（打开决策）图标按钮；点击该行即可打开。草稿和进行中的行带有按优先级着色的左边框，已关闭的行以灰色显示。按引用打开决策时，请在 **Advanced**（更多选项）中粘贴；列表绝不预填原始 ID。

### 精简决策面板

卡片标题行是一条垂直居中的单行：状态标签、问题、优先级标签和评论按钮。低／中／高／紧急优先级的草稿及进行中决策显示彩色左边框（紧急红色、高橙色、中黄色、低灰色）并附带该标签；已关闭决策以灰色显示，`none` 两者都不显示。卡片正文显示**带票数与投票人圆形标识的选项**。只有已记录结果才显示结论。不显示空投票人行、无结果占位、重复说明和原始决策／选项 ID。选择选项仍须点击 **Save ballot**；未保存变化和阻止操作的错误保持可见。

**Advanced** 默认折叠，收纳投票属性、已保存选票／冲突详情、撤回、刷新、**Copy reference**、关联任务导航及创建者字段／操作。其中的属性以别名显示人员，投票人列表名为 **Eligible voters**（可投票成员）。展开或折叠不会替换草稿。创建对话框把 Question、Options 和 Priority 放在 Advanced 之外。任务选择器遇到同名任务时，使用来源行号／项目上下文或稳定编号区分，不显示 UUID。

保存选票、投票状态变化、创建者修改及复制引用的结果显示在操作旁的状态行中，不弹出提示；错误保留到下一次操作。只有命令或斜杠建议没有已打开的对话框或卡片可显示结果时，才会弹出提示。

### 行内 Markdown 与讨论

问题、选项标签、已记录结果和理由在适合的位置使用受生命周期管理的 Obsidian Markdown 渲染；决策卡片把原始 HTML 当作文本。投票按钮内的选项预览不可交互，避免点击链接误选选票。问题、选项和理由在普通文本框中填写，不是嵌入的 Markdown 编辑器；完整原生编辑、编辑器扩展和实时预览仍通过来源笔记提供。Markdown 链接／嵌入由 Obsidian 及已启用渲染器处理，关联资源可能有自身的访问／网络行为。

卡片标题行中的评论按钮在**卡片正下方行内展开**共用讨论，在决策对话框中也一样。没有弹窗或浮动面板；再次点击按钮会折叠讨论并保留未发送的草稿。回复以缩进线程显示，每条评论显示头像、别名、相对时间和“已编辑”标记，悬停时提供回复、编辑、删除、解决和回应操作。输入框是 Obsidian 自带的实时预览 Markdown 编辑器，公式、列表、代码和链接在输入时即渲染：**Mod+Enter** 发布，**Escape** 取消回复或折叠讨论。宿主不提供该编辑器时，回退为带实时预览的文本框。已保存评论使用 Obsidian 的 Markdown **及 LaTeX** 渲染器；只发布最新异步结果，过期／关闭渲染卸载 Component 资源。`api.openDiscussion(id,{anchor?})` 依次尝试在指定卡片下、可见的决策块下打开讨论，否则打开已展开讨论的决策对话框。讨论由 Orbit Comments 提供，使用现有评论日志，不另建协议或存储；Orbit Comments 加载、重载或卸载时，Decisions 会重新渲染讨论并保留未发送的草稿。决策评论使用 `taskId: ""` 及可选 `decisionId`、`parentId`；只有作者可编辑或软删除。删除后回复和历史文字仍保留。草稿存在视图持有的 Map 中，在刷新／折叠时保留，关闭渲染器／弹窗、禁用插件或重载后丢失。讨论不会投票、改变优先级、重定义问题或应用结果。Board 的 **Posts** 及任务讨论读取同一批线程。每条可用评论同时提供 **Like 和 Dislike**（赞同／不赞同），再次点击当前项撤回为 `neutral`。独立且归操作者所有的因果回应记录检查本人版本、去重计数，冲突在本人明确解决／撤回前不计数。回应绝不编辑他人评论、提交选票或改变结果。[Comments 指南](../orbit-comments/README.zh-CN.md#位置下划线与回应)还提供即时选区操作、建议快捷键 `Mod+Shift+M` 及 Identity 色叠层范围下划线，只接受精确映射，否则安全拒绝。

共用讨论渲染器还支持仅根作者可用的 **Resolve thread / Reopen thread**，并明确检查版本；它解决的是讨论，不是投票或结果。[Orbit Comments](../orbit-comments/README.zh-CN.md) 初始 **0.0.1 Unreleased** 渲染这些决策讨论，并以正文旁的页边便签和侧栏目录提供 Markdown 文档／范围线程。Board Posts 从同一日志将它们与任务、提及／请求及决策回复汇集，支持来源／评论视图链接和成员／文字筛选。请将已安装使用方与当前 Identity 构建同时更新；新增评论字段不改写旧事件。文档评论不修改任意 Markdown，也不猜测脱离／有歧义的范围。来源引用／上下文保留在共享历史，草稿只存在视图内存。完整 API 及身份／重命名限制见[评论协议（英文）](../orbit-collab-core/CONTRACT.md#document-comments-and-consumer-api)。这不是 Word／`.docx` 实现。2026-10-20 的隔离宿主检查覆盖了实时预览和阅读视图中的页边便签（见[验收记录（英文）](../../docs/orbit-upgrade-verification.md)）；输入法输入、其他主题及多设备同步仍未经验证。

### 安全插入与持久链接

插入会捕获原编辑器、文件、选中范围和完整编辑器文本，绝不切换到新激活的标签页。原文件／编辑器被重命名、关闭、复用或修改时停止插入。若决策已经保存，对话框提供 **Copy block**（复制代码块）和 **Open decision**（打开决策），而不是重复创建或改写另一篇笔记；原始引用位于默认折叠的 Advanced 中，仅在复制失败时自动展开。如果写入期间弹窗已关闭，一条简短提示会引导你到 **Browse decisions**（浏览决策），不显示原始 UUID。复制引用仍是明确的恢复方式。

关联原生任务／候选项时，可能先固定持久源 ID，再写入持久决策链接：块来源使用块锚点，整篇文档使用 frontmatter `orbit_document_id`。这是受保护的源编辑，不是提升候选项或静默转换任务。**提及提升为任务是另一种操作：在成员专用任务 Markdown 中创建独立任务，绝不改写提及来源。**原生源编辑检查完整文档哈希。任务操作遵守受保护路径和 Identity／工作区来源排除设置，不能用链接绕过它们。物理路径别名不能绕过受保护的来源文件夹，也不能越出笔记库根目录。无效的共享范围在修复并成功重新验证前持续阻止操作。

源写入在 `Vault.process` 回调内重新检查实际 `TFile`、路径／当前路径查找结果、当前范围及捕获的操作者，同时检查文档哈希。来源移动、被替换或新被排除，范围无效或操作者变化时停止写入。重复的未固定 ID 不会与已固定的同类项冲突，包括该项移动或文字改变的情况。

## 不可变定义与默认值

**已保存定义不可变，草案也不例外。** 草案是尚未开放投票的已保存提案，不是可以继续编辑的已保存问题。要修改标题、选项、资格、模式、Other 设置、法定人数或截止时间，须**新建提案**并明确关联它，不得通过编辑定义重新解释已有选票。

| 字段 | 默认值／行为 |
| --- | --- |
| 标题 | 空，问题必填；保存的 Markdown 用于预览，不解释为可执行 HTML。 |
| 编辑器选项 | A/B/C/D（`a`、`b`、`c`、`d`）；也可选 Yes/No（`yes`、`no`）或 Custom。Custom 接受 2–20 个非空标签，ID 为 `option-1`、`option-2` 等。 |
| Agent 提案选项 | 请求未提供时为 Yes/No；核心验证定义。 |
| 模式 | `single`，有效选票恰选一项；`multiple` 允许一项或多项。 |
| 允许 Other | 开启；保留选项 `other` 要求非空文字，归该选票作者所有。 |
| 有资格的成员 | 空表示所有本地已识别参与者；选择器选择登录名而非角色，任务上下文提案可预填负责人。 |
| 法定人数 | `1`；非负的计入人数，不是选择次数。`0` 表示无最低要求。 |
| 截止时间（`closesAt`） | 空；填写时把本地输入保存为 ISO 时间戳，重新开放不会延长。 |
| 状态 | 编辑器默认 `open`，可显式选择草案；Board 提案默认 `draft`，Agent 提案始终从 `draft` 开始。 |
| 优先级 | 可选 `none`、`low`、`medium`、`high`、`urgent`；既有记录缺省时视为 `none`。可在创建时设置（从任务发起的提案继承该任务的优先级），之后由创建者更新；**不属于不可变定义字段**。 |
| 权限／编辑者 | 可选 `team`、`participants`、`owner` 和明确的登录名编辑者；既有记录缺省时为 `team`／无额外编辑者。这是本地协作保护，**不是 ACL**。不会授权非创建者改变决策生命周期、优先级、定义，或修改他人选票。 |
| 结果／理由／任务链接 | 未提供时为空；关联现有无冲突任务不会自动修改任务。 |

预设标签在保存前可编辑，但 A/B/C/D 保持四项、Yes/No 保持两项。其他数量选 Custom；`other` 为保留值。创建者即使没有投票资格，仍可管理决策。成员自行加入和可选名册建议不是任命或访问权。人员显示为本地圆形首字母，不获取远程头像。界面消息遵循 Identity 本地语言偏好，默认中文、可选英文；中英文斜杠别名均保留。

## 选票、统计与冲突

- 选项是支持键盘操作的按钮，显示选择状态、计数和透明的投票人。多选仍按**一人**计入法定人数。
- 选择选项或输入 Other **绝不自动保存**。保存／更新提交完整的本人选票：`decisionId`、`choices`、`otherText`、`withdrawn`。没有选择 Other 时保存的文字为空；撤回写入空的已撤回选票，不删除历史。
- 只有当前操作者能保存、更新、撤回或解决本人的选票。其他人的 Other 回答是具名只读文本。标签、回答和理由不会作为可执行 HTML 渲染。
- 无效、已撤回和冲突选票不计入结果。本人选票冲突须审阅所有受支持字段，并明确确认完整替换或撤回。冲突版本变化会重置同意状态；未知字段会阻止写入。
- 刷新更新已保存数据，不丢弃未保存文字。按操作者隔离的草稿仅存在内存中；关闭渲染器／弹窗、重载 Obsidian 或禁用插件会丢失草稿。中途发生的已保存变化须审阅，不能静默覆盖。

截止时间按本地时钟阻止选票变化，但不保存关闭状态或选择结果。离线设备可能在收到关闭状态前投票，选票随后才到达。客户端时间不是可信服务器时间。记录正式结论前请同步参与者、解决冲突并审阅统计。结果是创建者声明，不是冻结或签名的统计快照。

冲突决策只读；没有草案定义编辑器或通用日志修复界面。损坏、缺失父事件和 Git 冲突标记须在保留原件／历史的前提下修复，然后刷新 Identity。

## 创建者操作与任务应用

在 **Advanced** 中，只有决策创建者可以：

- **Open voting after review**、**Close voting** 或 **Reopen voting**，只改变状态，不改未保存的结果草稿或不可变截止时间。
- 修改 **Priority**、选择 **Explicit outcome**、填写理由或调整任务链接，再点击 **Save owner changes**（保存创建者修改）。优先级是可变的创建者元数据，不改变不可变问题／投票规则。只保存编辑过的创建者字段；法定人数／多数票绝不代选。仅设置 `taskId` 不改变任务反向链接、负责人或状态。
- 在**决策已关闭、已有记录结果且关联任务**时，点击 **Review task changes from this outcome**，选择状态并明确确认更新任务。Agent 的 `decision.apply` 还可应用经审阅的状态／人员补丁，但要求确认及当前决策／任务版本。这是带意图／完成历史的独立操作，不是投票的自动结果。

所有读者都可通过当前 Board API 使用 **Open linked task**，没有备用 URL 或静默创建任务。审阅后来源变化会阻止应用。在**最终任务写入**时，应用操作重新检查实时提供者、捕获的操作者／决策创建者，以及已审阅的**决策头事件**，而不只在最初确认时检查；提供者重载或决策变化都会停止写入。这些本地检查**不保证分布式事务**：已发出的写入不是跨记录事务，关闭对话框无法撤销。应用结果记录实际操作的创建者；观察外部变化则使用 `observedBy` 和 `actor: null`，不编造作者。

对于显式加入的 **`orbit_kind: document-task`**，经审阅的任务应用更新 frontmatter `orbit_status`／`orbit_assignees`，链接存于 `orbit_decision`。保留原正文、编辑审阅标记 **`status: review`** 及 **`Author`（包括 `[]`）**。工作流 `document.update` 同样保留贡献者：操作者只作审计记录，不自动追加为作者。显式追加贡献者使用 `document.author`。该审阅标记、缺失的 `orbit_due`、决策链接、计数或提醒均不暗示执行状态或决策结果。行内 Tasks 重复规则仍交给可选 Tasks API，不通过猜测日期或决策副作用实现。参阅 [Board 文档任务规则](../orbit-board/README.zh-CN.md#文档任务)。

文档 **`Author`** 是规范的 GitHub 贡献者列表，不代表创建者。**`orbit_owner`** 是独立、明确登记的文档创建者；决策日志中的创建者也与包含其引用的笔记贡献者不同。`document.author` 追加贡献者，绝不替换列表或授予创建者权限。旧标量 `orbit_author` 仅在 `Author` 缺失时用于兼容读取，且还须缺少 `orbit_owner` 才作为创建者。显式 `Author: []` 阻止自动用操作者署名及该回退。原生人工笔记获得 `added`、`updated`、`Author` 和创建者，不添加人员标签；Agent `document.create` 默认使用 `Author: []`，操作者仅作为审计 actor 记录，不推断为作者／创建者。

## 本地提醒

Identity 的 **ReminderService** 提供本地应用内收件箱、常驻提醒状态计数及新条目状态提示，**不自动弹出提醒 Notice**。打开 **Orbit Identity: Show my reminders**，或通过 Identity 使用 JSON **`reminders.list`**／**`reminders.ack`**。开放且当前操作者有资格、尚无有效未撤回本人选票的决策可提醒投票；草案提醒创建者采取行动，到期的开放决策提醒创建者审阅。提醒**不投票、不关闭投票、不清除审阅，也不选择／应用结果**。

他人在未删除、无冲突的任务／决策／文档评论中明确提及操作者，也可产生提醒，包括文档／选区主题。文档／选区提醒要求 Orbit Comments 的评论服务提供已验证、当前允许的来源绑定，且根评论未解决、无冲突；缺少服务／绑定时不生成这些提醒。不推断来源重新关联或编辑。列表 `kind` 为 `task`、`decision`、`document` 或 `page`（等待审阅的 Agent 页面）；**Open item** 分别通过 Board、Decisions 或 `orbit-comments` API 打开，`page` 提醒直接打开其页面。整篇文档任务／审阅提醒仍使用 `task`。

同一收件箱还覆盖任务指派、缺失截止日期确认、**三天内即将到期**／逾期的每日提醒，以及带 `status: review`、已指派且未归档的文档，**即使执行状态已完成／已取消仍提醒**。绝不猜测日期。操作者／范围失效及诊断错误会立即清空并重新渲染已打开的收件箱，避免保留旧操作者内容。详见 [Identity 提醒规则](../orbit-identity/README.zh-CN.md#本地提醒)。只针对当前操作者和本地可用共享数据生成提醒；其他成员须在自己的设备同步数据并运行 Obsidian／Identity。

Identity 的 **`remindersEnabled` 默认为 `true`**，控制新条目状态提示及其本地 `shown` 回执记录，不影响收件箱、待处理计数或共享状态。已展示／已确认回执保存在 **`<config>/plugins/orbit-identity/reminders.json`**，不进入共享历史或同步；`shown` 记录状态提示，不证明已读。确认只消除本设备该版本提醒，不代表任务完成或其他参与者的义务解除，也不能证明他人收到提醒。**不提供推送、邮件或离线远程投递；多设备投递／验收仍未经验证。**

## 集成与本地 Agent 请求

每次操作重新获取 `app.plugins.plugins["orbit-decisions"]?.api` 并要求 API v1。它提供 `openDecision(id,{discussion?})`（`discussion: true` 打开已展开讨论的对话框）、`openDiscussion(id,{anchor?})`、`proposeFromTask(id)`、查询及 JSON 请求。本地 CLI 需要运行中的 Obsidian，并启用其 CLI 与匹配插件；见[核心 Agent CLI 指南](../orbit-collab-core/README.zh-CN.md#本地-agent-cli)。

[CONTRACT.md（英文）](../orbit-collab-core/CONTRACT.md) 定义 `decision.query`、`decision.propose`、`decision.open`、`decision.conclude`、`decision.apply`、预期版本与失败处理。Agent 使用当前本地操作者，不绕过创建者权限或冒充选中的参与者。修改已保存的问题仍须新建提案。宿主无响应时不要盲目重试写入，它可能已经成功。

Identity 公开的 `api.refresh({ identity: true })` 现在会转发选项，在刷新日志之外重新读取 Git 身份。

Board 的 [Canvas 快照](../orbit-board/README.zh-CN.md#canvas-快照)导出筛选后的 Tasks 或 Mentions & requests，**不导出 Decisions 页签**；决策仍通过 Markdown 引用打开。Identity 的 `workspace.canvas` 请求及 Board 的 `api.exportCanvas(ids, { title })` 使用 1–200 个查询所得的任务／候选项 ID 创建新的 JSON Canvas 1.0 文件，不固定来源、不写入任务，也不覆盖已有画布。来源卡片链接 Markdown 及现有块锚点；无锚点时显示整篇笔记。旧任务使用文字说明，已纳入项之间的依赖变为边。布局、说明文字和分组都是快照：移动／编辑说明卡片不会分配成员、改变状态或应用结果。编辑关联文件使用原生 Markdown 与正常索引。查看须启用 Canvas 核心插件，不使用未公开的 Canvas API。

## 数据、隐私与故障行为

Identity 管理作为权威来源的成员任务 Markdown `团队/成员与分工/<alias> (@<login>)/任务与待办.md`、成员／周报文件夹及个人看板链接，以及 **`Agent/collaboration/events/`、`index/`、`history/`、`member-folders/`、旧 `tasks/`、`decisions/`、`canvases/`、`members.json`、`settings.json`** 及 `tasks.base`。早期任务笔记仍可读取，不意味着自动迁移。别名文件夹重命名使用受保护的 `app.fileManager.renameFile`，不覆盖手写／冲突文件夹，且要求安全更新链接；见 [Identity 文件夹规则](../orbit-identity/README.zh-CN.md#受管理成员文件夹)。决策／选票保存在不可变事件中；生成的提案笔记只含引用，不是可编辑定义。索引是派生数据，历史仅追加。旧 `.orbit-collab/events/` 仍可读取，逐字节镜像且不移除原件；相同 UUID 的相同事件去重，冲突副本须审阅。

选票、Other 文字、理由、登录名、任务链接和旧版本是可读的共享数据。`Agent/collaboration/canvases/<uuid>.canvas` 下的导出还保留说明文字、人员、来源路径和依赖；后续源编辑或排除设置不会擦除已有快照。删除围栏、撤回选票、清空文本或卸载**不会**擦除日志／Git／备份副本。避免敏感内容。Decisions 没有设置页或独立 `data.json`；Identity 本地偏好／基线及 `reminders.json` 回执应留在本机。其结构化监控文件夹扫描器索引标题／列表、显式提及及无歧义别名，不生成 AI 决策。新范围覆盖整个笔记库中安全的 Markdown；已有显式配置保持不变。受保护路径与 Identity／Obsidian 排除设置始终适用。Board 提供四个主要任务状态列表及辅助待规划／已取消、提及行、分组决策和 Posts 线程；这些视图不会推断作者，提升提及时也不改写来源。

协作服务不调用模型、不发送遥测、不下载头像、不进行网络传输，也不执行 Git 提交／拉取／推送。任何五秒 Git 间隔都属于另行配置的 Obsidian Git，不是 Orbit 集成的同步功能。分发由外部同步／备份／访问策略控制。本地 Git 身份是可编辑的署名，不是认证或安全边界。Identity 缺失／重载或出现诊断时禁止写入，不静默选择替代日志；刷新重新获取实时提供者。渲染器卸载时清理订阅／定时器。Identity 提供本地应用内提醒，但不提供推送／邮件或离线远程提醒投递、实时在线状态、不记名投票，也不声称完整复现 Linear／Notion。

## 开发与验证

在仓库根目录执行：

```sh
node Obsidian/orbit-collab-core/build.mjs --check
node --test Obsidian/orbit-collab-core/test/*.test.cjs Obsidian/orbit-identity/test/*.test.cjs
node --test scripts/release-policy.test.mjs
```

离线夹具覆盖协议／适配器行为；回归仍在补充，所以本指南不固定测试数量。请对当前集成源码重新运行检查；本指南不声称升级已通过，离线结果也不是宿主验收或发布批准。见[核心验证与发布状态](../orbit-collab-core/README.zh-CN.md#验证与发布状态)。**宿主 UI 交互、原生渲染、Canvas／Tasks／Bases 交互、本地提醒界面及跨设备同步／投递仍未经验证。** 斜杠菜单、实时预览生命周期、键盘／主题、切换标签页时的插入竞态、重载及任务应用需要隔离桌面笔记库验收。LSP／语法检查不等于宿主验收。不要仅为检查使用私有共享记录或付费模型调用。

## 卸载

1. 保存需要的草稿，在第三方插件中禁用 Decisions，然后关闭 Obsidian；未保存输入没有恢复文件。
2. 只移除 `<config>/plugins/orbit-decisions/`；链接安装只移除链接。
3. 仍使用时保留 Identity／Board，并保留原生笔记、`Agent/collaboration/` 和旧 `.orbit-collab/events/`。不要把删除共享历史当作插件清理。
4. `orbit-decision` 围栏会变成包含 ID 的普通可读代码块。手动移除指定引用不会移除对应决策／历史。历史清理须另行协调授权。

## 许可证

[MIT](../../LICENSE) © Orbit Labs contributors。变更见[未发布更新日志](CHANGELOG.zh-CN.md)。
