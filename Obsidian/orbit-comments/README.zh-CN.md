# Orbit Comments

[English](README.md) | 简体中文

> **开发验收尚未完成。**2026-10-20 在隔离的 Obsidian 1.14.4 中检查了当前构建：实时预览和阅读视图中的页边便签、下划线分层、带 `@` 选择列表的草稿便签，以及评论服务向 Identity 的移交。输入法输入、默认浅色主题以外的主题、Windows、真实双设备同步及大型日志仍未验证。详见[验收记录（英文）](../../docs/orbit-upgrade-verification.md)。

适用于桌面版 Obsidian 的 Markdown 整篇文档及选区评论：讨论以便签形式显示在**正文旁的页边**，并列在**右侧栏**中，提供选区操作、成员色叠层下划线、赞同／不赞同及集中式 **Orbit Board → Posts** 集成。Orbit Comments 还负责整个套件的评论服务，并渲染所有讨论线程：Board 和 Decisions 通过它显示任务、提及和决策讨论。**0.0.1 是初始未发布实现**，不表示已经上架 Community Plugins。请安装当前匹配的 Identity 构建，并同时更新其他已安装的 Orbit 插件；旧构建不认识新增的评论字段，也不认识 Identity 的评论服务槽位。

## 要求与安装

- **Obsidian 桌面版 1.5.0+** 及匹配的 [Orbit Identity](../orbit-identity/README.zh-CN.md) API v1（提供 `api.registerCommentsProvider`）。Comments 在其中注册评论服务，因此只有两者都启用时，Identity 的 `api.comments`（版本 1）才存在。写入需要 Identity 的本地 Git 根目录笔记库和 GitHub noreply Git 邮箱。这是署名而非认证。不支持移动端。
- Board 和 Decisions 可选，Comments 不依赖它们。但它们的所有评论控件都需要 Comments：未启用时，其卡片和行不显示评论按钮，任务详情、决策对话框和 Posts 显示“请启用 Orbit Comments 以读写评论。”。所有讨论共用同一个日志。
- 构建／测试需要 **Node.js 22.19+**、相邻核心／Identity／Board／Decisions 源码；安装器需要 Bash。不需要下载包、调用模型或安装运行时依赖。编辑器集成要求 Obsidian 自带的 `@codemirror/view` 和 `@codemirror/state` 作为宿主外部模块，通过 `registerEditorExtension` 注册；不要安装或打包另一份 CodeMirror。

