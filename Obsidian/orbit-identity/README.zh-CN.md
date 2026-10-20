# Orbit Identity

[English](README.md) | 简体中文

为桌面版 Obsidian 中的 Orbit 协作提供本地 GitHub 署名、共享成员名册，以及日志／Markdown 服务。**0.0.2 尚未发布。请同时更新 Orbit Identity、Orbit Board、Orbit Decisions、Orbit Comments 和 Orbit Notify。** 这是署名约定，不是身份认证或角色系统。

## 功能

- 读取笔记库所在 Git 仓库的有效 `user.email`。只有 GitHub noreply 邮箱能确定操作者，不回退到手动登录名或显示名称。
- 自动以当前操作者的登录名为初始别名登记本人。**启用 Identity 且身份有效时，可能写入共享记录。** 点击状态栏中的名字或运行 **Edit my alias** 即可修改别名：别名是队友看到并用于 @ 提及的名字，旧别名仍解析到你的登录名。
- 可选读取共享名册来源，但不分配角色，也不把其他人登记成已自行加入。
- 每位成员显示为本地生成的圆形标识，内容为别名的第一个汉字、前两个单词的首字母，或单个单词别名的前两个字母（FHGS → FH），并使用稳定的成员颜色；所有 Orbit 插件中的头像、提及标签和评论下划线共用该颜色。在实时预览、源码模式和阅读视图中高亮成员 @ 提及；实时预览显示别名，点击提及可打开该成员的 Board。`@all`、`@所有人` 和 `@everyone` 提及所有成员，显示为一个强调色的 `@所有人`／`@All` 标签。成员选择器和 `@` 补全匹配别名、登录名及旧别名。无歧义成员别名解析为稳定登录名；重名／歧义别名不会选中人员。不获取远程头像。
- 套件界面（包括错误信息）默认简体中文，提供设备本地的英文切换。受保护地创建名为 `<alias> (@<login>)` 的成员／周报文件夹，内含个人看板和任务文档。保存新别名后自动重命名本人的受管理文件夹并更新链接；需要等待时，状态栏显示文件夹待重命名，Orbit 会自动重试。
- 依据捕获的 `Vault.create` 创建意图，为符合条件的新人工笔记添加日期、规范的 `Author` 贡献者及独立的 `orbit_owner`，不添加人员标签。显式人工创建命令使用相同规则；Agent `document.create` 默认使用 `Author: []`。不从外部文件系统导入、Git 检出或已有文档推断作者。
- 通过 **Set document priority and permission**（命令面板、文件菜单和编辑器菜单）为允许访问的笔记设置优先级和编辑权限。当前笔记的优先级以彩色标记显示在状态栏。
- 为当前操作者提供设备本地的提醒收件箱、常驻状态计数及新条目状态提示，不自动弹出提醒 Notice；启用 Orbit Notify 后，收件箱在 Notify 中打开。共享数据须通过外部同步到达本设备；提醒不是远程投递。
- 提供由 [Orbit Comments](../orbit-comments/README.zh-CN.md) 填充的评论服务槽位。Identity 本身不包含评论服务或评论界面。
- 例行或后台事件不弹出通知：问题保留在状态栏和诊断中，已打开对话框的错误显示在对话框内。
- 提供 API v1、确定性的监控文件夹扫描器、派生索引和仅追加历史。日志每 **5 秒**及窗口聚焦时刷新；聚焦时还会重新读取 Git 身份。刷新请求共享同一个正在执行的操作。

## 要求与安装

- **Obsidian 桌面版 1.5.0+**、作为 Git 仓库根目录的本地文件系统笔记库，以及 Obsidian 进程可调用的 Git。不支持移动端；没有身份时不能写入协作数据。
- 构建和离线检查需要 **Node.js 22.19+**，无需下载包或安装 npm 运行时依赖。宿主 API 由 Obsidian 提供，只有安装脚本需要 Bash。
- 使用完整仓库与匹配版本的插件构建产物，不能单独安装 `src/plugin.js`。可选 Tasks／Bases 集成见 [Orbit Board](../orbit-board/README.zh-CN.md)。

从仓库根目录构建协作插件，然后将 Identity 安装到获得授权的可丢弃测试笔记库：

```sh
node Obsidian/orbit-collab-core/build.mjs
cd Obsidian/orbit-identity
bash install.sh /absolute/path/to/test-vault
```

替换文件前禁用已安装的插件，或退出 Obsidian。自定义配置目录必须**已经存在**：

```sh
bash install.sh /absolute/path/to/test-vault .custom-obsidian
```

安装脚本先检查现有笔记库／配置目录和普通构建文件，再仅将 `main.js`、`manifest.json`、`styles.css` 复制到 `<config>/plugins/orbit-identity/`。它保留 `data.json` 及其他文件，拒绝符号链接形式的配置／插件目录或发布文件；不构建、不启用插件、不修改 Git／同步设置，也不触碰笔记或历史。复制三个文件不是原子升级。

