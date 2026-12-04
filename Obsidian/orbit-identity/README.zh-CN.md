# Orbit Identity

[English](README.md) | 简体中文 · [产品指南](../../docs/human/zh-CN/orbit-collab/identity-and-sync.md) · [智能体规范（英文）](../../docs/agent/orbit-collab/README.md)

为桌面版 Obsidian 中的 Orbit 协作提供本地 GitHub 署名、共享成员名册，以及协作日志／Markdown 服务。**0.0.9，随 Orbit 协作套件 0.0.9 发布（并在面向 0.1.0 的开发构建中持续更新，最新为 0.1.0-dev.12）。请将所有已安装的 Orbit 插件同时更新。** 这是署名约定，不是身份认证或角色系统。

## 功能

- 读取 Obsidian 仓库所在 Git 仓库的有效 `user.email`。只有 GitHub noreply 邮箱能确定操作者，不回退到手动登录名或显示名称。
- 自动以当前操作者的登录名为初始别名登记本人。**启用 Identity 且身份有效时，可能写入共享记录。** 点击状态栏中的名字或运行**编辑我的别名**（Edit my alias）即可修改别名：别名是队友看到并用于 @ 提及的名字，旧别名仍解析到你的登录名。有问题需要处理时，点击状态栏会改为打开**身份与成员**（Identity and members）。
- 可选读取共享名册来源，但不分配角色，也不把其他人登记成已自行加入。
- 每位成员显示为本地生成的圆形标识，内容为别名的第一个汉字、前两个单词的首字母，或单个单词别名的前两个字母（FHGS → FH），并使用稳定的成员颜色；所有 Orbit 插件中的头像、提及标签和评论下划线共用该颜色。在实时预览、源码模式和阅读视图中高亮成员 @ 提及；实时预览显示别名，点击提及可打开该成员的看板。`@all`、`@所有人` 和 `@everyone` 提及所有成员，显示为一个强调色的 `@所有人`／`@All` 标签。成员选择器和 `@` 补全匹配别名、登录名及旧别名。无歧义成员别名解析为稳定登录名；重名／歧义别名不会选中人员。不获取远程头像。
- 套件界面（包括错误信息）默认简体中文，可在本机的**语言**（Language）设置中改为英文。受保护地创建名为 `<alias> (@<login>)` 的成员／周报文件夹，内含个人看板和任务文档。保存新别名后自动重命名本人的受管理文件夹并更新链接；需要等待时，状态栏显示文件夹待重命名，Orbit 会自动重试。
- 依据捕获的 `Vault.create` 创建意图，为符合条件的新人工笔记添加日期、规范的 `Author` 贡献者及独立的 `orbit_owner`，按统一的属性顺序排列，笔记一出现就能看到，不添加人员标签；在智能体分区新建的笔记只带日期。修改人类分区笔记的正文时，会静默地把你加入作者，并把更新日期设为今天；撤销这次修改后，两项会一并还原；其他带 front matter 的笔记也以同样方式更新日期。凡是可以编辑笔记的人，都能在属性栏添加和移除作者；**规范文档属性**（Normalize document properties）用于清理遗留字段。**新建带署名的笔记**（New attributed note）对话框（标题、文件夹和作者）使用相同规则，并随后添加你选择的共同作者；Agent `document.create` 默认使用 `Author: []`。不从外部文件系统导入、Git 检出或已有文档推断作者。
- 在**文档优先级与权限**（Document priority and permission）对话框中为允许访问的笔记设置优先级和编辑权限（命令**设置文档优先级与权限**，文件菜单和编辑器菜单中的**设置优先级与权限**）。当前笔记设有优先级或受限权限时，状态栏标记显示彩色圆点和优先级，受限权限另显示锁形图标；其提示为“优先级：… · 编辑权限：…”，点击即打开该对话框。
- 为当前操作者提供本机的提醒收件箱、常驻状态计数及新条目状态提示，不自动弹出提醒 Notice；启用 Orbit Notify 后，收件箱在 Notify 中打开。共享数据须通过外部同步到达本机；提醒不是远程投递。
- 提供由 [Orbit Comments](../orbit-comments/README.zh-CN.md) 填充的评论服务槽位。Identity 本身不包含评论服务或评论界面。
- 负责 Agent 页面的审阅（见 [Agent 页面审阅](#agent-页面审阅)）：状态保存在每个页面的 front matter 和首行红色横幅中，一项审阅决策记录每次审阅意见；`api.reviews` 让页面在待审阅、需修改、已修改和已通过之间流转，并返回其审阅历史。
- 删除只是隐藏：`api.purge` 用不含内容的回执隐藏你自己的评论讨论串或决策，`api.restore` 从保留的事件中把它恢复；`api.archive` 把你自己的决策设为只读并单独列出。
- 例行或后台事件不弹出通知：问题保留在状态栏和诊断中，已打开对话框的错误显示在对话框内。各对话框采用统一布局：顶部标题区、带小标题的分区、以横幅显示问题并用一句话说明解决办法，以及只有一个主要按钮的底栏。
- 提供共享的 **Orbit UI 组件库**（`ui-kit.js`：六种样式、三种尺寸的按钮，以及分段控件、单行工具栏、搜索框、彩色标签、卡片、弹出面板、开关、列表行、可折叠分组、表头、对话框布局、属性列表、表单字段、日期选择器和审阅样式）。从 `0.1.0-dev.9` 起，`build.mjs` 还会在每个插件的 `styles.css` 顶部注入独立的 `@layer orbit-tokens, orbit-primitives, orbit-plugin` 样式层，任何插件都不必等待 Identity 先加载样式；协作数据与服务仍由 Identity 提供，请将它与 Board、Decisions、Comments、Notify、Projects 和 Sync 一起启用。
- 提供 API v1、按扫描范围工作的确定性扫描器、派生索引和仅追加历史。Obsidian 报告存储文件变化、Orbit Sync 拉取和 Git 带来更新时，协作日志只读取变化了的存储文件，另外每分钟完整列出一次存储作为兜底（窗口隐藏时暂停）。写入诊断、账户状态、任务历史和白板位置不会让它重新加载。窗口聚焦时，只有 Git 配置变化了才重新读取 Git 身份。刷新请求共享同一个正在执行的操作。Orbit 启动期间，状态栏先显示本设备上次确认的身份（保存在本设备上）和加载状态，Obsidian 空闲后再用一次 Git 读取核实。

## 要求与安装

- **Obsidian 桌面版 1.5.0+**、作为 Git 仓库根目录的本地文件系统 Obsidian 仓库，以及 Obsidian 进程可调用的 Git。不支持移动端；没有身份时不能写入协作数据。
- 构建和离线检查需要 **Node.js 22.19+**，无需下载包或安装 npm 运行时依赖。宿主 API 由 Obsidian 提供，只有安装脚本需要 Bash。
- 使用完整的源码仓库与匹配版本的插件构建产物，不能单独安装 `src/plugin.js`。可选 Tasks／Bases 集成见 [Orbit Board](../orbit-board/README.zh-CN.md)。

从源码仓库根目录构建协作插件，然后将 Identity 安装到获得授权的可丢弃测试 Obsidian 仓库：

```sh
node Obsidian/orbit-collab-core/build.mjs
cd Obsidian/orbit-identity
bash install.sh /absolute/path/to/test-vault
```

替换文件前禁用已安装的插件，或退出 Obsidian。自定义配置目录必须**已经存在**：

```sh
bash install.sh /absolute/path/to/test-vault .custom-obsidian
```

安装脚本先检查现有的 Obsidian 仓库／配置目录和普通构建文件，再仅将 `main.js`、`manifest.json`、`styles.css` 复制到 `<config>/plugins/orbit-identity/`。它保留 `data.json` 及其他文件，拒绝符号链接形式的配置／插件目录或发布文件；不构建、不启用插件、不修改 Git／同步设置，也不触碰笔记或历史。复制三个文件不是原子升级。

手动安装同样将这三个文件放入 `<vault>/<config>/plugins/orbit-identity/`。保留本地配置及安装链接；使用稳定副本，不要依赖会切换分支的工作区。在 **Settings → Community plugins（设置 → 第三方插件）** 中先启用 **Orbit Identity**，再启用 Board／Decisions。不要仅为验证源码修改而安装到个人配置。

如果仓库带有 Orbit Sync（存在 `<config>/plugins/orbit-sync/manifest.json`）而它未开启，Identity 会在启动进入空闲后为每次会话开启一次，因此更新后的第一次会话无需手动操作；此后由共享的插件列表保持开启。失败时显示在**身份与成员**中，不弹窗。如果那时 Orbit Sync 已开启却还没有加载（例如在库打开后才启用插件），Identity 最多等它 5 秒，仍未加载才提示 Orbit Sync 未能加载，并提供**改由 Obsidian Git 同步**。

## 快速开始与命令

1. 在 GitHub 邮箱设置中找到自己的 noreply 地址，并自行在该仓库的 Git 配置中设置，例如：

   ```sh
   git config --local user.email "123456+your-login@users.noreply.github.com"
   ```

   插件不会执行这条配置命令。支持 `login@users.noreply.github.com` 和 `123456+login@users.noreply.github.com`，不支持普通邮箱作为身份。
2. 运行 **Orbit Identity: 刷新 Git 身份和协作记录**（Refresh Git identity and collaboration records）。状态标签显示你的头像和 `Orbit · <你的别名>`（文件夹重命名等待期间附带**文件夹待重命名**（Folders pending））、**设置身份**（Set up identity）或**需要处理**（Needs attention）；头像上的圆点表示有尚未就绪的事项。点击或按 Enter／空格：一切正常时打开**我的成员名片**（My member card）并聚焦别名输入框（Enter 保存；中文输入法尚未完成组字时不会提交），否则打开**身份与成员**，其中显示问题及解决办法。启动、窗口聚焦及每次刷新身份时，身份有效且本人名片缺失会自动登记；这不是成员资格审批或访问控制。
3. 使用笔记前先检查排除设置。通过看板**更多操作**（More actions，⋯）菜单中的**扫描范围…**（Scan scope…）选择扫描范围；Identity 的本地排除设置是额外的安全边界。
4. 使用符合条件的原生新建笔记操作、**创建带署名的 Markdown 笔记**（Create attributed Markdown note）或 Agent 的 `document.create` 操作。不要用署名功能推断历史作者。

| `Orbit Identity` 下的命令 | 行为 |
| --- | --- |
| **打开身份与成员**（`Open identity and collaboration status`） | 打开**身份与成员**：你的身份卡片及 Git 邮箱状态（**已识别**或**未配置**）、以横幅显示的问题及解决办法、成员列表（带**我**和**未加入**标签；点击一行打开该成员的资料）、附**复制命令**按钮的**身份识别说明**、**刷新身份**，以及主要按钮**编辑我的别名**（需要时为**发布成员名片**或**解决名片冲突**）。 |
| **刷新 Git 身份和协作记录**（`Refresh Git identity and collaboration records`） | 重读 Git 身份并刷新事件；本人名片缺失时自动登记，并更新本人的受管理成员文件夹和文件。不修改 Git，不发起网络请求。 |
| **编辑我的别名**（`Edit my alias`） | 打开**我的成员名片**并聚焦别名输入框。输入时即检查别名，提示显示在输入框下方；历史别名显示为只读标签；没有改动时**保存**不可用。保存后重命名受管理文件夹；解决别名冲突须单独确认。 |
| **创建带署名的 Markdown 笔记**（`Create attributed Markdown note`） | 打开**新建带署名的笔记**：**标题**、**文件夹**（允许的现有文件夹，带建议；留空表示仓库根目录）和**作者**（你本人，以及用**添加**加入的人）。只有文件夹存在且其中没有同名笔记时，才创建 `<folder>/<title>.md`，写入创建者的 `Author` 和 `orbit_owner`，然后添加所选的共同作者。 |
| **查看我的提醒**（`Show my reminders`） | 打开当前操作者的本地收件箱；打开相关项或在本机确认提醒。启用 Orbit Notify 后改为打开 Notify 的收件箱。 |
| **设置文档优先级与权限**（`Set document priority and permission`） | 针对当前笔记打开**文档优先级与权限**：有编辑权限的人可设置优先级，只有所有者可设置权限和编辑者。文件菜单和编辑器菜单中的**设置优先级与权限**以及状态栏标记也能打开它。 |
| **规范全部文档属性**（`Normalize all document properties`） | 检查所有共享笔记的属性并打开报告：会调整什么（顺序、格式、值、旧字段）、缺少哪些必需属性、哪些值需要人工查看、哪些笔记保持原样。由维护者以一次提交应用（期间 Orbit Sync 暂停）；只改属性，从不改正文，也不猜测任何内容。应用后再检查一次，不再有需要调整的项。 |
| **重建缓存并清理**（`Rebuild caches and clean up`） | 先列出、再移除本设备的遗留文件（安装脚本留下的超过 7 天的旧插件版本、超过一天的存储临时文件、其他账号的索引快照，以及回执已迁入账号后的旧 `reminders.json`），并重建缓存。共享历史、记录、其他设备的文件和设置都会保留；回收站只显示不清空。维护者还能看到共享清理：存储中已没有版本读取的索引快照，以及 180 天无活动设备的文件，以一次提交移除。 |
| **打开新手指南**（`Open the getting started guide`） | 打开 **新手指南**：介绍 Orbit in Obsidian 团队协作版是什么、已安装了哪些插件，以及会自动打勾的步骤，每步一个操作按钮。为还没有维护者的仓库做初始设置的人看到：身份、**共享这个库，或者先一个人使用**（选择 **先一个人使用** 后不再显示团队相关的步骤）、**邀请你的团队**、导览和第一个任务；加入不满一天的成员看到：身份、同步、通知（Orbit Notify 提供测试时）、导览和第一个任务；其他人还会看到第一条评论和团队动态。团队设置 `guidePage` 指向存在的笔记时显示 **完整指南**。新成员（成员卡不满一天）在本次会话首次同步后、以及为还没有维护者的仓库做初始设置的人，会在主窗口中自动看到它；关闭之前，下次启动时会再次打开；一旦关闭，就不会再自动出现。有插件更新在等待时，指南会提示，关闭指南后更新随即安装。也可在 **设置 → Orbit Identity → 新成员 → 新手指南** 中打开。 |
| **带我看看：界面导览**（`Show me around: a tour of the interface`） | 依次指向界面上真实控件的导览：分栏视图的各栏、看板、通知、评论和决策。每一处都有 **下一步**（Enter）、**上一步**、一个动手试试的按钮（例如 **打开看板**）和 **结束导览**（Esc）；控件不存在时（例如插件未启用）跳过这一处。看过的位置按设备和账号保存，因此导览会从上次停下的地方继续；选择 **先一个人使用** 后，只保留不需要团队的位置。指南和 Identity 设置中的 **带我看看** 也会打开它。 |
| **本笔记的负责人与权限**（`Owners and permissions of this note`） | 为当前笔记打开 **负责人与权限**（见[负责人与权限](#负责人与权限)）。 |
| **归档此文档（连同关联内容）**（`Archive this document with what belongs to it`） | 针对当前笔记：如果任务、决策、审阅、评论、提及、通知或附件会因此失去它，对话框按类别列出这些条目，每一项、每个分组和全部都可以选择处理方式；然后把笔记移到带日期的归档文件夹，并记下原来的路径。文件菜单和多选菜单里也有 **归档（连同关联内容）…**（见[归档与删除文档](../../docs/human/zh-CN/orbit-collab/collaboration-workflows.md#归档与删除文档)）。 |
| **恢复此已归档文档（连同一起处理的内容）**（`Restore this archived document with what went with it`） | 针对当前打开的已归档笔记：对话框按类别列出会回来的内容，以及每篇页面回到哪里；确认后，页面连同随它归档的内容一起回来。已归档页面或文件夹的文件菜单里也有 **恢复（连同一起处理的内容）…**。 |
| **规范文档属性**（`Normalize document properties`） | 针对当前笔记：把遗留字段并入标准字段（`orbit_author`、`author`、`authors` 中的有效登录名并入 `Author`；移除 `reviewed_by`、`reviewed_at`、`review_basis`、`status: approved` 和 `people/<login>` 标签），用 `added` 补上 `updated`（Agent 页面另补 `Author: []`），并把属性写成规范形式（统一顺序、Obsidian 自身的格式、规范的值，见[文档属性](#文档属性)）。通知会说明是否有改动，并列出仍缺少的必需属性；绝不猜测日期或人员。Excalidraw 绘图保持不变；Orbit Split View 仍在加载时会提示稍后再试。 |
| **加宽正文** / **收窄正文**（`Make text wider` / `Make text narrower`） | 把本机的[正文宽度](#正文宽度)调宽或调窄 5 级（50 px），范围 0–100。 |
| **恢复默认正文宽度**（`Reset text width`） | 让本机恢复为团队默认的[正文宽度](#正文宽度)。 |

## 人员与笔记署名

本地操作者始终来自 Git，而不是选中的成员或名册条目。**`Author` 是规范的 GitHub 贡献者列表**，例如 `Author: [alice, bob]`。凡是笔记的文档策略允许编辑的人（没有 `orbit_permission` 时即整个团队），都可以在 `Author` 属性行（或笔记标题栏）添加和移除贡献者：每位贡献者是一个头像，移除它的小 ×（**从文档作者中移除 {name}**）是头像边缘一个 14 像素的标记，位于 24 像素的点击区域内，悬停或键盘聚焦时显示，触屏设备上始终显示，出现时不挪动其他内容（0.1.0-dev.19）；与主题颜色协调的虚线“+”圆形按钮打开多选的**选择文档作者**（Choose document authors）选择器，点击**应用**即设定列表。新加入的贡献者必须是已登记成员；已有的贡献者可以保留。保存期间选择器保持打开，被拒绝时直接在其中显示原因。这些都是明确、记入历史的编辑，不是切换操作者；所有权、权限和编辑者仍只由所有者修改。Obsidian 自带的 `Author` 列表编辑器保持隐藏；在源码模式中仍可直接编辑 YAML。Agent `document.author` 追加一位成员且不产生重复项，`document.authors` 可以添加、移除或设定整个列表。

**`orbit_owner` 表示独立、明确的所有权**，界面称为“所有者”。列入 `Author` 绝不授予所有权或修改权限策略的资格。旧标量 `orbit_author` 仅在 `Author` 缺失时作为读取兼容回退；还须缺少 `orbit_owner` 才提供旧所有权。显式 **`Author: []`** 表示没有署名贡献者，阻止自动用操作者署名，也不会回退到 `orbit_author`。已有的小写 `author`／`authors` 同样阻止自动署名，但不是规范贡献者字段。不进行批量作者迁移。

别名是显示标签，不是新账号或作者证明。提及解析保留标题／列表上下文，接受 `@login`、唯一 `@alias` 及 `@{alias with spaces}`，并忽略受保护的字面量语法；名称有歧义时须明确选择。人员控件显示首字母及别名／登录名提示。Properties 装饰在需要时回退到标题栏；它不是有保证的原生自定义属性 API。Markdown `@` 补全（在笔记中，以及使用 Obsidian 嵌入式编辑器的 Orbit 评论输入框中）优先列出前缀匹配，插入普通文本 `@Alias` 或 `@{alias with spaces}`；在隐藏、私有或已归档的笔记里，以及所属笔记属于这些情况的输入框中，不会触发。回退的文本框输入框没有补全。

`@all`、`@All`、`@所有人`、`@everyone` 和 `@{all}` 提及所有成员，因此别名 `All`、`所有人` 和 `Everyone` 被保留，只有作为成员本人的登录名时例外。选择列表中的 **@所有人** 行（英文界面为 **@All**，附提示“通知所有成员”）插入 `@all`。只输入 `@` 或输入完整的词（如 `@all`、`@所有人`）时，该行排在最前；输入不完整的词（如 `@al`）时，名字以此开头的成员排在前面，因此按 Enter 不会误发全员提及。全员提及显示为一个强调色标签，点击后在看板中打开你自己的提及。只有能解析为成员的文字或全员提及才会高亮。实时预览中，光标位于别名标签上时显示原始文字；源码模式中按 Cmd／Ctrl 点击可打开该成员。点击提及会打开按该成员筛选的看板。看板不可用时打开只读的**成员资料**（Member profile），在**身份与成员**的成员列表中点击一行也会打开它：头像、别名和 `@login`、**曾用名**、**未完成任务**和**提及**计数、**打开任务清单**，以及启用看板时的**在看板中查看**。

自动署名默认开启，但必须同时满足：

- Identity 在运行期间捕获了新的 `Vault.create` 调用，而不只是文件系统 `create` 事件或文件打开事件。
- Markdown 路径允许访问，且 Git 确认它**未被跟踪**。Git 索引锁会延迟检查；无法确认来源时不会选择备用作者。
- 笔记没有已有的 `Author`、`author`、`orbit_author` 或 `authors` 属性（包括显式空值），并且存在有效的本地操作者。

创建意图绑定**实际创建的 `TFile` 和创建时捕获的操作者**，而不只是路径。只有同一文件对象重命名到允许路径时才转移意图，删除或替换文件时清除。署名前操作者仍须匹配。外部导入复用路径时，不能继承旧文件的创建意图或署名。

人类分区中符合条件的新笔记会获得 `added`、`updated`、`Author: [<actor>]` 和 `orbit_owner`（只补缺失的项；日期取本地日历），按这个顺序排列。新笔记的文本没有 front matter、且创建时没有 Templater 模板填充它时，这些属性直接写进创建的文本，笔记一出现就能看到；否则在 1.5 秒后补上（Orbit Split View 仍在加载时也是如此）。模板插件在创建后立即替换新笔记的文本、丢掉这些属性时（Templater 的“从模板新建笔记”），Identity 会补回一次。在智能体分区（Orbit Split View 的分区）新建的笔记只获得 `added` 和 `updated`，绝不写入 `Author` 或 `orbit_owner`。**不添加 `people/<login>` 标签。** 已有标签和元数据不能作为推断所有权的依据。**不会普遍监听外部创建来署名，也不会在启动时补填。** Git 检出、外部导入、离线创建及已有文档不会被重新署名为当前观察者。使用 `Vault.create` 的本地插件／导入器会被视为本地创建者，应保留原件及原作者。捕获 API 调用表示本地创建意图，不是人工创作的证明；Agent 应使用 **`document.create`** 作为可靠、明确的创建入口，而不是在外部写文件后期待补填署名。该 API 默认使用 **`Author: []`**，而不是操作者登录名：操作者只是审计 actor，不是推断出的贡献者或所有者。作者未知就保持未知。

显式创建命令在创建时即包含署名，例如：

```yaml
---
added: 2026-10-18
updated: 2026-10-18
Author: ["your-login"]
orbit_owner: "your-login"
---
```

日期取本地创建日，不使用示例中的固定日期。对话框在输入时检查目标位置：已有同名笔记（“该文件夹中已有同名笔记。”）或文件夹不存在（“文件夹“{folder}”不存在。”）时，**创建**不可用；它绝不覆盖笔记，也不创建文件夹。在**作者**中选择的共同作者在创建后逐一以 `document.author` 写入；某一位添加失败时，通知会指出该成员，其余共同作者不再添加。如果创建后打开失败，通知会说明笔记已创建但无法打开。

**贡献者随净改动更新。** 你修改人类分区笔记的正文时（在编辑器中 front matter 以下输入、删除、撤销、重做或移动文字），Identity 会在你最后一次编辑 3 秒后，把你加入 `Author`（如果还不在其中）并把 `updated` 设为今天，一次写入，按统一的属性顺序排列。算数的是一次编辑过程的净改动：Identity 记下你第一次修改之前 front matter 以下的正文，只有正文与它不同时，这份贡献才保留。你的编辑把正文恢复原样时（撤销，或删掉你输入的内容），贡献随之还原：移除这次编辑过程加入的 `Author` 条目（原本就有的条目绝不移除），`updated` 恢复为之前的值；如果期间没有人改动属性，front matter 会逐字节恢复（原本没有 front matter 的笔记会再次去掉它）。关闭笔记、安静 30 分钟，或正文从外部发生变化（拉取、其他插件）时，编辑过程结束；之后的下一次修改开始新的过程。写入不打断输入：光标保持不变，不滚动，不进入撤销历史，输入法正在组字、光标位于 front matter 中或你正在编辑笔记属性时会等待，也不产生历史记录或通知。同步带来的修改、其他插件的修改以及只改属性的修改都不算。

**每篇笔记都保持日期。** 智能体分区中已有 front matter 的笔记，以及共享范围排除的笔记，以同样方式只更新 `updated`，绝不写入 `Author`：智能体文件只带日期。缺少 `added` 时不会按文件的创建时间猜测（同步来的笔记，这个时间是本设备收到它的时间）；它保持缺失，由规范命令报告。写入时整个属性块会写成规范形式。以下内容不做任何改动：模板（`templates` 文件夹、Templater 的模板文件夹和核心模板插件的文件夹）、协作存储（`Agent/collaboration/` 与 `collaboration/`）、隐藏／私有／归档／本机排除的路径、Orbit 管理的成员文件、Excalidraw 绘图、没有 front matter 的智能体分区笔记、你无权编辑的笔记，以及规范写入无法安全读取属性的笔记（同一属性出现两次、标准属性带注释）；`Author` 含有账号以外内容或只有旧式 `author`／`authors` 的笔记，只把日期更新为今天而不把你加入 `Author`，并在状态栏指出这篇笔记；Orbit Split View 已启用但仍在加载时，编辑不改动任何内容。两位成员同时加入作者时，Orbit Sync 会合并而不产生冲突。

Agent `document.create` 接受 `content` 中的 frontmatter，保留明确的规范贡献者（包括 `[]`）及所有权，添加缺失日期，并将缺省 `origin` 设为 `agent`。不会把操作者设为作者或所有者。传入的旧 `orbit_author` 只有在规范字段缺失、允许兼容回退时才规范化为相应字段。`document.author` **追加一位贡献者**，`document.authors` 接受 `add`／`remove` 列表或 `set`，两者都遵循笔记的文档策略；引入 `Author` 时保留有依据的旧所有者。`document.normalize` 执行与**规范文档属性**相同的操作，返回 `{path,kind,changed,changes,details,kept,missing}`；`document.normalizeAll` 接受 `dryRun`（默认 true）、`folder` 和 `limit`，返回 `{dryRun,folder,totals,rows}`，只有维护者可以应用。`api.properties.plan(text, { path })` 为 Orbit Sync 在提交前给出笔记的规范形式。工作流 `document.update` 保留 `Author`（包括 `[]`）；操作者只作审计记录，不追加为贡献者。显式追加贡献者使用 `document.author`。Agent 请求字段及受保护的 `document.update` 行为见 [CONTRACT.md（英文）](../orbit-collab-core/CONTRACT.md)。

整篇笔记作为执行任务须显式设置 **`orbit_kind: document-task`**。负责人、执行状态、截止日期和决策链接分别存于 `orbit_assignees`、`orbit_status`、`orbit_due`、`orbit_decision`，与贡献者及所有权分开。更新保留正文和编辑审阅标记 `status: review`；审阅标记或决策链接均不会推断完成状态或结论。参阅 [Board 文档任务](../orbit-board/README.zh-CN.md#文档任务)。

## 文档属性

Identity 的每个写入者（新笔记、贡献、作者变更、审阅、成员看板）都把属性块写成同一种规范形式，也就是 Obsidian 属性面板自己的写法，所以之后在面板里编辑不会改动格式：标准属性按[统一顺序](../orbit-collab-core/properties.js)排列（`created` 紧跟在 `updated` 之后），其他属性按原样放在后面；列表写成块列表（空列表写 `[]`）；日期写成 `YYYY-MM-DD`；账号小写、不带 `@`；值只在 YAML 需要时加引号；空的可选属性移除；只是重复笔记所在位置分区的 `workspace` 移除；保留文件的换行符，属性下方的正文绝不改动。同一属性出现两次或标准属性带注释的笔记保持原样并报告。在维护者的设备上，Identity 会把属性模型中 `.obsidian/types.json` 缺少的类型补上，不改动已有的类型。

从 0.1.0-dev.17（开发中）起，人工区页面带七个属性：`added`、`updated`、`Author`（创建或编辑过页面的人；Agent 写给人看的页面统一用 `agent` 这一个身份）、`Owner`（唯一的负责人；负责人或维护者可用请求 `document.owner` 转交）、`Agent`（`<Harness> · <Model>`，例如 `Pi · Opus 5.5`）、`Reviewer`（人）和 `Types`（`State`、`Changelog`、`Log`、`Research`、`Summary`）。插件把自己的状态放在别处：审阅在其决策和页面首行带颜色的提示框中，看板页面按路径识别。早先版本写下的页面保留原有字段，直到维护者执行一次性迁移 `document.normalizeAll`（`final: true`）（[属性模型 0.1.0-dev.17（英文）](../orbit-collab-core/CONTRACT.md#property-model-010-dev17)）。

## 负责人与权限

维护者在 `<Tools>/obsidian/access.json` 中指定谁负责哪些文件夹（负责人；编辑者：所有成员、仅负责人或指定成员；以及职责），通过 **负责人与权限** 对话框或请求 `access.set`、`access.remove` 修改；其他人无法修改这个文件。成员没有编辑权限的笔记，正文上方会显示一条提示「由 … 负责 · 你没有编辑权限」和 **申请编辑**，后者会为第一位负责人新建一个看板任务。规则未启用时（默认），提示后附「当前仅提示」，不锁定任何内容；维护者在设置中打开 **启用规则** 后，这些笔记以只读方式打开（属性和标题也不能修改），Orbit Split View 也会拒绝在那里新建、移动、重命名或删除。对话框的 **历史** 标签把文件夹下的 Git 历史按成员归为编辑会话，显示增删行数和 **查看改动**。实时块 ` ```orbit-access ` 列出规则（可限定某个路径之下），用于团队的分工页面。这是协作约束，不是保密：每位成员的设备上都有完整的库，需要保密的内容放在私有文件夹。不隐藏任何内容。从 0.1.0-dev.6 起，规则启用时 Orbit Sync 还会把规则不允许的修改留在成员的设备上、不同步出去，这类页面也不能发布到仓库（[提交时执行编辑规则（英文）](../orbit-collab-core/CONTRACT.md#edit-rules-at-commit-time)）。智能体使用 `access.get` 和 `access.check`（`action`、`path`，可选 `actor` 和 `to`）。

## 受管理成员文件夹

身份有效时，Identity 在启动及刷新身份时自动创建 `团队/成员与分工/<alias> (@<login>)/` 和 `团队/进展汇报/周报/<alias> (@<login>)/`，无需手动操作。这是默认位置：团队设置 **成员根目录**（`memberRoot`）和 **周报文件夹**（`weeklyFolder`，其中 `{member}` 表示成员文件夹，`{name}` 表示 `<alias> (@<login>)`）决定缺少的文件夹建在哪里，例如 `团队` 和 `{member}/周报`。已有的文件夹无论被移到哪里，都按其绑定文件 `orbit-member-folder.json` 找到，归属记录随之更新；绝不会在旧位置重新创建。维护者的设备在启动时也会更新其他成员的归属记录，因此在 Obsidian 之外移动的文件夹不必等该成员的设备启动就能找到；它只改记录中的路径，绝不重命名或接管文件夹。成员文件夹包含生成的 `个人看板.md`，链接到该成员的看板任务页（`obsidian://orbit-board?…&member=<login>&panel=tasks`）以及该成员的任务文档，写作 `./任务与待办.md`（早期版本生成的个人看板会在该成员或维护者下次启动时补上 `./`）；任务文档在文件夹就绪后立即创建，而不是等到第一个任务。两者都是 Orbit 管理的看板数据（`orbit_kind: personal-board`／`personal-tasks`、`Author: []`、一行中性的“由 Orbit 自动维护”提示），不是 Agent 撰写的正文，因此新笔记署名不会改动它们。不会读取或恢复归档副本，缺失的文件直接新建。若扫描范围、本地排除或 Obsidian“已排除的文件”覆盖了它们，状态栏会指出要移除的规则，而不是静默失败；规则移除后，下一次刷新就会创建它们。新的看板／Agent 任务是该文档中的任务块，每个状态一个标题：四个主要状态（待处理、进行中、待验收、已完成）及辅助的待规划／已取消。在看板上更改任务状态时，任务块会移到相应标题下。

每个任务下方有一行易读信息，显示父任务、负责人、优先级、截止日期、关联文档（`文档：`），以及返回原文及其标题的链接。这些链接相对于任务文档书写（`../`，同一文件夹用 `./`），路径含空格或括号时放在尖括号里。任务的评论随后列在 `评论：` 下，格式为 `@login · YYYY-MM-DD HH:mm：内容`，按时间排序，回复缩进。被删除隐藏的评论会连同其回复立即从列表中消失，撤销删除后重新出现；软删除的评论同样不再列出，但仍有回复时保留为 `- （已删除）`。这些生成的标签始终为中文，时间使用团队时间（UTC+08:00），因此每台设备写入的字节相同。Identity 在协作日志刷新时更新有变化的评论列表；更新失败会保留在状态栏并自动重试，绝不弹出通知；评论列表被手动修改后停止更新，直到审阅。切换界面语言不改变这些仓库数据路径。早期 `Agent/collaboration/tasks/<uuid>.md` 笔记及旧协作日志任务仍可读取，不进行整体迁移或作者补填。

别名更新使用 **`app.fileManager.renameFile`**，而不是文件系统移动，让 Obsidian 更新内部链接。重命名要求启用 Obsidian 的**自动更新内部链接**选项、链接索引就绪、可证明受管理所有权、原路径／目标路径安全且允许访问、当前操作者正确，并检查同名冲突（含大小写／Unicode 等价）。打开的笔记不会阻止重命名：未保存的 Markdown 编辑器会先保存，随后自动继续重命名；私有或已排除笔记的打开编辑器绝不读取。隐藏（以点开头）的链接笔记会被跳过。位于私有、已归档或已排除路径中的链接笔记同样绝不读取，但会阻止重命名，直到相应规则改变；可读取的链接笔记只有在其显式 `orbit_permission` 不允许你编辑时才会阻止重命名。即使重命名需要等待，别名也会保存成功：**我的成员名片**显示“别名已保存。”及原因，状态栏显示**文件夹待重命名**，Orbit 自动重试（15 秒后开始，间隔逐渐拉长，最长每 5 分钟一次）。通过同步传来的别名变化也按同样方式处理。持久性障碍（如无法证明所有权、目标已存在或受保护路径）会拒绝修改别名并说明原因。不会只因名称匹配就接管或覆盖手写文件夹。只有成员本人可在修改自身别名后重命名受管理文件夹。请保留 `Agent/collaboration/member-folders/` 所有权映射及文件夹标记；部分完成的操作不是原子事务，重试前须审阅。

## 偏好与共享范围

套件默认使用**简体中文**，可在 Identity 的**语言**设置中选择 **English**；已保存内容、登录名、协议值和数据路径保持不变。如果已打开对话框仍显示旧语言，请重新打开。

**Settings → Orbit Identity** 顶部的横幅显示当前身份或问题，下面的设置分为**身份**、**新笔记**、**提醒**和**隐私**几组。**刷新身份**、**身份与成员**和**编辑我的别名**按钮立即生效。下表中保存的偏好只有在设置页末尾的**保存设置**（Save settings）一行点击**保存**后才生效；保存前该行显示“有未保存的更改。”，保存后显示“设置已保存。”，出错时也在该行显示。

当 [Orbit Sync](../orbit-sync/README.zh-CN.md) 共享 Obsidian 配置（`Tools/obsidian/sync.json`（或 `tools/…`））时，这些偏好是**团队设置**：维护者的设置写入每位成员的 `data.json`，Identity 通过 `onExternalSettingsChange` 立即应用，无需重新加载（语言变化时重新注册命令，并触发 `orbit-language:changed` 和 `orbit-identity:preferences`；排除文件夹变化时重新扫描）。已打开且没有改动的设置页会显示新值；有未保存改动时保留草稿，并提示团队设置已变化。共享的值无效时继续使用当前设置，并显示为状态问题。在成员设备上，若 Orbit Sync 管理这些设置且只有维护者可以修改（Orbit Sync 的 `api.teamSettings("orbit-identity")`），设置页显示“团队设置 · 由 @… 统一管理”，并禁用共享的控件；策略保留在本机的键仍可修改。没有 Orbit Sync 时，这些设置只保存在本机：

| `data.json` 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `language` | `"zh-CN"` | **语言**：套件的界面语言（Orbit Split View 通过 `api.preferences()` 跟随）；`"en"` 表示英文。 |
| `autoAttributeNewNotes` | `true` | **自动记录文档作者**：上述受来源条件限制的新笔记署名，你的编辑改动人类分区笔记正文时把你加入 `Author`（并把 `updated` 设为今天）、恢复原文时还原，以及在带 front matter 的智能体分区笔记中保持 `updated`。 |
| `remindersEnabled` | `true` | **启用本机提醒**：新条目状态提示及其 `shown` 回执记录，不是自动弹窗。关闭后收件箱及待处理计数仍可用，不禁用确认操作，也不改变共享状态。 |
| `enableFolderAttribution` | `false` | **从文件夹菜单创建带署名的笔记**：在允许的文件夹菜单中添加**新建带署名的 Markdown 笔记**，它会为该文件夹打开**新建带署名的笔记**。 |
| `defaultFolder` | `""` | **新笔记的默认文件夹**：**创建带署名的 Markdown 笔记**起始所用的现有文件夹；空值表示仓库根目录。 |
| `excludedFolders` | `[]` | **额外排除的文件夹**：每行一个仓库相对文件夹前缀，不区分大小写地阻止访问，最多 100 个。 |

绝对路径、路径穿越、隐藏路径段、无效／控制字符及非 Markdown 目标会被拒绝。任意深度的 `private`、`archive`、`archives`、`archived`、`私有`、`私人`、`归档` 文件夹名都受保护，不区分大小写。物理路径检查还防止通过别名访问受保护的源文件夹或越出仓库根目录。Obsidian 忽略 API 可用时，也遵守其排除设置。请把自定义敏感文件夹加入本地排除；本地排除设置无效时停止扫描／文件操作，不会静默扩大范围。**归档内容对所有 Orbit 插件都视为不存在**：含 `Archive` 路径段或被 Obsidian“已排除的文件”覆盖的路径（例如 TeamHub 的 `Archive/`）不会被扫描、补全、评论、讨论或提醒；原文移入其中时，其记录立即移出索引。这项保护是内置的，不要把 `Archive` 加入排除列表。

共享扫描设置保存在 **`Agent/collaboration/settings.json`**，而不是 `data.json`。**新的扫描范围包含整个仓库中安全的 Markdown**；已有显式配置保持不变。以下默认值只在不存在设置文件时使用：

```json
{
  "version": 1,
  "rosterSource": "",
  "watchedFolders": [""],
  "excludedFolders": ["templates", "attachments", "tools", "memory", "guides", "materials", "collaboration", "Agent/templates", "Agent/attachments"],
  "maxFiles": 5000,
  "maxFileBytes": 1048576
}
```

无效的扫描范围在设置修复并成功重新验证前持续阻止操作。重复扫描／刷新不会清除故障，也不会静默回退到更宽的默认范围；设置文件被移除时应恢复并审阅，而不能利用其缺失绕过扫描范围。

包含／排除文件夹使用仓库相对路径，不使用通配符；空包含前缀表示整个安全仓库。受管理成员任务文档及 `Agent/collaboration/tasks/` 中的早期任务笔记独立于扫描范围被纳入，但仍遵守受保护路径及 Identity／Obsidian 排除设置。其他协作存储不作为任务输入扫描。上限固定为 5,000 篇笔记、每个源文件 1 MiB。扫描通过确定性规则识别 Markdown 复选框、提及和请求标记，**不是模型／AI 推理**。候选项不会自动变成任务。显式提升会在作为权威来源的成员文档中创建独立任务；提及的原文保留原有文字，只多一个稳定的块 ID。结构化标题／列表和无歧义别名只提供上下文，不推断义务。

如需共享名册，将 `rosterSource` 设置为允许的 Markdown 路径，例如 `People/Roster.md`。只读取**表格第一列中用反引号括起的有效 GitHub 登录名**，例如 ``| `example-login` | ... |``。其他列，包括角色，全部忽略。它生成名册建议与派生的 `members.json`，**不会**代替这些登录名写入自行加入事件。未配置来源时关闭此功能；配置的来源无效、缺失或冲突时报告诊断，不会猜测成员。

## 正文宽度

Identity 设置笔记正文的显示宽度，刻度为 0–100：宽度为 700 px 加每级 10 px（0 即 Obsidian 默认的 700 px，100 为 1700 px）。它设置的是 Obsidian 的可读行宽变量，因此只有在 **设置 → 编辑器 → 缩减栏宽** 开启时才会生效。

- **状态栏：** 在 Orbit 状态标签左侧显示一个紧凑的滑块和数值。拖动滑块立即改变本机宽度；点击数值（或双击滑块）让本机恢复为团队默认值。悬停提示会显示当前宽度。
- **每台设备各自保存宽度**，存放在 Obsidian 针对此仓库的本地存储中（`orbit-identity-text-width`），不写入 `data.json`、Git 或 Orbit Sync，因为各设备屏幕不同。从未拖动过滑块的设备跟随团队默认值；默认值为 0 时不设置任何样式，因此安装此版本不会改变任何人的排版。
- **笔记自己的宽度：** 属性 `editor-width`（0 到 100 的数字，刻度同上）设置显示这篇笔记的窗格宽度，因此分屏中不同笔记各自保持自己的宽度。笔记打开时和属性变化时生效；无效的值会被忽略，不弹出提示。当前笔记设置了自己的宽度时，状态栏数值以强调色显示该值，悬停提示也会说明；滑块仍会调整本机其他笔记的宽度。属性模型把 `editor-width` 列为可选的数字属性，**规范文档属性** 会保留它。
- **团队设置**（设置中的 **正文宽度** 一节；保存在 `data.json` 中，由 Orbit Sync 管理 Identity 设置时会共享）：`textWidthSlider` 控制是否显示状态栏滑块（默认 `true`），`textWidthDefault` 为团队默认宽度（0–100，默认 `0`），`textWidthSliderLength` 为滑块长度，单位为像素（60–240，默认 `100`）。修改会立即生效，Orbit Sync 带来的修改也一样。
- **命令：** **加宽正文**、**收窄正文**（每次 5 级）和 **恢复默认正文宽度**。
- Orbit Diagrams 会自动让图表适应新的宽度：它会监测每篇笔记正文栏的宽度。

灵感来自 MugishoMp 的 [Editor Width Slider](https://github.com/MugishoMp/obsidian-editor-width-slider)（MIT）；为本套件重新编写。已经带有 Editor Width Slider 的 `editor-width` 属性的笔记，会按上述刻度保持自己的宽度。

## 本地提醒

可启用 [Orbit Notify](../orbit-notify/README.zh-CN.md) 适配器，以同一提醒服务提供 macOS／Windows 原生横幅、右侧栏通知页和**稍后提醒**；其待办列表在本机记录已读状态，并为每条提醒提供完成它的操作。Notify 还以只读方式读取仓库的 Git 历史，连同发送者通知其他成员所做的与你有关的事；这项功能正常时，对应的提及提醒不会再弹出第二个横幅。同步记录在本地评估，可见性由系统权限／专注设置控制。Notify 对每个身份首次静默建立历史基线，之后持久保存本机去重回执。其横幅偏好与 Identity 状态提示偏好分开。启用 Notify 后，**查看我的提醒**和状态计数会打开 Notify 的通知页。`reminders.open` 接受当前提醒 ID，重新检查有效性后打开评论讨论串、主题或页面；评论提及行额外提供已知 `sender` 与 `commentId`。不会将观察者当作未知 Markdown 编辑者。

Identity 管理套件共用的 **ReminderService**。运行 **Orbit Identity: 查看我的提醒**（Show my reminders），或激活 **提醒：…**（Reminders: …）状态计数，打开本地收件箱**我的提醒**。这个计数是备用显示：Orbit Notify 运行时它隐藏，改为显示 Notify 的 **待办 …** 计数，因此状态栏不会同时出现两个计数。每项提供**打开条目**（Open item）和**标为已读**（Acknowledge）。回执（已显示和已读）属于你的账号而不是设备：它们保存在[账号状态（英文）](../orbit-collab-core/CONTRACT.md) `Agent/collaboration/accounts/<login>/identity--<device>.json` 中（键为 `reminder.shown:<id>` 和 `reminder.ack:<id>`，不含内容），所以在一台设备上标为已读后，Git 同步到该文件时，同一登录名的每台设备都会归档这条提醒。仍然有效的提醒，其回执会在过期前自动续期。本版本首次启动时，每台设备把旧的 `reminders.json` 回执（不超过 90 天）一次性复制到自己的账号文件，旧文件保持原样；旧文件无法读取时会报告并保留，提醒照常工作。没有设备 ID（本地存储不可用）时，回执仍像以前一样保存在 `reminders.json`。任务和决策提醒（包括任务或决策上的评论提及）分别通过看板和 Decisions 打开，Agent 页面提醒直接打开该页面。文档／选区评论提醒需要 [Orbit Comments](../orbit-comments/README.zh-CN.md) 才能导航。`reminders.open` 请求则在启用 Orbit Comments 时直接展开评论提及所在的讨论串，否则打开其任务或决策。**不自动弹出提醒 Notice**。`remindersEnabled` 偏好默认为 `true`，控制新条目状态提示及其本地 `shown` 回执记录，不影响收件箱可用性、待处理计数或共享任务／决策状态。明确操作的错误／验证 Notice 仍作为独立反馈保留。

| 本地已有且面向当前操作者的项目 | 提醒行为 |
| --- | --- |
| 有效的已指派任务或显式提及／请求 | 指派、提及或决策请求提醒；不自动接受为任务。 |
| 已指派但没有截止日期的任务 | **截止日期待确认**（Deadline needs confirmation）；不猜测或写入日期。 |
| 三天内（包括今天）到期或已逾期的已指派任务 | **即将到期**／**已逾期**（Due soon／Overdue）；条件仍满足时，每个本地日历日生成新的提醒键。 |
| 已指派、未归档且带 `status: review` 的整篇文档 | **文档待审阅**（Document review pending），即使执行状态已完成／已取消仍提醒；编辑审阅与执行状态分开。归档记录被排除。 |
| 决策参与 | 提醒依据每台设备计算出的投票状态；截止时间到达时不会写入任何内容。投票截止前，对本人有资格且尚无有效未撤回选票的成员提醒投票；选票受修改影响（在问题、选项、模式或“其他”设置最近一次修改前投出，或新定义不再接受）的投票人会被提醒重新查看并投票；草稿提醒所有者处理。在决策格式 2 下，截止时无人投票或投票人数不足的投票每顺延一次 3 天，都会把新的截止时间告诉[拍板成员](#团队设置与决策格式-2)（未指定时为所有者）。投票截止后，平票等待拍板时提醒拍板成员；格式 2 开启之前，无人投票或投票人数不足的投票也会提醒拍板成员；所有者和有资格的成员收到“投票已截止，点击查看结果”，提醒中从不写出结果。[审阅决策](#agent-页面审阅)不产生这些提醒：页面自身的审阅提醒就是这次审阅唯一的待办。处于审阅中的页面通过 `orbit_review_decision` 关联的决策，以及标题以 `审阅：` 开头、选项恰好为 `approve` 和 `revise` 的决策，都算作审阅决策，因此已通过的页面和扫描范围外页面的审阅决策同样不提醒。不推断投票、结束或结果。 |
| 他人在未删除、无冲突的任务／决策／文档评论中提及操作者，包括选区主题 | 根据显式登录名、无歧义别名或全员提及（`@all`）生成评论提及提醒。文档／选区主题要求 Orbit Comments 的评论服务提供已验证、当前允许的原文绑定，且根评论未解决、无冲突；缺少服务／绑定时不生成这些提醒。不推断原文重新关联或编辑。 |
| 允许访问、未归档且处于审阅中的 Agent 页面（[状态](#agent-页面审阅)） | `orbit_reviewers` 中列出的审阅人在页面待审阅时收到 **Agent 页面等你审阅**（Agent page waits for your review），每轮修改完成后收到一次 **页面已修改，等你复审**（Revised page waits for your re-review）；页面作者在要求修改期间收到 **审阅人要求修改你的页面**（Changes were requested on your page）。**打开条目**打开该页面。审阅进入下一步后对应提醒消失；同一页面不再另显示**文档待审阅**。 |

提醒由本地索引／协作日志数据计算，在其来源变化时（协作记录、工作区、操作者、团队设置、成员、扫描范围、审阅页面）重新计算；另有一个定时器在行随时间变化的下一个时刻（本地午夜、投票截止或计票宽限期结束）唤醒，至少每 15 分钟复查一次，以便电脑睡眠后赶上；Obsidian 空闲时不再每分钟重新计算。本机收件箱仅面向**当前 Git 操作者**；其他成员只有在共享数据同步到其设备、且运行 Obsidian／Identity 后，才能看到自己的提醒。冲突记录不作为提醒依据；存在阻止操作的设置／工作区／协作日志诊断时，收件箱仍可打开，但显示问题而不是猜测提醒。操作者／扫描范围失效及诊断错误会立即清空并重新渲染已打开的收件箱，避免保留旧操作者内容。

JSON 请求 **`reminders.list`** 和 **`reminders.ack`** 访问同一个收件箱。列表 `kind` 为 `task`、`decision`、`document` 或 `page`；文档／选区评论提及使用 `document`，Agent 页面审阅使用 `page`，整篇文档任务／审阅提醒仍使用 `task`。每行还带有 `category`（例如 `assignment`、`comment-mention`、`page-review`、`page-rereview`、`page-revise`、`decision-tie`、`decision-unanswered` 或 `decision-edited`），审阅行还带有 `review`（状态）和 `round`（轮次）。提醒 ID 按对象保持稳定：每项任务指派、文档审阅、投票、草稿和评论提及各一个，审阅页面按页面、状态和轮次各一个，平票或无人回应的投票按决策和截止时间各一个，受修改影响的选票按决策和修改各一个，因此状态、截止日期或共同负责人变化不会再次触发提醒；只有即将到期、已逾期及到期决策提醒每日更新。已转为任务或已被决策关联的提及／请求、已归档的决策和审阅决策，不再单独产生提醒。本次升级一次性改变了提醒 ID，因此升级前已确认的条目可能再出现一次。已展示／已确认回执仅存于 **`<config>/plugins/orbit-identity/reminders.json`**，不写入共享历史。`shown` 记录新条目状态提示，不证明收件箱条目已读。确认只在本机消除该版本提醒，不接受工作、不完成任务、不投票、不解决编辑审阅，也不证明他人收到了提醒。每日截止提醒或记录变化可产生新条目。请将回执排除在 Git／同步之外；重置回执可能让提醒重新出现。**不提供推送、邮件或离线远程投递，尚未验证多设备投递／验收。**

## 自动运行的生命周期

从 0.1.0-dev.19 起，文档生命周期会自己检查，不需要任何人手动启动扫描或修补记录（见 [CONTRACT](../orbit-collab-core/CONTRACT.md#document-references-and-lifecycle-operations)，英文）。

- **何时运行。** 凡是可能新增、去掉或移动链接的变化（新建、编辑、改名或删除，生命周期操作，Orbit Sync 的拉取）都会请求一次检查。检查要等设备空闲（5 秒内没有键盘、指针或滚轮输入，也没有正在进行的操作）才开始，而且不会同时运行两次。完整追踪全部引用的检查在启动 30 秒后、一次拉取了 50 个或更多文件后，以及每 6 小时运行一次。
- **自动修复什么。** 只修复派生的、可以撤销的内容：库所声明的登记表中，各行跟随记录在案的移动指向文件的新位置，每行列出的笔记按发生变化的页面里的链接重新读取。凡是会移动或删除他人内容、或需要人来选择的事，都会成为一条附带一步处理操作的发现（`lifecycle.settle`、`lifecycle.retry`）；过期的归档批次只报告，不删除。
- **登记表。** 由团队设置 `Tools/obsidian/registries.json` 声明，例如 `{"version": 1, "archive": {"retentionDays": 30}, "registries": [{"id": "attachments", "path": "Attachments/清单.json", "format": "teamhub-attachments"}]}`。Orbit 写出的清单与 TeamHub 的 `attachments` 命令逐字节一致，所以通过生命周期归档、恢复、改名或删除之后，该命令的检查照样通过。没有这个文件时，一切照旧。
- **哪台设备执行。** 维护者自己执行的生命周期操作会在同一次操作中更新登记表。后台修复只在一台维护者设备上运行，每台设备选出的都是同一台（版本最高者，其次设备 ID 最小者）；其他设备只做检查，并报告有待处理的修复。一台设备最后一次出现的时间，取它的设备记录和诊断记录最后一行中较晚的那个；被选出的设备两天没有出现时，由下一台维护者设备接替。
- **成员看到什么。** 有需要人工处理的发现时，被选出的设备每天最多给维护者发一条通知，列出每类发现、数量和处理方法；附件文件夹和登记表文件夹以外、没有被引用的文件只记在健康记录里，不算待处理事项。**重建缓存并清理**的“文档生命周期”部分显示最近一次检查的结果。每个自动操作都连同撤销方法写入日志，每台设备一个文件，位于存储的 `log/lifecycle/<YYYY-MM>/<device>.actions.jsonl`。
- **Agent** 读取 `lifecycle.health`（`refresh: true` 立即重新检查）和 `lifecycle.log`（`since`、`limit`、`device`）。

## Agent 页面审阅

Agent 撰写、等待审阅的页面在 front matter 中带有 `origin: agent` 和 `orbit_reviewers: [<login>]`（从 0.1.0-dev.17 起，迁移之后为 `Author: [agent]` 和 `Reviewer: [<login>]`，状态保存在审阅决策中，并体现为提示框的颜色和钩子 `> [!<类型>|orbit-review-<决策 ID>]`）。Identity 的审阅服务把页面的审阅状态保存在审阅决策和正文首行的横幅 `> [!danger] Agent 撰写 · …` 中，横幅颜色随状态变化，人和 Agent 读到的是同一个信号；下表的 front matter 一列只适用于 0.1.0-dev.17 迁移尚未处理的页面。横幅和决策中的文字固定为中文，与界面语言无关。

| 状态 | 0.1.0-dev.17 迁移之前的 front matter | “Agent 撰写 · ”之后的横幅文字 | 下一步 |
| --- | --- | --- | --- |
| 待审阅 | `status: review` | `待 {reviewers} 审阅` | 审阅人：**通过**或**需修改**。 |
| 需修改 | `status: review`、`orbit_review: changes-requested` | `{reviewer} 要求修改` | 页面作者及任何有权编辑该页面的人：**已修改**。审阅人仍可直接通过。 |
| 已修改·待复审 | `status: review`、`orbit_review: revised`、下一轮的 `orbit_review_round` | `已修改，待 {reviewers} 复审` | 审阅人：**通过**或**需修改**。 |
| 已通过 | 移除 `status`，`orbit_review: approved` | `{reviewer} 已审阅通过` | 审阅人可**重新审阅**，开始新的一轮。 |

- 页面的审阅决策名为“审阅：{标题}”，选项为“通过”和“需修改”，只有审阅人可以投票，其 ID 记录在横幅的钩子中（迁移之前记录在 `orbit_review_decision` 中）；决策投票中时，每次审阅意见都是审阅人在其中的一张选票。它不提醒投票，因为页面自身的审阅提醒就是这次审阅唯一的待办（见[本地提醒](#本地提醒)）。请求审阅时（`review.request`，或 Notify 针对该页面的 `notify.review`）或第一次给出审阅意见时创建该决策；审阅决策被删除或归档后，会换成一项新的决策。
- `api.reviews`（版本 1；Identity 卸载期间为 `null`）提供 `list()`（扫描范围内所有审阅页面，最近变化在前，包括已通过的页面）、`get(path)`、`transition(path, to, {expected})`、`timeline(path)`、`ensureDecision(path)`，以及从 0.1.0-dev.6 起的 `request(path)`（请求审阅：确保审阅决策存在，并让已通过的页面回到“待审阅”、进入新的一轮；页面的审阅人和所有可以编辑该页面的人都可以使用）。从 0.1.0-dev.6 起，各行还带有 `requester` 和 `waiting`。请把界面上显示的状态作为 `expected` 传入：页面在此期间已变化时，操作会被拒绝并提示“审阅状态刚刚变化。请重新查看页面后再选择。”每一步依次更新决策和横幅（迁移尚未处理的页面还会更新 front matter），并触发 `orbit-reviews:changed`。
- `timeline(path)` 汇集页面最近 80 次 Git 提交（带 `Assisted-by` 标记的提交表示有 Agent 协助）、每次提交留下的审阅状态、审阅决策的各个步骤、每次审阅意见以及页面上的文档评论。Git 只读不写。Board、Decisions 和 Notify 把它绘制为[审阅轨迹](../orbit-board/README.zh-CN.md#审阅)。
- Agent 使用 `review.list`、`review.timeline`、`review.request`，并在改完“需修改”的页面后使用 `review.revised`。从 0.1.0-dev.6 起，Agent 修改已通过的页面后再次使用 `review.request`：页面回到“待审阅”并进入新的一轮。Agent 从不通过审阅或要求修改。

确切规则见 [CONTRACT.md（英文）](../orbit-collab-core/CONTRACT.md#agent-page-reviews)。审阅是协作信号，不是访问控制：任何能写入仓库的人都可以编辑 front matter。

## 团队设置与决策格式 2

直接修改决策、把决策关联到任务／页面／其他决策，以及对他人发起的平票投票拍板，产生的是**决策格式 2** 的数据，此前的版本会拒绝这些数据。当前版本始终能读取它们；只有团队维护者在每位成员都运行能读取格式 2 的版本后把团队切换到格式 2，才会写入。

- **团队设置**保存在 `Agent/collaboration/team.json`，例如 `{"schema": 1, "tieBreaker": "yhyfhgs", "decisionFormat": 1}`。Identity 每次刷新时读取该文件。文件缺失时不指定拍板成员（平票由各决策的所有者自己决定），使用格式 1；但如果本设备此前读到过指定了拍板成员的有效文件，则沿用该拍板成员并使用格式 1，同时显示为状态问题，直到文件恢复。文件无效时（包括 Git 冲突导致合并到一半，或路径指向仓库之外）使用格式 1，并沿用本设备上一次读到的有效拍板成员，同时显示为状态问题，但绝不阻止协作日志。`api.team()` 返回 `{tieBreaker, decisionFormat, decisionFormatBy, decisionFormatAt, changedBy, changedAt}`。
- **切换格式。** `api.setTeam({tieBreaker?, decisionFormat?, force?})` 以及 JSON 请求 `team.get`（设置、`problem` 和就绪情况）和 `team.set`（字段相同）读写该文件。文件指定了拍板成员时，只有该成员可以修改它；未指定时任何人都可以修改，第一次指定的拍板成员此后负责把关。文件缺失期间，本设备上一次读到的有效拍板成员同样负责把关，其写入的文件仍以其为拍板成员。每次写入都会记录修改人和修改时间。切换到格式 2 时会记录开启人和开启时间，之后不能撤回；只要还有成员没有准备好的设备，切换就会被拒绝，除非显式传入 `force: true`；Orbit 还不知道有哪些成员或协作日志有问题时，无论如何都会被拒绝。切换之前，写入格式 2 数据会被拒绝并提示“团队尚未开启决策编辑。”。
- **设备就绪。** 布局就绪后，每台设备只在记录缺失或版本变化时，把自己运行的版本写入 `Agent/collaboration/devices/<login>--<device>.json`。设备 ID 是随机生成的，保存在 Obsidian 对该仓库的本地存储中，绝不写入 `data.json`、Git 或同步。`api.readiness()` 返回 `{ready, waiting, devices, members}`：已有设备能读取格式 2 的成员、仍在等待的成员、所有有效记录，以及每位成员的设备和各设备使用其版本记录的时间。无效记录会被忽略，并显示为状态问题。旧版本的设备从不写入就绪记录，因此切换前请让每位成员更新自己的每台设备。
- **拍板。** `api.tiebreak(id, choice)` 在单选投票截止时平票的情况下，记录拍板成员在并列最高的选项中的选择（格式 2）；此后每台设备都把它显示为该投票的结果，不会再写入其他内容。只有指定的拍板成员可以记录，未指定时为所有者。
- **设置页**中的**团队决策**分区（与全体成员共享，修改立即保存；Orbit Sync 的**团队设置**是另一份共享的 Obsidian 配置）显示**拍板成员**（用成员选择器选择，点 × 清除，清除后由每项投票的所有者拍板），并提醒更换拍板成员后，前一位拍板成员的拍板不再有效，需要由新的拍板成员重新拍板；以及**决策格式 2（修改与关联）**和**成员的 Orbit 版本**：每位成员显示为**已就绪**或**需要更新**，名字下方列出其每台能读取格式 2 的设备，附版本和“使用此版本记录”的时间。`team.json` 指定了拍板成员后，只有拍板成员可以修改这些设置；其他人看到“只有拍板成员 @{login} 可以修改团队设置。”，各项控件不可用。点击**开启**（Orbit 还不知道有哪些成员时不可用）后会先确认：所有成员都已就绪时，说明每位成员至少有一台设备运行能读取决策格式 2 的版本、其他仍使用旧版本的设备在更新前会停止同步共享日志，以及开启后无法关闭；仍有成员在等待时，列出他们的名字，并说明在他们更新之前，他们的 Orbit 会停止同步共享日志（显示错误，无法评论、投票或修改任务和决策），再点击**仍要开启**会再确认一次，点击**立即开启**才会带 `force` 开启。最后一步会列出所有成员，并需要你与每位成员确认后勾选：他们使用 Orbit 的每台设备都已运行新版本（“我已与每位成员确认：他们的每台设备都已运行新版本。”；旧版本的设备不会记录自己）。开启后，该分区只显示由谁、在何时开启。修改需要你的 GitHub 身份和有效的 `team.json`；结果和被拒绝的原因显示在分区下方。
- `orbit-team:changed` 在团队设置或某条就绪记录变化时触发。确切格式和兼容规则见 [CONTRACT.md（英文）](../orbit-collab-core/CONTRACT.md#team-settings-and-decision-format-2)。团队设置是协作设置，不是访问控制。

## 管理员

团队的维护者就是**管理员**（TeamHub 中为 `yhyfhgs`）：Orbit Sync 统一管理 Identity 设置时取它验证过的名单，否则取 `Tools/obsidian/sync.json`（或 `tools/…`） 的 `maintainers`，都没有则没有管理员。Orbit Sync 的团队设置或这个文件变化时，Identity 会重新读取名单。

- **管理员可以做什么。** 修改其他成员的任务、文档（包括用 `orbit_permission: owner` 或 `participants` 保护的笔记）及其权限和编辑者；解决或重新打开其他成员的评论讨论（但不改动他们的文字）；修改其他成员的决策；归档、恢复和删除其他成员的决策，并撤销任何人的删除。成员卡片、投票和表态仍只属于本人。和 Orbit 的其他权限一样，这是协作约定，不是访问控制。
- **等待 0.0.9。** 0.0.9 之前的版本读不了管理员对他人评论或决策（以及他人旧式日志任务的权限）的修改，所以这类修改要等每位成员都有一台设备用上 Orbit Collab 0.0.9 或更高版本，且最近 30 天内没有设备记录旧版本（保持更新的成员不会再次等待）。修改成员任务文档和其他笔记、归档和删除无需等待。
- **在哪里显示。** 成员卡片和资料页显示**管理员**标签。团队设置列出管理员，并在等待期间列出还需要更新的成员。
- **API。** `api.admins()`、`api.isAdmin(login)` 和 `api.adminReadiness()`（`{ready, waiting, devices}`）不会抛出错误；管理员名单变化时触发 `orbit-identity:changed`。请求 `team.get` 也会返回 `admins` 和 `adminReadiness`。详见 [CONTRACT.md](../orbit-collab-core/CONTRACT.md#admins-and-admin-events)。

## 文档评论服务

Identity 不再包含评论服务或任何评论界面。[Orbit Comments](../orbit-comments/README.zh-CN.md) 负责这两部分，并把其服务注册到 Identity 的服务槽位（`api.registerCommentsProvider`）；Identity 向它提供共享协作日志和工作区，并以 **`api.comments` v1** 供所有插件使用。要在套件中读写评论，请安装 Orbit Comments。未安装时，`api.comments` 为 `null`，`comment.*` 请求返回“请启用 Orbit Comments 以使用评论。”，任务和决策上的评论提醒改为打开对应的任务或决策，也不生成文档评论提醒。请安装当前匹配构建；Comments 为 **0.0.1**，Identity 为 **0.0.2**。文档、任务、提及／请求及决策回复共用协作日志中现有的 `comment` 记录，增加 `documentId`、根 `anchor` 和仅根可用的 `resolved`。既有事件字节不变；旧使用方须更新后才能读取新字段。

自动元数据索引纳入不含任务语法的普通 Markdown，使用**相同的已配置扫描范围及保护**。新范围覆盖安全仓库，绝不扩大既有明确范围。文档评论不添加 frontmatter／块锚点，也不向任意笔记投影评论；只有任务的评论会投影到该任务的成员任务文档中（见[受管理成员文件夹](#受管理成员文件夹)）。捕获检查已保存原文／编辑器哈希；追加前重查操作者／提供者、文件身份、扫描范围及明确的评论／主题／父评论版本。只有作者能编辑或删除评论，只有根作者能解决／重开或明确重新关联。单次**删除**是可**撤销**的软删除；仍有回复的已删除评论保留为“此评论已删除”占位。**永久删除**通过 Identity 的 `api.purge` 进行：不含内容的回执把评论连同其回复及这些评论的回应一起隐藏（删除文档讨论串的根评论会隐藏整个讨论串），事件仍留在仓库和 Git 中，`api.restore` 可以撤销。

范围将原文引用／上下文保存在共享事件中。编辑之后范围跟随其段落：先用记录的确切位置，否则用引文和上下文中明显最佳的匹配，否则标为脱离（无匹配）或有歧义（没有明显最佳）。运行期间绑定跟随允许重命名中的同一 TFile。重载后或在另一设备上，讨论串绑定到带其唯一既有 `orbit_document_id` 的页面，否则绑定到捕获路径上的页面，即使该页面此后已修改；页面内的范围按同样方式查找，并参考其他设备共享的锚点提示（[跟随文字（英文）](../orbit-collab-core/CONTRACT.md#following-the-text)）。本机未观察到的重命名可能需要本人明确重新关联，不改写原文。`api.comments.open(commentId)` 通过当前主题插件导航，`orbit-comments:changed` 通知派生锚点变化。完整方法、字段、JSON `comment.*` 请求和通知使用方详情见 [CONTRACT.md（英文）](../orbit-collab-core/CONTRACT.md#document-comments-and-consumer-api)。草稿只在视图内存中，关闭／重载即消失；排除或卸载不会擦除原文／引用历史。真实阅读／实时预览交互仍未经验证。

Comments 现提供 `react(id,value,options)` 和 `reactions(id)`，以及 JSON `comment.react`／`comment.reactions`。**Like 和 Dislike**（赞同／不赞同）为每个评论／成员使用唯一的本人 `reaction` 记录（`<comment UUID>--<login>`）；再次选择当前项即撤回为 `neutral`。要求独立的本人回应、评论、主题和原文版本。保留不可变历史，相同并发根选择收敛，不同值在本人明确解决前不计数，重复投影不增加计数。回应不编辑他人评论、不提交选票或确认通知，原文权限和排除仍生效。使用新的协作日志种类前须更新旧使用方。

讨论及输入框样式位于 Orbit Comments 的样式表中；Identity 的样式表保留头像、成员提及标签和全员提及标签、它自己的对话框、成员选择器以及共享的 Orbit UI 组件库。讨论直接在任务、提及、决策或讨论卡片下方内嵌展开，绝不使用弹窗或浮动面板；文档讨论以便签形式显示在正文旁的页边，放不下页边时显示在浮层中。输入框是 Obsidian 自身的 Markdown 编辑器，使用实时预览，公式、列表、代码和链接随输入即时渲染；Cmd／Ctrl+Enter 发送，Esc 关闭输入框并保留草稿。宿主未提供该编辑器时，改用文本框并在下方实时预览。已保存的评论使用原生 Obsidian Markdown／LaTeX 渲染，异步结果检查代次并清理 Component。头像、提及标签及作者／范围下划线使用同一成员颜色。可选 [Comments 界面](../orbit-comments/README.zh-CN.md#位置下划线与回应)注册宿主 CM6 选区／装饰，提供即时指针／键盘选区操作及建议快捷键 `Mod+Shift+M`；阅读映射不确定时安全拒绝。不意味着改写原文、扩大扫描范围或新安装。这些接口有离线 DOM／CM 夹具。2026-10-20 在隔离的 Obsidian 1.14.4 中检查了内嵌编辑器、带 **@所有人** 行的 `@` 选择列表，以及实时预览和阅读视图中的全员提及标签（见[验收记录（英文）](../../docs/orbit-upgrade-verification.md)）；输入法输入、其他主题和 Windows 仍需实机检查。

## 存储结构

从 Orbit Collab 0.0.6 起，共享记录可以使用两种结构之一。**结构 1** 把所有记录平铺在 `Agent/collaboration/` 中，与之前所有版本相同；下文列出的路径是结构 1 的路径。**结构 2** 位于仓库根目录的 `collaboration/`，按记录类别分组：`team/`（`team.json`、`scope.json`、`members.json`、`folders/`）、`records/`（`tasks/`、`tasks.base`、`decisions/`、`canvases/`、`releases/`）、`log/`（`events/<YYYY-MM>/`、`history/<YYYY-MM>/`、`packs/events/`、`packs/history/`、`purged/`、`flags/`）、`state/`（`accounts/`、`devices/`、`anchors/`、`index/`、`conflicts/`）和 `reports/`，每组都有一页简短的 README。事件和历史观察记录按其 UTC 月份存放。仓库中存在 `collaboration/store.json` 后即使用结构 2；每个插件都会读取该文件，并在它出现时立即切换。

- **设置。** Identity 设置的团队部分显示**存储结构**：当前结构、哪些成员已就绪（其最近 30 天内记录过的每台设备都运行 0.0.6 或更高版本的套件，读取设备记录；仍需更新的设备会单独列出），以及拍板成员可用的**迁移存储**。仍有成员未升级时，按钮会再次确认，**仍然迁移**会继续执行。智能体通过 `api.request` 使用 `store.status` 和 `store.migrate { force? }`。
- **迁移。** 只有拍板成员可以迁移存储，且协作日志有诊断问题时不会迁移。Identity 先暂停 Orbit Sync，确认每个文件都有去处，再逐个移动（Markdown、白板和 Bases 文件通过 Obsidian 移动，链接随之更新），从不覆盖（重名时保留两份并列出），保留有人写过或改过的 README 页面和 `tasks.base`（它们取代 Orbit 生成的页面；只有 Orbit 生成的根 README 会被删除），并把被移动笔记中不再能解析的相对链接改为指向目标的新位置（找不到任何目标的链接会在设置中列出），最后写入 `store.json`，删除已清空的 `Agent/collaboration/`（`Agent/` 为空时也删除），然后恢复同步，团队因此以一次提交收到迁移。中途停止的迁移会保持同步暂停，拍板成员再次迁移存储时继续完成。记录的字节保持不变。
- **旧版本。** 0.0.6 之前的版本只读取结构 1，因此请在所有成员升级后再迁移。旧版本仍写入 `Agent/collaboration/` 的文件由每台 0.0.6 设备整理：位置空闲的记录会移过去，内容相同的旧副本会删除，内容不同的副本保留原处并在状态栏提示；每台设备的状态（accounts、devices、anchors）保留较新的副本，派生文件以结构 2 的副本为准。Orbit 生成的 README 页面和 `tasks.base` 会删除；有人改过的页面会像记录一样移到新位置，并取代那里由 Orbit 生成的页面。中途停止的迁移总能完成：此时跳过诊断和就绪检查。

## 服务、存储与隐私

使用方每次操作都应重新获取 `app.plugins.plugins["orbit-identity"]?.api` 并要求 `version === 1`，不能跨重载缓存。它提供操作者／成员访问、协作日志操作、人员控件、工作区操作、审阅服务（`api.reviews`）、评论服务槽位及 JSON 请求。`purge(kind, id, {expectedHeads})` 用不含内容的回执让你自己的评论讨论串或决策从所有视图中隐藏，并返回被隐藏的 `kind/id` 键；`hidden(kind, id)` 指出隐藏某条记录的回执，`receipts()` 列出删除记录，`restore(receiptId)` 撤销你本人的删除。`archive(kind, id, {expectedHeads})` 和 `unarchive(kind, id)` 归档和恢复你自己的决策。没有任何 JSON 请求会删除内容：`journal.receipts` 列出删除记录（先载入已打包的删除记录，以便显示标签），`journal.restore` 撤销操作者本人的删除，只能应用户要求使用。已完结的历史记录存放在[历史记录包（英文）](../orbit-collab-core/CONTRACT.md#storage-tiers-and-capacity)中，需要时才载入：`isCold(kind, id)` 指出已打包、尚未载入的记录（此时 `get` 返回 `null`，并在后台载入），`coldTopics(spec)` 列出已打包的主题，只含索引信息、不含内容，`thaw(spec)` 在本次会话中载入它们，`capacity()` 报告活跃条目数及上限，`packedEvent(id, key, batch)` 返回某个事件在历史记录包中的副本，Git 动态据此跳过从历史记录包写回的文件。JSON 请求 `journal.capacity`、`journal.cold`、`journal.thaw` 和 `journal.compact`（立即执行一次打包）为 Agent 提供同样的功能。`deviceId()` 返回本设备的随机 ID（其就绪记录和账号状态文件使用的同一个 ID）；Identity 在 `onload` 一开始、任何等待之前就读取或创建它，所以只要 API 存在它就可用，并在本次会话中保持不变（只有本地存储无法保存时为 `null`）。`preferences()` 返回 `{language}`（`"zh-CN"` 或 `"en"`），其变化时在 `app.workspace` 上触发带同一对象的 `orbit-identity:preferences`。`team()`、`setTeam(patch)`、`readiness()` 和 `tiebreak(id, choice)` 用于[团队设置与决策格式 2](#团队设置与决策格式-2)，对应的 JSON 请求为 `team.get` 和 `team.set`。[CONTRACT.md（英文）](../orbit-collab-core/CONTRACT.md) 是协议参考；本地 Agent CLI 见[核心指南](../orbit-collab-core/README.zh-CN.md)。

公开的 `api.refresh({ identity: true })` 会转发选项，因此调用方可明确要求在刷新协作日志之外重新读取 Git 身份。

生成白板快照时，先查询当前任务／候选项 ID，再调用 `api.request({ operation: 'workspace.canvas', ids, title })`：`ids` 必须包含 **1–200 个查询所得的唯一 ID**，`title` 为可选字符串，默认 `Orbit tasks`，提供时须非空白且不超过 160 个字符。Board 也提供 `api.exportCanvas(ids, { title })`。每次导出返回新文件 `Agent/collaboration/canvases/<uuid>.canvas` 的 `{ path, count, snapshot: true }`，绝不覆盖已有白板，也不固定或写入源任务。原生文件卡片链接 Markdown／现有锚点；无锚点时显示整篇笔记，旧任务使用文字说明，已纳入项之间的依赖变为边。布局、说明文字和分组都是快照：移动／编辑说明卡片不会分配成员或改变状态；编辑关联文件使用原生 Markdown 与正常索引。看板的**更多操作**（⋯）菜单导出筛选后的任务或提及，不导出决策。查看须启用白板（Canvas）核心插件，不使用未公开的 Canvas API。参见 [Board 白板快照指南及官方格式参考](../orbit-board/README.zh-CN.md#白板快照)。

| 位置 | 内容 |
| --- | --- |
| `<config>/plugins/orbit-identity/data.json` | 仅本地偏好；没有操作者覆盖、凭据或成员标签。 |
| `<config>/plugins/orbit-identity/index/sources.cache.json` | 本设备对扫描范围内笔记的解析缓存（自 0.1.0-dev.12 起）：每篇笔记的标记、哈希、记录和文档快照，因此重启后立即显示上次的任务列表，只重新读取期间改过的笔记。其中包含扫描范围内笔记的摘录，与 `journal-cache/` 一样；最后一次变化 30 秒后（第一次变化后最多 10 分钟）以及卸载时写入，最大 16 MiB；其他构建或其他存储布局写下的文件会被忽略并替换；**重建缓存并清理** 会删除它。应留在本机。 |
| `<config>/plugins/orbit-identity/snapshots/moves-index.<device>.json` | 本设备从 Git 读取的文档移动和生命周期索引（自 0.1.0-dev.12 起），因此启动时只读取保存位置之后的提交；包含路径、登录名、提交邮箱、SHA 和时间；缺失、损坏或历史被改写时从 Git 重建，**重建缓存并清理** 会清除它。应留在本机。 |
| Obsidian 本地存储 `orbit-view-snapshot:orbit-identity:status` | 本设备上次确认的身份，在 Orbit 启动期间显示；从不写入 `data.json`、Git 或同步。0.1.0-dev.12 之前的构建把本地创建跟踪路径保存在 `creation-baseline.json` 中；之后的构建既不读取也不写入它。 |
| `<config>/plugins/orbit-identity/reminders.json` | 本机的已展示／已确认提醒回执，不是共享投递回执或任务状态。 |
| Obsidian 本地存储 `orbit-identity-device` | 本设备的随机 ID，用作就绪记录的名称；绝不写入 `data.json`、Git 或同步。 |
| Obsidian 本地存储 `orbit-identity-team` | 本设备上一次从 `team.json` 读到的有效拍板成员，在该文件缺失或无效期间使用；绝不写入 `data.json`、Git 或同步。 |
| `Agent/collaboration/events/` | 不可变协作日志事件：成员自行加入／标签、旧任务、评论、本人回应、视图、决策和选票。只有打包流程会在历史记录包写入并读回核对之后移除事件文件；删除只是隐藏记录。 |
| `Agent/collaboration/packs/` | 已完结的协作日志主题的不可变历史记录包（正文和索引）：已结束或草稿状态的决策、已解决的文档讨论串和删除记录，在完结 180 天后（删除记录 30 天后）打包；任务的讨论串从不移动。启动时只读取索引；需要某些记录时才读取正文。对已打包主题的写入（编辑、回复、投票、回应或删除）会先把该主题的事件写回松散文件，让它对所有版本重新成为活跃主题。旧版本不读取此文件夹。 |
| `Agent/collaboration/purged/` | 不含内容的删除回执：记录谁在何时删除了哪些记录，从不包含其文字。请保留：回执隐藏这些记录，以及尚未同步的设备晚到的副本；恢复时移除回执。 |
| `Agent/collaboration/flags/` | 不含内容的记录标记：`archived` 让一项决策保持只读并单独列出，直到其所有者取消归档；`tiebreak`（决策格式 2）记录拍板成员对平票投票的选择。 |
| `Agent/collaboration/team.json` | 团队设置：拍板成员和决策格式，以及格式 2 的开启人和开启时间、最近一次的修改人和修改时间。由 `setTeam`／`team.set` 写入；文件指定了拍板成员时只有该成员可以写入（未指定时任何人都可以）。 |
| `Agent/collaboration/devices/` | 每台成员设备一条就绪记录（`<login>--<device>.json`：登录名、设备 ID、版本、决策格式、时间），记录缺失或版本变化时写入。 |
| `Agent/collaboration/index/`、`members.json` | 派生的源文件快照与可选名册快照；不是权威作者信息或历史。 |
| `Agent/collaboration/history/` | 仅追加的操作／观察记录，可能包含源文本。外部观察使用 `observedBy` 和 `actor: null`，不伪造作者。各设备超过 30 天的记录会移入 `history/packs/`（正文和索引），见[历史记录协议（英文）](../orbit-collab-core/CONTRACT.md#index-snapshots-and-observation-history)。 |
| `团队/成员与分工/<alias> (@<login>)/` | 作为权威来源的 `任务与待办.md`，包含状态标题下的受管理任务块及其评论投影，以及 `个人看板.md`。 |
| `团队/进展汇报/周报/<alias> (@<login>)/`、`Agent/collaboration/member-folders/` | 受管理周报文件夹及受保护的文件夹所有权／重命名记录。 |
| `Agent/collaboration/tasks/`、`decisions/`、`tasks.base` | 早期逐任务笔记、决策引用笔记及笔记级 Bases 定义；不再是新任务的权威位置。 |
| `Agent/collaboration/canvases/` | 新建的 JSON Canvas 白板快照，含原文链接、说明文字、分组及已纳入项之间的依赖边。 |
| `Agent/collaboration/settings.json` | 共享扫描范围／名册设置。 |
| `.orbit-collab/events/` | 旧事件继续可读，并逐字节镜像到新的事件目录。原件保留；相同 UUID 的相同事件去重。 |

修改原生任务前检查**完整文档哈希**，只改已审阅的原文。写入还在 `Vault.process` 回调内重新检查实际 `TFile`、路径／当前路径查找结果、当前扫描范围和捕获的操作者；移动、被替换或新被排除的原文不能沿用先前写入检查的结果。重复的未固定 ID 不会与已固定的同类项冲突，包括该项移动或文字改变的情况。把提及转为任务之前，以及写入持久任务／提及评论或决策链接（不包括独立文档评论）之前，先固定持久 ID，因此主动协作可能添加块锚点或整篇文档的 `orbit_document_id`，但不会把原文转换成任务笔记。协作日志字段按因果关系合并；不同并发值须显式解决。损坏、旧副本不一致、缺失父事件及 Git 冲突标记会阻止写入；不得删除原件来隐藏诊断。索引可重建，历史仅追加，不是可丢弃缓存。

任务／决策的 `permission`（`team`、`participants`、`owner`，即**团队可编辑**、**仅参与者**、**仅所有者**）及明确 `editors` 表示**本地编辑保护，不是仓库 ACL**。笔记在 frontmatter 中以 `orbit_priority`、`orbit_permission`、`orbit_editors` 记录同样的策略；选择 `participants` 时，负责人及列出的编辑者可以编辑。缺少这些可选字段的记录和笔记保持 `team` 行为。只有所有者可修改权限或编辑者列表，因此没有 `orbit_owner` 的笔记无法限制编辑。向 `Author` 添加贡献者采用更严格的默认值：没有 `orbit_permission` 时，只有所有者可以添加。无论策略如何，决策的生命周期和定义（决策格式 2 之前不可变，之后可直接修改）仍仅由所有者控制。这些控件不限制直接访问仓库文件或 Git。

本地偏好、解析缓存、文档移动索引、提醒回执、工作区布局和备份应排除在外部同步之外。共享 JSON／Markdown 包含登录名、标签、笔记／任务文字及旧版本；即使只是观察所得的源快照，也可能暴露扫描范围内的内容。白板快照还保留说明文字、人员、原文路径和依赖；后续编辑原文或排除设置不会擦除已有导出。请在扫描**之前**排除敏感路径。删除你自己的评论或决策时，`Agent/collaboration/purged/` 中不含内容的回执会把它隐藏；其事件及文字仍保留在仓库（之后移入历史记录包）、Git 历史、备份以及尚未同步的设备中。卸载不会擦除任何内容。不提供模型调用、遥测、网络头像／身份查询、Git 提交／拉取／推送或实时在线状态。五秒协作日志轮询不是传输；任何五秒 Obsidian Git 间隔都在 Orbit 之外另行配置，不由这些插件管理。Git 身份是可编辑的本地元数据，不是认证；不声称完整复现 Linear／Notion。

## 开发与验证

在源码仓库根目录执行：

```sh
node Obsidian/orbit-collab-core/build.mjs --check
node --test Obsidian/orbit-collab-core/test/*.test.cjs Obsidian/orbit-identity/test/*.test.cjs
node --test scripts/release-policy.test.mjs
```

这些是离线验证入口，不表示本次升级已经通过。请对集成源码运行检查；回归仍在补充，不承诺固定测试数量。离线结果不是宿主验收或发布批准。参见[核心验证与发布限制](../orbit-collab-core/README.zh-CN.md#验证与发布状态)。2026-10-20 的隔离宿主检查覆盖了成员与全员提及标签，以及带 `@` 补全的内嵌评论编辑器（见[验收记录（英文）](../../docs/orbit-upgrade-verification.md)）；该检查早于 2026-10-21 对话框、成员选择器和设置的改版，之后的检查见该记录。其他宿主 UI 交互、原生 Properties 渲染、输入法输入、白板／Tasks／Bases 交互、提醒收件箱／状态计数／提示行为及跨设备同步／投递仍**未经验证**。仅语法级 LSP 输出不等于类型检查或宿主验收。使用可丢弃夹具，不使用私有记录或付费模型调用。

## 刷新反馈

Identity 不为例行或后台事件弹出通知。后台刷新、文件夹重命名及任务评论投影的问题保留在状态栏和 Identity 诊断中，直到恢复；协作日志的容量提醒（达到 50,000 条活跃条目的 60%、达到上限，或松散文件超过 100,000 个）、打包失败、协作日志的提示（跳过的历史记录包文件、超过 1,000 或 5,000 次更改的条目、被 Git 忽略的历史记录包）、无法读取的任务历史记录文件（已跳过并保留）、任务历史记录打包失败、本设备无法保存的任务历史（Orbit 会自动重试）、失败的启动步骤（`workspace-start`、`member-join`，在下一次正常刷新时重试），以及已启用却没有加载的 Orbit Split View（此时新笔记不会自动加上属性）也是如此。成功的操作（刷新、别名、偏好、新建笔记）在原处显示结果，不弹出通知；已打开对话框的错误显示在对话框内，讨论保存错误显示在草稿旁。只有明确操作找不到可显示错误的已打开对话框时才弹出通知，例如 Identity 尚未就绪时打开提醒。外部 Git 插件的通知须单独设置。

## 卸载

1. 保留所需的内存草稿，禁用 Identity，然后关闭 Obsidian。使用它的插件会进入只读／不可用状态。
2. 只移除 `<config>/plugins/orbit-identity/`；链接安装只移除链接。需要保留本地偏好及提醒回执时先备份；移除回执可能使提醒在重装后重新出现。
3. 除非另行授权删除共享历史，否则保留笔记、`Agent/collaboration/` 与旧 `.orbit-collab/events/`。署名仍是普通 Markdown；卸载不修改 Git 配置，也不清除历史副本。

## 许可证

[MIT](../../LICENSE) © Orbit Labs。变更见[更新日志](CHANGELOG.zh-CN.md)。