从仓库根目录执行：

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/orbit-comments/install.sh /absolute/path/to/test-vault
```

只安装到已获授权的笔记库。替换前关闭 Obsidian 或禁用插件。安装器仅将 **`main.js`、`manifest.json`、`styles.css`** 复制到现有笔记库的 `.obsidian/plugins/orbit-comments/`；保留其他文件，拒绝链接形式的来源／配置／插件／目标文件，不启用插件，也不修改笔记、Git 或同步设置。已有普通分发文件会被替换；需要回滚时请自行备份。三个文件的复制不是原子操作。

支持已经存在的自定义配置文件夹：

```sh
bash Obsidian/orbit-comments/install.sh /absolute/path/to/test-vault .custom-obsidian
```

手动安装把相同三个文件放入 `<vault>/<config>/plugins/orbit-comments/`。不能单独安装源码适配器或共享核心。保留安装链接及本地配置，优先使用稳定副本，不依赖切换分支的工作区。在 **Settings → Community plugins（设置 → 第三方插件）** 中先启用 Identity，再启用 **Orbit Comments**。安装不授予发布或部署权限。

## 使用

套件默认简体中文，可在 Identity 本地语言设置中选择 English。已保存文字、标识符及路径不随语言改变。下列控件保留英文名称，便于与英文模式对应；新增控件在括号中附中文界面名称。

1. 索引前审阅 Identity 排除设置及共享监控文件夹。安全 Markdown 自动受到监控，包括不含任务或提及的普通正文。
2. 打开 Markdown 笔记，其讨论以便签形式显示在页边（见[页边便签](#页边便签)）。页边标题栏的 **Open the comments list**（打开评论列表）、**Comments (count)** 气泡（未显示页边时出现）、侧栏图标及 **Open document comments** 都会打开侧栏列表。边栏跟随打开的文档；**All threads**（全部讨论）列出全部讨论，包括已脱离来源的讨论及其他文档。数量表示未解决的文档讨论，不是逐条回复数。
3. 在源码模式或实时预览中选择文字，选区旁立即出现 **Comment on selection**，无需右键，也不抢焦点；支持指针选择及 Shift＋方向键。点击操作或使用建议快捷键 **Mod+Shift+M**（macOS 为 **Cmd+Shift+M**，其他平台为 **Ctrl+Shift+M**）；冲突快捷键可在 Obsidian 热键设置中修改。工具栏获得焦点前保存原始偏移／文本／文件，捕获前重新检查。笔记有未保存的修改时，捕获会先保存并重新扫描；等待期间文件、文字或你的身份发生变化时，本次捕获取消。不支持多个不连续选区。编辑器右键菜单仍可使用；命令的空选区表示整篇文档。**Comment on active document** 始终选择整篇笔记。
4. 阅读视图选择文字也立即显示操作。只有整个渲染节的文字与已保存源节完全相同时，才接受精确子范围；经过转换的 Markdown、公式、嵌入或不确定的 DOM 边界会显示 **Use source mode for exact selection** 并拒绝捕获，不搜索相同短语或模糊猜测偏移。悬停或聚焦渲染节时，其旁边出现 **Comment on this passage**（评论此段落；在没有悬停功能的设备上始终显示），它明确捕获完整的已保存**源 Markdown 节**。渲染过期时拒绝操作；超长节须改在源码中选择更小范围。
5. 页边可见时，捕获会在选区旁打开一张带简短引用的草稿便签。填写评论后点击 **Post comment**（发表评论）或按 **Mod+Enter**，草稿随即成为新讨论的便签。点击 **Cancel**（取消）或按 **Escape** 会关闭草稿，并为本笔记的下一张草稿保留文字。页边不可见时（页边已关闭、窗格较窄，或阅读视图中没有页边），即使右侧边栏处于折叠状态，捕获也会展开它：在侧栏的撰写区审阅捕获的路径／引用，填写评论，点击 **Post document comment**（发布文档评论）或按 **Mod+Enter**。按 **Escape** 或点击 **Cancel capture (keep text)** 会放弃本次捕获，但保留文字。捕获本身不写入评论。在输入框中键入 `@` 会打开成员选择列表，其中的 **@所有人**（英文界面为 **@All**）插入 `@all`，提及所有成员。撰写、回复和编辑都使用 **Obsidian 自带的实时预览 Markdown 编辑器**，公式、列表、代码和链接在输入时即渲染；宿主不提供该编辑器时，回退为带原生实时预览的文本框。已保存评论使用 Obsidian 的 Markdown 及 LaTeX 渲染器；只显示最新完成的渲染，过期／关闭渲染卸载其 Component 资源。本人编辑／软删除及 **Resolve thread / Reopen thread** 复用 Board、Decisions 的同一讨论组件。只有根评论作者能解决／重开线程，绝不因此改变任务、文档属性或投票。
6. **Open source** 只打开身份已确认的文档。范围唯一且已关联时跳到来源行；脱离或有歧义时不跳到猜测的位置。修改 Markdown 仍使用原生源编辑器。
7. 外部重命名／替换或讨论已脱离时，先捕获意图中的当前文档／范围，选择 **All threads**（全部讨论），选中原讨论，再明确点击 **Attach selected thread to this passage**。只有讨论作者能重新关联；主题 UUID、回复及旧锚点历史保持不变。重新关联绝不改写源 Markdown。

| 命令 | 行为 |
| --- | --- |
| `Open document comments` | 为当前笔记打开／复用右侧边栏 ItemView。 |
| `Comment on active document` | 暂存整篇文档锚点供审阅，不保存评论。 |
| `Comment on selected source text` | 建议 `Mod+Shift+M`；暂存原始已保存选区，或执行当前阅读选区操作。 |

侧栏还列出本笔记的任务、提及和决策讨论。类型筛选 **All threads**（全部讨论）、**Document threads**（文档讨论）、**Tasks and mentions**（任务与提及）或 **Decision threads**（决策讨论）可缩小列表，**Open in Board**（在看板中打开）／**Open decision**（打开决策）跳到对应记录。打开被筛选隐藏的讨论时，筛选会切回 **All threads**。

Board 的 **Posts** 从同一日志汇集文档、任务、提及／请求及决策讨论。成员筛选包含主题参与者、评论作者及无歧义的文本提及；文字搜索包含主题／来源标签和未删除、无冲突的评论正文。主题缺失时仍以不可用讨论显示，但来源已移入归档的讨论除外。**Open comment view** 在 Comments 侧栏中打开该线程，**Open source** 返回已确认来源。Board／Decisions 不需要第二套评论数据库。

### 页边便签

- 在实时预览、源码模式和阅读视图中，笔记上每个未解决的讨论（开启 **Show resolved** 时也包括已解决的讨论）都以便签形式显示在其段落旁的页边：作者头像和别名使用其成员颜色，并显示相对时间、渲染为 Markdown 和 LaTeX 的首条评论（约四行）、回复数、赞同／不赞同合计及“已解决”标记。整篇文档讨论排在最前。便签依次堆叠，互不重叠。已脱离或有歧义的讨论没有便签，由页边标题栏计数。
- 悬停便签会高亮其下划线，悬停下划线也会高亮其便签。点击便签、在便签上按 Enter 或点击其下划线，都会就地展开完整讨论：回复、本人编辑和删除、解决、回应及实时输入框。按 Escape 或点击折叠按钮即收起，草稿保留到插件卸载为止。
- 页边标题栏显示 **Comments (count)**（评论（n））、针对已脱离或有歧义讨论的 **{count} need attention**（n 条需要处理，点击打开侧栏列表）、**Comment on the whole document**（评论整篇文档）、**Open the comments list**（打开评论列表）和 **Show resolved**（显示已解决）。页边可见时，标题栏取代浮动的 **Comments (count)** 气泡。
- **宽度。** 窗格在正文右侧有足够空间时（例如开启编辑器设置 Readable line length、限制正文行宽时），页边使用这块空间。否则，在宽度至少 640 px 的窗格中，正文栏会让出位置。更窄的窗格在右边缘显示小的计数标记；点击标记会在侧栏打开其讨论，已打开的草稿会连同文字移到侧栏撰写区。
- 输入尚未保存的修改时，下划线和便签跟随其文字：它们沿每次编辑映射最后一次确认的范围。这只影响显示；捕获和写入仍检查已保存的来源。
- 阅读视图中，便签与包含其段落的渲染节对齐；渲染节文字与来源完全相同时，与段落精确对齐。在列表项、标题、引用块或带格式的文字内，段落没有下划线，便签与所在节对齐（即第 4 步的精确节规则）。
- 展开的便签目前会显示两次作者行：便签标题处一次，讨论行中一次。

### 设置

在 **Settings → Orbit Comments**（设置 → Orbit Comments）中调整，仅保存在本设备的 `<config>/plugins/orbit-comments/data.json`。请勿将该文件加入共享同步。修改立即生效。

| 设置 | 默认值 | 行为 |
| --- | --- | --- |
| **Comments in the margin**（在页边显示评论） | 开启 | 在实时预览、源码模式和阅读视图中于正文旁显示便签。关闭后仍保留浮动的 **Comments (count)** 气泡和侧栏。 |
| **Margin width**（页边宽度） | 280 px | 220 至 400 px，步长 10。窗格较窄时，正文会让出空间，或改为显示小标记。 |
| **Show resolved threads**（显示已解决的讨论） | 关闭 | 在页边以便签形式保留已解决的讨论；标题栏的 **Show resolved** 切换的是同一设置。侧栏列表始终显示它们。 |

缺失或无效的值回退为默认值。

### 位置、下划线与回应

- 任务、提及、决策及 Posts 讨论在各自卡片正下方行内展开，在任务详情和决策对话框中也一样；文档及范围线程在其页边便签中就地展开，或在 Comments 侧栏中行内展开。没有弹窗、浮动面板或遮罩；再次点击评论按钮会折叠线程并保留未发送的草稿。回复以缩进线程显示，每条评论以成员颜色显示头像和别名，并显示相对时间和“已编辑”标记，悬停时提供回复、编辑、删除、解决和回应操作。
- 已关联且未解决的文档范围使用与头像及提及标签相同的成员颜色。线程中每位有未删除、无冲突评论的作者（包括回复）占一层。重叠范围先分段再叠层，不覆盖先前作者。CM6 装饰用于源码／实时预览；阅读覆盖线要求上述精确节映射。脱离、有歧义、过期、被排除或已解决的范围不显示标记。下划线不改写 Markdown；整篇文档线程没有可划线的范围。页边可见时，点击编辑器下划线会展开其页边便签，否则在侧栏中打开并展开该线程；两种情况下光标都留在笔记中。其他重叠线程可从边栏选择。层数较多时可能增加编辑器行距。
- 每条可用、未删除且无冲突的评论同时提供 **Like 和 Dislike**（赞同／不赞同）。选择一项，再次选择当前项即撤回为 `neutral`。每个评论／成员只有一个归操作者所有的 `reaction` 记录，不修改评论或他人回应。每名成员只计一个无冲突的非中立回应，重复事件／记录不增加票数。相同并发选择收敛；不同选择在本人审阅并明确解决或撤回前不计数。写入检查评论、主题、来源及本人回应版本。回应不是决策选票或通知确认。

## 范围与自动索引

Comments 复用 Identity **已有的**工作区扫描器和 `Agent/collaboration/settings.json`，不另设更宽的范围。新范围使用 `watchedFolders: [""]`，即整个安全 Markdown 笔记库，排除 `templates`、`attachments`、`tools`、`memory`、`guides`、`materials`、`collaboration`、`Agent/templates` 和 `Agent/attachments`。**已有明确配置的包含／排除列表保持不变**，可通过 Board 修改。受管理任务文档保留原有纳入规则；其他协作存储不是任意文档输入。

隐藏路径、路径穿越、私有／归档名称、受保护物理路径、Identity 本地排除和可用的 Obsidian 忽略规则仍阻止访问。文档已移入归档（含 `Archive` 路径段或被 Obsidian“已排除的文件”覆盖）的讨论不再显示在侧栏、其计数或 Posts 中，日志条目保留不变；已归档笔记不提供评论操作。范围／本地设置无效，或日志／工作区有诊断时，停止写入，不恢复宽泛默认值。扫描器上限为 **5,000 个文件、每个来源 1 MiB**，并保持原有 10,000 个索引项限制。它跟随创建／修改／删除／重命名事件；Identity 负责五秒及聚焦时的日志轮询。`api.comments.refresh({scan:true})` 可显式重新扫描。不新增同步传输。

文档元数据及绑定是内存中的派生数据。普通文档无需先有任务或评论即可被发现，**文档评论绝不向任意来源添加锚点或 frontmatter 标记**。已有任务／提及讨论仍保留另行说明的显式持久 ID 固定行为。

## 锚点、版本及故障

- 每个文档讨论使用等于根评论 ID 的不可变 UUID（`documentId`）。路径只是定位信息，不是线程身份。编辑回复不能改变父评论／主题 ID。
- 根锚点记录来源路径、完整原始 SHA-256、规范化文本哈希、可选且**已存在的** `orbit_document_id`，以及整篇文档／范围种类。范围使用去除 BOM、统一 LF 后源文本的零起始 **UTF-16 偏移**，引用最多 **4,000 个代码单元**，前后上下文各最多 **64 个代码单元**。
- 来源哈希未变时，捕获的偏移仍有效。变化后只接受唯一、完全相同且上下文不变的引用。文字或上下文缺失表示 **detached（脱离）**；引用重复表示 **ambiguous（有歧义）**，不选择最近匹配。整篇文档讨论也只在文档身份得到确认时保持关联。
- 同一会话中，绑定跟随**同一个实际 TFile** 的安全重命名和编辑。删除或替换不会因路径复用而转移身份。重载后或在另一设备上，讨论有唯一且预先存在的 `orbit_document_id` 时绑定到带该 ID 的页面（重复 ID 有歧义），否则绑定到捕获路径上的页面，即使该页面此后已修改，因此回复仍可使用。这只绑定页面：范围仍只关联到唯一、完全相同且上下文不变的引用，否则显示为脱离或有歧义。因此，本设备未观察到的重命名（离线或在另一设备上进行）可能要求所有者明确重新关联。不会通过全库模糊匹配或内容猜测重命名。
- 日志追加前重新检查捕获的操作者／提供者、来源对象／路径、当前范围、来源／编辑器哈希、主题／父评论版本和本人评论头事件。选区捕获会自行保存并重新扫描较新的编辑器文字；回复和编辑前须先保存较新的编辑器文字。这是本地保护，**不是与并发外部文件系统／Git 写入之间的原子事务**。
- 已解决的根评论在重开前拒绝新回复。编辑或软删除保留历史文字／回复。冲突解决保留所有版本；不支持的冲突或缺失来源在审阅前保持只读。宿主丢失响应前可能已追加成功：没有请求 ID 去重，因此重试前先查询。

草稿只保存在内存中。侧栏草稿在侧栏打开期间经刷新、折叠及筛选保留；页边便签和草稿便签的草稿在折叠和取消后保留，直到插件卸载。提供者／操作者变化会阻止提交旧捕获，直到明确重新捕获。关闭视图、禁用插件、重启或重载都会丢失未保存草稿。没有草稿恢复文件。撰写回复期间，如果主题、来源或你的身份发生变化，会出现一条带 **Review latest topic (keep draft)** 按钮的简短提示，审阅前不能发布；文字会保留。新的文档捕获则须重新捕获。

页边便签外观类似 Word 或 PDF 便签，但这**不是 Microsoft Word 评论**、修订跟踪或 `.docx` 适配器。实际功能是页边便签、行内线程、边栏目录、来源气泡及身份已确认范围的下划线。嵌入式输入框在运行时从 Obsidian 自带编辑器检测得到；回退的文本框提供实时预览，但没有编辑器扩展或实时预览编辑。阅读视图中经过转换的节须使用源码选择来精确定位。Markdown 链接／嵌入及其资源访问由宿主渲染器／插件控制。

## API 与存储

本插件拥有评论服务（`CommentsService`），在加载时、Identity 加载或变化时以及调用自身 API 前，把它注册到 Identity 的服务槽位 `api.registerCommentsProvider`，卸载时注销。Identity 以 `api.comments.query/capture/add/edit/resolve/reattach/open/revision/location/documents/react/reactions` 提供该服务。未启用 Orbit Comments 时，`api.comments` 为 `null`，`comment.*` 请求返回“请启用 Orbit Comments 以使用评论。”。每次操作重新获取 `app.plugins.plugins["orbit-identity"]?.api`。[CONTRACT.md（英文）](../orbit-collab-core/CONTRACT.md#document-comments-and-consumer-api) 定义完整字段和必需版本。

本插件自己的 `api`（版本 1，每次加载都是新对象）提供轻量代理（`query`、`topics`、`capture`、`add`、`edit`、`resolve`、`reattach`、`react`、`reactions`）、供 Board 和 Decisions 使用的 `renderDiscussion(parent, options)` 与 `openDiscussion(options)`，以及 `api.open({path?,topicId?,focus?})`。服务注册完成且布局就绪后触发 `orbit-comments:ready`，卸载期间触发 `orbit-comments:unload`，Board 和 Decisions 据此重新渲染讨论。仅传路径时打开边栏目录；传入 `topicId` 时显示侧栏、选中该线程并行内展开，返回一个用于折叠它的函数。旧的 `anchor` 选项仍可传入，但会被忽略。`comment.react` 要求 `id`、`value`（`like`、`dislike`、`neutral`）、当前本人回应的 `expectedHeads`（初次为 `[]`）、`expectedCommentHeads` 及主题／来源版本；`comment.reactions` 返回计数／本人状态。`comment.*` JSON 请求使用 Identity 已有的本地 Agent 桥接。不要缓存提供者或编造哈希／头事件。

所有任务、提及、决策及文档回复都使用 **`Agent/collaboration/events/`**，保留现有因果日志及旧 `.orbit-collab/events/` 兼容。新增的 `documentId`、`anchor`、`resolved` 字段及归操作者所有的 `reaction` 种类不改写旧事件字节。回应 ID 为 `<comment UUID>--<login>`，其不可变事件使用同样的日志容量限制。不为任意文档创建第二套评论存储或来源评论投影；唯一的本地文件是[设置](#设置)中说明的设备本地设置文件。日志限制保持单事件 64 KiB、总共 10,000 个事件、每实体 1,000 个事件。旧使用方遇到新字段会安全停止，请一起更新已安装的使用方。

日志含登录名、评论版本、路径及来源引用／上下文。已有工作区索引／历史也可能含被监控文字。排除／删除来源、解决／删除评论或卸载不会擦除 Git／历史／备份副本。请在扫描**之前**配置排除并避免敏感内容。Comments 不提供凭据、网络传输、遥测、模型调用、头像下载或自动 Git 操作。通知是这些记录的独立使用方，本插件不保证投递。Git 身份及本地所有权检查不是 ACL；仓库编辑者可以伪造记录。

## 开发与验证

从仓库根目录执行，无需安装依赖或真实插件：

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/build.mjs --check
npm --prefix Obsidian/orbit-comments run check
node --test Obsidian/orbit-collab-core/test/*.test.cjs Obsidian/orbit-identity/test/*.test.cjs
node --test scripts/release-policy.test.mjs
```