手动安装同样将这三个文件放入 `<vault>/<config>/plugins/orbit-identity/`。保留本地配置及安装链接；使用稳定副本，不要依赖会切换分支的工作区。在 **Settings → Community plugins（设置 → 第三方插件）** 中先启用 **Orbit Identity**，再启用 Board／Decisions。不要仅为验证源码修改而安装到个人配置。

## 快速开始与命令

1. 在 GitHub 邮箱设置中找到自己的 noreply 地址，并自行在笔记库仓库中配置，例如：

   ```sh
   git config --local user.email "123456+your-login@users.noreply.github.com"
   ```

   插件不会执行这条配置命令。支持 `login@users.noreply.github.com` 和 `123456+login@users.noreply.github.com`，不支持普通邮箱作为身份。
2. 运行 **Orbit Identity: Refresh Git identity and collaboration records**。状态标签显示 `Orbit · <你的别名>`（文件夹重命名等待期间附带 **Folders pending**）、**Set up identity** 或 **Needs attention**。点击或按 Enter／空格：一切正常时打开本人成员卡片并聚焦别名输入框（Enter 保存；中文输入法尚未完成组字时不会提交），否则打开诊断概览。启动／聚焦时，身份有效且本人卡片缺失会自动登记；这不是成员资格审批或访问控制。
3. 使用笔记前先检查排除设置。通过 Board 的 **Configure watched folders** 控件选择扫描范围；Identity 的本地排除设置是额外的安全边界。
4. 使用符合条件的原生新建笔记操作、**Create attributed Markdown note** 或 Agent 的 `document.create` 操作。不要用署名功能推断历史作者。

| `Orbit Identity` 下的命令 | 行为 |
| --- | --- |
| `Open identity and collaboration status` | 当前操作者、成员卡片、配置及日志诊断。 |
| `Refresh Git identity and collaboration records` | 重读 Git 身份并刷新事件；不修改 Git，不发起网络请求。 |
| `Edit my alias` | 打开本人成员卡片并聚焦别名输入框。保存后重命名受管理文件夹；解决别名冲突须单独确认。 |
| `Create attributed Markdown note` | 在允许的现有文件夹中创建不重名的 Markdown 笔记，以人工创建者填写 `Author` 和 `orbit_owner`。 |
| `Show my reminders` | 打开当前操作者的本地收件箱；打开相关项或在本设备确认提醒。启用 Orbit Notify 后改为打开 Notify 的收件箱。 |
| `Set document priority and permission` | 针对当前笔记：有编辑权限的人可设置优先级，只有创建者（`orbit_owner`）可设置权限和编辑者。文件菜单和编辑器菜单中也提供 **Set priority and permission**。 |

## 人员与笔记署名

本地操作者始终来自 Git，而不是选中的成员或名册条目。**`Author` 是规范的 GitHub 贡献者列表**，例如 `Author: [alice, bob]`。**Add document author** 和 Agent `document.author` 追加选中的已登记成员，不替换已有贡献者；重复添加同一贡献者不会产生重复项。这是明确、记入历史的编辑，不是切换操作者。

**`orbit_owner` 表示独立、明确的所有权**（中文界面称所有者为“创建者”）。列入 `Author` 绝不授予所有权或修改权限策略的资格。旧标量 `orbit_author` 仅在 `Author` 缺失时作为读取兼容回退；还须缺少 `orbit_owner` 才提供旧所有权。显式 **`Author: []`** 表示没有署名贡献者，阻止自动用操作者署名，也不会回退到 `orbit_author`。已有的小写 `author`／`authors` 同样阻止自动署名，但不是规范贡献者字段。不进行批量作者迁移。

别名是显示标签，不是新账号或作者证明。提及解析保留标题／列表上下文，接受 `@login`、唯一 `@alias` 及 `@{alias with spaces}`，并忽略受保护的字面量语法；名称有歧义时须明确选择。人员控件显示首字母及别名／登录名提示。Properties 装饰在需要时回退到标题栏；它不是有保证的原生自定义属性 API。Markdown `@` 补全（在笔记中，以及使用 Obsidian 嵌入式编辑器的 Orbit 评论输入框中）优先列出前缀匹配，插入普通文本 `@Alias` 或 `@{alias with spaces}`；在隐藏、私有或已归档的笔记里，以及所属笔记属于这些情况的输入框中，不会触发。回退的文本框输入框没有补全。