包的 `check` 脚本对每个适配器模块（包括 `margin.js` 和 `settings.js`）及安装器做语法检查。离线夹具覆盖安全范围／路径排除、来源漂移及替换竞态、重复／缺失锚点、重命名／重载身份确认、所有权／版本保护、回应合并／撤回／计数、重叠层／颜色、精确阅读映射、指针／键盘选区、行内线程位置、原生渲染调用／竞态清理、初始撰写、三类主题、草稿／生命周期及 Board 聚合。DOM／CM 夹具检查接口契约，不是真实宿主，且使用回退的文本框输入，而非 Obsidian 嵌入编辑器；定向检查可运行 `node --test Obsidian/orbit-collab-core/test/comments.test.cjs Obsidian/orbit-collab-core/test/comment-ui.test.cjs`。测试使用合成笔记库，已有安装器测试只使用临时夹具。请对集成后的当前源码运行，不承诺固定的通过数量。仅语法级 LSP 不等于类型检查。页边布局、草稿便签和设置页没有离线夹具。2026-10-20 在隔离的 Obsidian 1.14.4 会话中检查了实时预览（宽模式和预留模式）及阅读视图中的页边便签、叠层下划线、带 `@` 选择列表和行内公式的草稿便签，以及停用再启用 Comments 时的服务移交；见[验收记录（英文）](../../docs/orbit-upgrade-verification.md)。**便签和输入框中的输入法输入、默认浅色主题以外的主题、Windows、紧凑模式、多设备同步及大型日志下的性能仍未经验证。** 不要使用私有笔记库或付费模型验收。

发布策略登记和授权发布仍是独立门槛，本初始版本尚未发布。

## 卸载与许可证

保存需要的草稿，禁用 Comments 并关闭 Obsidian，然后只移除 `<config>/plugins/orbit-comments/`；链接安装只移除链接。其中的 `data.json` 只保存本地页边设置。按需保留 Identity／其他使用方、全部源 Markdown、`Agent/collaboration/` 及旧事件。未启用 Comments 时，Identity 的 `api.comments` 为 `null`，Board 和 Decisions 不显示评论控件。移除插件不会擦除评论／历史或改变 Git 配置。清理共享历史须另行协调授权。

[MIT](../../LICENSE) © 2026 Orbit Labs contributors。参见[更新日志](CHANGELOG.zh-CN.md)。