`@all`、`@All`、`@所有人`、`@everyone` 和 `@{all}` 提及所有成员，因此别名 `All`、`所有人` 和 `Everyone` 被保留，只有作为成员本人的登录名时例外。选择列表中的 **@所有人** 行（英文界面为 **@All**，附提示“通知所有成员”）插入 `@all`。只输入 `@` 或输入完整的词（如 `@all`、`@所有人`）时，该行排在最前；输入不完整的词（如 `@al`）时，名字以此开头的成员排在前面，因此按 Enter 不会误发全员提及。全员提及显示为一个强调色标签，点击后打开你自己的看板视图。只有能解析为成员的文字或全员提及才会高亮。实时预览中，光标位于别名标签上时显示原始文字；源码模式中按 Cmd／Ctrl 点击可打开该成员。点击提及会打开该成员的 Board；Board 不可用时打开只读成员卡片，其中提供其个人任务链接。

自动署名默认开启，但必须同时满足：

- Identity 在运行期间捕获了新的 `Vault.create` 调用，而不只是文件系统 `create` 事件或文件打开事件。
- Markdown 路径允许访问，且 Git 确认它**未被跟踪**。Git 索引锁会延迟检查；无法确认来源时不会选择备用作者。
- 笔记没有已有的 `Author`、`author`、`orbit_author` 或 `authors` 属性（包括显式空值），并且存在有效的本地操作者。

创建意图绑定**实际创建的 `TFile` 和创建时捕获的操作者**，而不只是路径。只有同一文件对象重命名到允许路径时才转移意图，删除或替换文件时清除。署名前操作者仍须匹配。外部导入复用路径时，不能继承旧文件的创建意图或署名。

符合条件的新人工笔记会获得 `Author: [<actor>]`、缺失的明确 `orbit_owner`，以及缺失的本地日历 `added`／`updated` 日期。**不添加 `people/<login>` 标签。** 已有标签和元数据不能作为推断所有权的依据。**不会普遍监听外部创建来署名，也不会在启动时补填。** Git 检出、外部导入、离线创建及已有文档不会被重新署名为当前观察者。使用 `Vault.create` 的本地插件／导入器会被视为本地创建者，应保留原件及原作者。捕获 API 调用表示本地创建意图，不是人工创作的证明；Agent 应使用 **`document.create`** 作为可靠、明确的创建入口，而不是在外部写文件后期待补填署名。该 API 默认使用 **`Author: []`**，而不是操作者登录名：操作者只是审计 actor，不是推断出的贡献者或所有者。作者未知就保持未知。

显式创建命令在创建时即包含署名，例如：

```yaml
---
added: 2026-10-18
updated: 2026-10-18
Author: [your-login]
orbit_owner: your-login
---
```

日期取本地创建日，不使用示例中的固定日期。目标已存在会报错，而不是请求覆盖；该命令不创建文件夹。如果创建后打开失败，错误会说明笔记已经存在。

Agent `document.create` 接受 `content` 中的 frontmatter，保留明确的规范贡献者（包括 `[]`）及所有权，添加缺失日期，并将缺省 `origin` 设为 `agent`。不会把操作者设为作者或所有者。传入的旧 `orbit_author` 只有在规范字段缺失、允许兼容回退时才规范化为相应字段。`document.author` **只追加，绝不替换**；引入 `Author` 时保留有依据的旧所有者。工作流 `document.update` 保留 `Author`（包括 `[]`）；操作者只作审计记录，不追加为贡献者。显式追加贡献者使用 `document.author`。Agent 请求字段及受保护的 `document.update` 行为见 [CONTRACT.md（英文）](../orbit-collab-core/CONTRACT.md)。

整篇笔记作为执行任务须显式设置 **`orbit_kind: document-task`**。负责人、执行状态、截止日期和决策链接分别存于 `orbit_assignees`、`orbit_status`、`orbit_due`、`orbit_decision`，与贡献者及所有权分开。更新保留正文和编辑审阅标记 `status: review`；审阅标记或决策链接均不会推断完成状态或结论。参阅 [Board 文档任务](../orbit-board/README.zh-CN.md#文档任务)。

## 受管理成员文件夹

身份有效时，Identity 在启动及刷新身份时自动创建 `团队/成员与分工/<alias> (@<login>)/` 和 `团队/进展汇报/周报/<alias> (@<login>)/`，无需手动操作。成员文件夹包含生成的 `个人看板.md`，链接到该成员的 Board 任务面板（`obsidian://orbit-board?…&member=<login>&panel=tasks`）以及该成员的任务文档 `任务与待办.md`；任务文档在文件夹就绪后立即创建，而不是等到第一个任务。两者都是 Orbit 管理的看板数据（`orbit_kind: personal-board`／`personal-tasks`、`Author: []`、一行中性的“由 Orbit 自动维护”提示），不是 Agent 撰写的正文，因此新笔记署名不会改动它们。不会读取或恢复归档副本，缺失的文件直接新建。若共享范围、本地排除或 Obsidian“已排除的文件”覆盖了它们，状态栏会指出要移除的规则，而不是静默失败；规则移除后，下一次刷新就会创建它们。新的 Board／Agent 任务是该文档中的任务块，每个状态一个标题：四个主要状态（待处理、进行中、待验收、已完成）及辅助的待规划／已取消。在 Board 上更改任务状态时，任务块会移到相应标题下。

每个任务下方有一行易读信息，显示父任务、负责人、优先级、截止日期，以及返回来源文档和标题的链接。任务的评论随后列在 `评论：` 下，格式为 `@login · YYYY-MM-DD HH:mm：内容`，按时间排序，回复缩进，已删除的评论不列出。这些生成的标签始终为中文，时间使用团队时间（UTC+08:00），因此每台设备写入的字节相同。Identity 在日志刷新时更新有变化的评论列表；更新失败会保留在状态栏并自动重试，绝不弹出通知；评论列表被手动修改后停止更新，直到审阅。切换界面语言不改变这些笔记库数据路径。早期 `Agent/collaboration/tasks/<uuid>.md` 笔记及旧日志任务仍可读取，不进行整体迁移或作者补填。

别名更新使用 **`app.fileManager.renameFile`**，而不是文件系统移动，让 Obsidian 更新内部链接。重命名要求启用 Obsidian 的**自动更新内部链接**选项、链接索引就绪、可证明受管理所有权、来源／目标路径安全且允许访问、当前操作者正确，并检查同名冲突（含大小写／Unicode 等价）。打开的笔记不会阻止重命名：未保存的 Markdown 编辑器会先保存，随后自动继续重命名。私有或已排除的笔记绝不读取；只有当链接笔记的显式 `orbit_permission` 不允许你编辑时，才会阻止重命名。即使重命名需要等待，别名也会保存成功：状态栏显示 **Folders pending**，Orbit 自动重试（15 秒后开始，间隔逐渐拉长，最长每 5 分钟一次）。通过同步传来的别名变化也按同样方式处理。持久性障碍（如无法证明所有权、目标已存在或受保护路径）会拒绝修改别名并说明原因。不会只因名称匹配就接管或覆盖手写文件夹。只有成员本人可在修改自身别名后重命名受管理文件夹。请保留 `Agent/collaboration/member-folders/` 所有权映射及文件夹标记；部分完成的操作不是原子事务，重试前须审阅。

## 本地偏好与共享范围

套件默认使用**简体中文**，可在 Identity 本地语言偏好中选择 **English**；已保存内容、登录名、协议值和数据路径保持不变。如果已打开对话框仍显示旧语言，请重新打开。下文英文控件名对应英文模式。

本地偏好仅在 **Settings → Orbit Identity** 中点击 **Save preferences** 后生效：

| `data.json` 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `language` | `"zh-CN"` | 本设备的套件界面语言；`"en"` 表示英文。 |
| `autoAttributeNewNotes` | `true` | 开启上述受来源条件限制的新笔记署名。 |
| `remindersEnabled` | `true` | 开启新条目状态提示及其本地 `shown` 回执记录，不是自动弹窗。关闭后收件箱及待处理计数仍可用，不禁用确认操作，也不改变共享状态。 |
| `enableFolderAttribution` | `false` | 在允许的文件夹菜单中添加 **New attributed Markdown note**；仍需确认。 |
| `defaultFolder` | `""` | 显式命令使用的现有文件夹；空值表示笔记库根目录。 |
| `excludedFolders` | `[]` | 额外的笔记库相对文件夹前缀，不区分大小写地阻止访问。 |

绝对路径、路径穿越、隐藏路径段、无效／控制字符及非 Markdown 目标会被拒绝。任意深度的 `private`、`archive`、`archives`、`archived`、`私有`、`私人`、`归档` 文件夹名都受保护，不区分大小写。物理路径检查还防止通过别名访问受保护的来源文件夹或越出笔记库根目录。Obsidian 忽略 API 可用时，也遵守其排除设置。请把自定义敏感文件夹加入本地排除；本地排除设置无效时停止扫描／文件操作，不会静默扩大范围。**归档内容对所有 Orbit 插件都视为不存在**：含 `Archive` 路径段或被 Obsidian“已排除的文件”覆盖的路径（例如 TeamHub 的 `Archive/`）不会被扫描、补全、评论、讨论或提醒；来源移入其中时，其记录立即移出索引。这项保护是内置的，不要把 `Archive` 加入排除列表。

共享扫描设置保存在 **`Agent/collaboration/settings.json`**，而不是 `data.json`。**新范围包含整个笔记库中安全的 Markdown**；已有显式配置保持不变。以下默认值只在不存在设置文件时使用：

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

无效的共享范围在设置修复并成功重新验证前持续阻止操作。重复扫描／刷新不会清除故障，也不会静默回退到更宽的默认范围；设置文件被移除时应恢复并审阅，而不能利用其缺失绕过范围限制。

监控／排除文件夹使用笔记库相对路径，不使用通配符；空包含前缀表示整个安全笔记库。受管理成员任务文档及 `Agent/collaboration/tasks/` 中的早期任务笔记独立于监控文件夹被纳入，但仍遵守受保护路径及 Identity／Obsidian 排除设置。其他协作存储不作为任务输入扫描。上限固定为 5,000 篇笔记、每个源文件 1 MiB。扫描通过确定性规则识别 Markdown 复选框、提及和请求标记，**不是模型／AI 推理**。候选项不会自动变成任务。显式提升会在作为权威来源的成员文档中创建独立任务，**绝不改写提及来源**。结构化标题／列表和无歧义别名只提供上下文，不推断义务。

如需共享名册，将 `rosterSource` 设置为允许的 Markdown 路径，例如 `People/Roster.md`。只读取**表格第一列中用反引号括起的有效 GitHub 登录名**，例如 ``| `example-login` | ... |``。其他列，包括角色，全部忽略。它生成名册建议与派生的 `members.json`，**不会**代替这些登录名写入自行加入事件。未配置来源时关闭此功能；配置的来源无效、缺失或冲突时报告诊断，不会猜测成员。

## 本地提醒

可启用 [Orbit Notify](../orbit-notify/README.zh-CN.md) 适配器，以同一提醒服务提供 macOS／Windows 原生横幅、右侧栏收件箱和延后。Notify 还以只读方式读取笔记库的 Git 历史，连同发送者通知其他成员所做的与你有关的事；这项功能正常时，对应的提及提醒不会再弹出第二个横幅。同步记录在本地评估，可见性由系统权限／专注设置控制。Notify 对每个身份首次静默建立历史基线，之后持久保存设备本地去重回执。其横幅偏好与 Identity 状态提示偏好分开。启用 Notify 后，**Show my reminders** 和状态计数会打开 Notify 的收件箱。`reminders.open` 接受当前提醒 ID，重新检查有效性后打开评论线程、主题或页面；评论提及行额外提供已知 `sender` 与 `commentId`。不会将观察者当作未知 Markdown 编辑者。

Identity 管理套件共用的 **ReminderService**。运行 **Orbit Identity: Show my reminders**，或激活常驻 **Orbit reminders: …** 状态计数，打开本地收件箱。每项提供 **Open item** 和 **Acknowledge on this device**。任务和决策提醒分别通过 Board 和 Decisions 打开，Agent 页面提醒直接打开该页面。文档／选区评论提醒需要 [Orbit Comments](../orbit-comments/README.zh-CN.md) 才能导航；未启用时，任务和决策上的评论提醒改为打开对应的任务或决策。**不自动弹出提醒 Notice**。`remindersEnabled` 偏好默认为 `true`，控制新条目状态提示及其本地 `shown` 回执记录，不影响收件箱可用性、待处理计数或共享任务／决策状态。明确操作的错误／验证 Notice 仍作为独立反馈保留。

| 本地已有且面向当前操作者的项目 | 提醒行为 |
| --- | --- |
| 有效的已指派任务或显式提及／请求 | 指派、提及或决策请求提醒；不自动接受为任务。 |
| 已指派但没有截止日期的任务 | **Deadline needs confirmation**；不猜测或写入日期。 |
| 三天内（包括今天）到期或已逾期的已指派任务 | **Due soon**／**Overdue**；条件仍满足时，每个本地日历日生成新的提醒键。 |
| 已指派、未归档且带 `status: review` 的整篇文档 | **Document review pending**，即使执行状态已完成／已取消仍提醒；编辑审阅与执行状态分开。归档记录被排除。 |
| 决策参与 | 对开放且本人有资格、尚无有效未撤回选票的决策提醒投票；草案提醒创建者采取行动，到期的开放决策提醒创建者审阅。不推断投票、关闭或结果。 |
| 他人在未删除、无冲突的任务／决策／文档评论中提及操作者，包括选区主题 | 根据显式登录名、无歧义别名或全员提及（`@all`）生成评论提及提醒。文档／选区主题要求 Orbit Comments 的评论服务提供已验证、当前允许的来源绑定，且根评论未解决、无冲突；缺少服务／绑定时不生成这些提醒。不推断来源重新关联或编辑。 |
| 允许访问、未归档，且带 `origin: agent`、`status: review` 及列出操作者的 `orbit_reviewers` 的页面 | **Agent page waits for your review**（Agent 页面等待你审阅）；**Open item** 打开该页面。有人移除 `status: review` 后消失；同一页面不再另显示 **Document review pending**。 |

提醒在协作变化、带 `orbit_reviewers` 的页面 front matter 变化及每分钟定时器触发时，根据本地索引／日志数据重新计算。本设备收件箱仅面向**当前 Git 操作者**；其他成员只有在共享数据同步到其设备、且运行 Obsidian／Identity 后，才能看到自己的提醒。冲突记录不作为提醒依据；存在阻止操作的设置／工作区／日志诊断时，收件箱仍可打开，但显示问题而不是猜测提醒。操作者／范围失效及诊断错误会立即清空并重新渲染已打开的收件箱，避免保留旧操作者内容。

JSON 请求 **`reminders.list`** 和 **`reminders.ack`** 访问同一个收件箱。列表 `kind` 为 `task`、`decision`、`document` 或 `page`；文档／选区评论提及使用 `document`，Agent 页面审阅使用 `page`，整篇文档任务／审阅提醒仍使用 `task`。每行还带有 `category`（例如 `assignment`、`comment-mention` 或 `page-review`）。提醒 ID 按对象保持稳定：每项任务指派、文档审阅、投票、草案、评论提及和审阅页面各一个，因此状态、截止日期或共同负责人变化不会再次触发提醒；只有即将到期、已逾期及到期决策提醒每日更新。本次升级一次性改变了提醒 ID，因此升级前已确认的条目可能再出现一次。已展示／已确认回执仅存于 **`<config>/plugins/orbit-identity/reminders.json`**，不写入共享历史。`shown` 记录新条目状态提示，不证明收件箱条目已读。确认只在本设备消除该版本提醒，不接受工作、不完成任务、不投票、不解决编辑审阅，也不证明他人收到了提醒。每日截止提醒或记录变化可产生新条目。请将回执排除在 Git／同步之外；重置回执可能让提醒重新出现。**不提供推送、邮件或离线远程投递，尚未验证多设备投递／验收。**

## 文档评论服务

Identity 不再包含评论服务或任何评论界面。[Orbit Comments](../orbit-comments/README.zh-CN.md) 负责这两部分，并把其服务注册到 Identity 的服务槽位（`api.registerCommentsProvider`）；Identity 向它提供共享日志和工作区，并以 **`api.comments` v1** 供所有插件使用。要在套件中读写评论，请安装 Orbit Comments。未安装时，`api.comments` 为 `null`，`comment.*` 请求返回“请启用 Orbit Comments 以使用评论。”，任务和决策上的评论提醒改为打开对应的任务或决策，也不生成文档评论提醒。请安装当前匹配构建；Comments 从未发布 **0.0.1** 开始，Identity 保持未发布 **0.0.2**。文档、任务、提及／请求及决策回复共用现有 `comment` 日志，增加 `documentId`、根 `anchor` 和仅根可用的 `resolved`。既有事件字节不变；旧使用方须更新后才能读取新字段。

自动元数据索引纳入不含任务语法的普通 Markdown，使用**相同的已配置范围及保护**。新范围覆盖安全笔记库，绝不扩大既有明确范围。文档评论不添加 frontmatter／块锚点，也不向任意笔记投影评论；只有任务的评论会投影到该任务的成员任务文档中（见[受管理成员文件夹](#受管理成员文件夹)）。捕获检查已保存来源／编辑器哈希；追加前重查操作者／提供者、文件身份、范围及明确的评论／主题／父评论版本。只有作者能编辑／删除评论，只有根作者能解决／重开或明确重新关联。

范围将来源引用／上下文保存在共享事件中。上下文改变／缺失则脱离，重复匹配有歧义。运行期间绑定跟随允许重命名中的同一 TFile。重载后或在另一设备上，讨论绑定到带其唯一既有 `orbit_document_id` 的页面，否则绑定到捕获路径上的页面，即使该页面此后已修改；范围仍须有唯一、完全相同的引用及上下文。本设备未观察到的重命名可能需要本人明确重新关联，不做模糊匹配或来源改写。`api.comments.open(commentId)` 通过当前主题插件导航，`orbit-comments:changed` 通知派生锚点变化。完整方法、字段、JSON `comment.*` 请求和通知使用方详情见 [CONTRACT.md（英文）](../orbit-collab-core/CONTRACT.md#document-comments-and-consumer-api)。草稿只在视图内存中，关闭／重载即消失；排除或卸载不会擦除来源／引用历史。真实侧栏／阅读／实时预览交互仍未经验证。

Comments 现提供 `react(id,value,options)` 和 `reactions(id)`，以及 JSON `comment.react`／`comment.reactions`。**Like 和 Dislike**（赞同／不赞同）为每个评论／成员使用唯一的本人 `reaction` 记录（`<comment UUID>--<login>`）；再次选择当前项即撤回为 `neutral`。要求独立的本人回应、评论、主题和来源版本。保留不可变历史，相同并发根选择收敛，不同值在本人明确解决前不计数，重复投影不增加计数。回应不编辑他人评论、不提交选票或确认通知，来源权限和排除仍生效。使用新日志种类前须更新旧使用方。

讨论及输入框样式位于 Orbit Comments 的样式表中；Identity 的样式表保留成员提及标签和全员提及标签的样式。讨论直接在任务、提及、决策或 Posts 卡片下方内嵌展开，绝不使用弹窗或浮动面板；文档讨论以便签形式显示在正文旁的页边，并在 Comments 侧栏中内嵌显示。输入框是 Obsidian 自身的 Markdown 编辑器，使用实时预览，公式、列表、代码和链接随输入即时渲染；Cmd／Ctrl+Enter 发布，Esc 收起。宿主未提供该编辑器时，改用文本框并在下方实时预览。已保存的评论使用原生 Obsidian Markdown／LaTeX 渲染，异步结果检查代次并清理 Component。头像、提及标签及作者／范围下划线使用同一成员颜色。可选 [Comments 界面](../orbit-comments/README.zh-CN.md#位置下划线与回应)注册宿主 CM6 选区／装饰，提供即时指针／键盘选区操作及建议快捷键 `Mod+Shift+M`；阅读映射不确定时安全拒绝。不意味着来源改写、扩大范围或新安装。这些接口有离线 DOM／CM 夹具。2026-10-20 在隔离的 Obsidian 1.14.4 中检查了内嵌编辑器、带 **@所有人** 行的 `@` 选择列表，以及实时预览和阅读视图中的全员提及标签（见[验收记录（英文）](../../docs/orbit-upgrade-verification.md)）；输入法输入、其他主题和 Windows 仍需实机检查。

## 服务、存储与隐私

使用方每次操作都应重新获取 `app.plugins.plugins["orbit-identity"]?.api` 并要求 `version === 1`，不能跨重载缓存。它提供操作者／成员访问、日志操作、人员控件、工作区操作、评论服务槽位及 JSON 请求。[CONTRACT.md（英文）](../orbit-collab-core/CONTRACT.md) 是协议参考；本地 Agent CLI 见[核心指南](../orbit-collab-core/README.zh-CN.md)。

公开的 `api.refresh({ identity: true })` 会转发选项，因此调用方可明确要求在刷新日志之外重新读取 Git 身份。

生成 Canvas 快照时，先查询当前任务／候选项 ID，再调用 `api.request({ operation: 'workspace.canvas', ids, title })`：`ids` 必须包含 **1–200 个查询所得的唯一 ID**，`title` 为可选字符串，默认 `Orbit tasks`，提供时须非空白且不超过 160 个字符。Board 也提供 `api.exportCanvas(ids, { title })`。每次导出返回新文件 `Agent/collaboration/canvases/<uuid>.canvas` 的 `{ path, count, snapshot: true }`，绝不覆盖已有画布，也不固定或写入源任务。原生文件卡片链接 Markdown／现有锚点；无锚点时显示整篇笔记，旧任务使用文字说明，已纳入项之间的依赖变为边。布局、说明文字和分组都是快照：移动／编辑说明卡片不会分配成员或改变状态；编辑关联文件使用原生 Markdown 与正常索引。Board 页首导出筛选后的 Tasks 或 Mentions & requests，不导出 Decisions。查看须启用 Canvas 核心插件，不使用未公开的 Canvas API。参见 [Board Canvas 指南及官方格式参考](../orbit-board/README.zh-CN.md#canvas-快照)。

| 位置 | 内容 |
| --- | --- |
| `<config>/plugins/orbit-identity/data.json` | 仅本地偏好；没有操作者覆盖、凭据或成员标签。 |
| `<config>/plugins/orbit-identity/creation-baseline.json` | 本地创建跟踪路径，不是作者数据库；应留在本机。 |
| `<config>/plugins/orbit-identity/reminders.json` | 设备本地的已展示／已确认提醒回执，不是共享投递回执或任务状态。 |
| `Agent/collaboration/events/` | 不可变日志事件：成员自行加入／标签、旧任务、评论、本人回应、视图、决策和选票。 |
| `Agent/collaboration/index/`、`members.json` | 派生的源文件快照与可选名册快照；不是权威作者信息或历史。 |
| `Agent/collaboration/history/` | 仅追加的操作／观察记录，可能包含源文本。外部观察使用 `observedBy` 和 `actor: null`，不伪造作者。 |
| `团队/成员与分工/<alias> (@<login>)/` | 作为权威来源的 `任务与待办.md`，包含状态标题下的受管理任务块及其评论投影，以及 `个人看板.md`。 |
| `团队/进展汇报/周报/<alias> (@<login>)/`、`Agent/collaboration/member-folders/` | 受管理周报文件夹及受保护的文件夹所有权／重命名记录。 |
| `Agent/collaboration/tasks/`、`decisions/`、`tasks.base` | 早期逐任务笔记、决策引用笔记及笔记级 Bases 定义；不再是新任务的权威位置。 |
| `Agent/collaboration/canvases/` | 新建的 JSON Canvas 快照，含来源链接、说明文字、分组及已纳入项之间的依赖边。 |
| `Agent/collaboration/settings.json` | 共享扫描／名册范围。 |
| `.orbit-collab/events/` | 旧事件继续可读，并逐字节镜像到新的事件目录。原件保留；相同 UUID 的相同事件去重。 |

修改原生任务前检查**完整文档哈希**，只改已审阅的来源。写入还在 `Vault.process` 回调内重新检查实际 `TFile`、路径／当前路径查找结果、当前范围和捕获的操作者；移动、被替换或新被排除的来源不能沿用先前写入检查的结果。重复的未固定 ID 不会与已固定的同类项冲突，包括该项移动或文字改变的情况。持久任务／提及评论或决策链接（不包括独立文档评论）写入前先固定持久 ID，因此主动协作可能添加块锚点或整篇文档的 `orbit_document_id`，但不会把原文转换成任务笔记。日志字段按因果关系合并；不同并发值须显式解决。损坏、旧副本不一致、缺失父事件及 Git 冲突标记会阻止写入；不得删除原件来隐藏诊断。索引可重建，历史仅追加，不是可丢弃缓存。

任务／决策的 `permission`（`team`、`participants`、`owner`）及明确 `editors` 表示**本地编辑保护，不是仓库 ACL**。笔记在 frontmatter 中以 `orbit_priority`、`orbit_permission`、`orbit_editors` 记录同样的策略；选择 `participants` 时，负责人及列出的编辑者可以编辑。缺少这些可选字段的记录和笔记保持 `team` 行为。只有所有者可修改权限或编辑者列表，因此没有 `orbit_owner` 的笔记无法限制编辑。无论策略如何，决策生命周期及不可变定义仍仅由所有者控制。这些控件不限制直接笔记库／Git 访问。

本地偏好、创建基线、提醒回执、工作区布局和备份应排除在外部同步之外。共享 JSON／Markdown 包含登录名、标签、笔记／任务文字及旧版本；即使只是观察所得的源快照，也可能暴露被监控内容。Canvas 快照还保留说明文字、人员、来源路径和依赖；后续源编辑或排除设置不会擦除已有导出。请在扫描**之前**排除敏感路径。软删除或卸载不会擦除 Git／历史副本。不提供模型调用、遥测、网络头像／身份查询、Git 提交／拉取／推送或实时在线状态。五秒日志轮询不是传输；任何五秒 Obsidian Git 间隔都在 Orbit 之外另行配置，不由这些插件管理。Git 身份是可编辑的本地元数据，不是认证；不声称完整复现 Linear／Notion。

## 开发与验证

在仓库根目录执行：

```sh
node Obsidian/orbit-collab-core/build.mjs --check
node --test Obsidian/orbit-collab-core/test/*.test.cjs Obsidian/orbit-identity/test/*.test.cjs
node --test scripts/release-policy.test.mjs
```

这些是离线验证入口，不表示本次升级已经通过。请对集成源码运行检查；回归仍在补充，不承诺固定测试数量。离线结果不是宿主验收或发布批准。参见[核心验证与发布限制](../orbit-collab-core/README.zh-CN.md#验证与发布状态)。2026-10-20 的隔离宿主检查覆盖了成员与全员提及标签，以及带 `@` 补全的内嵌评论编辑器（见[验收记录（英文）](../../docs/orbit-upgrade-verification.md)）。其他宿主 UI 交互、原生 Properties 渲染、输入法输入、Canvas／Tasks／Bases 交互、提醒收件箱／状态计数／提示行为及跨设备同步／投递仍**未经验证**。仅语法级 LSP 输出不等于类型检查或宿主验收。使用可丢弃夹具，不使用私有记录或付费模型调用。

## 刷新反馈

Identity 不为例行或后台事件弹出通知。五秒刷新、文件夹重命名及任务评论投影的问题保留在状态栏和 Identity 诊断中，直到恢复。成功的操作（刷新、别名、偏好、新建笔记）在原处显示结果，不弹出通知；已打开对话框的错误显示在对话框内，讨论保存错误显示在草稿旁。只有明确操作找不到可显示错误的已打开对话框时才弹出通知，例如 Identity 尚未就绪时打开提醒。外部 Git 插件的通知须单独设置。

## 卸载

1. 保留所需的内存草稿，禁用 Identity，然后关闭 Obsidian。使用它的插件会进入只读／不可用状态。
2. 只移除 `<config>/plugins/orbit-identity/`；链接安装只移除链接。需要保留本地偏好及提醒回执时先备份；移除回执可能使提醒在重装后重新出现。
3. 除非另行授权删除共享历史，否则保留笔记、`Agent/collaboration/` 与旧 `.orbit-collab/events/`。署名仍是普通 Markdown；卸载不修改 Git 配置，也不清除历史副本。

## 许可证

[MIT](../../LICENSE) © Orbit Labs contributors。未发布的变化见[更新日志](CHANGELOG.zh-CN.md)。
