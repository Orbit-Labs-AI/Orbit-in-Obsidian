# Orbit Notify

[English](README.md) | 简体中文

为 Orbit 协作套件提供 macOS/Windows 原生系统通知横幅和右侧栏通知收件箱。Orbit Notify 读取笔记库的 Git 历史，告诉你其他成员做了哪些与你有关的事，并在同一收件箱中投递 Identity 的提醒和 Agent 审阅请求。**0.0.1，尚未发布。** 这是 [pi-notify](../../Pi/pi-notify/README.zh-CN.md) 的 Obsidian 适配器，复用其原生通知实现，不是额外的 Python 安装或 Shell 桥接。规则的设计说明见[通知设计（英文）](../../docs/orbit-notifications-design.md)，规范见 [CONTRACT.md（英文）](../orbit-collab-core/CONTRACT.md#notifications-and-git-activity)。

## 行为与要求

- **Obsidian 桌面版 1.5.0+**，macOS 或 Windows，宿主提供公开的 Web Notification API，且系统允许通知。不支持移动端，其他桌面平台尚未验证。
- 笔记库必须是至少有一次提交的 Git 仓库根目录（Identity 本已要求），且 Obsidian 能调用 Git。Obsidian Git 配置的 Git 程序为 `git` 或 `git.exe`（裸命令名，或笔记库之外的绝对路径）时，Notify 使用它，否则运行 `git`。
- 先启用匹配构建的 [Orbit Identity](../orbit-identity/README.zh-CN.md)。其 API v1 提供当前 GitHub noreply 接收人、成员名册和**提醒收件箱**。使用新协议时应一起更新 Identity、Board、Decisions 和 Comments；收件箱中的任务、决策和评论分别由这些插件打开。
- **来自 Git 的动态。** Git 带来其他成员的提交时（例如通过 Obsidian Git），Notify 对新提交只读取一次，并通知与你有关的事，每条都注明发送者：
  - 他人所写的某一行提到了你，或提到 `@all`、`@所有人`、`@everyone`；该行带有 `#decision` 等标签的决策请求；通过 `orbit_assignees` 分配给你的页面；
  - 提到你、回复你，或评论你写的内容、你作为作者或负责人（`Author` 或 `orbit_owner`）的页面、你的任务或你的决策的评论，以及你参与的讨论中的回复；
  - 替换或删除你写的内容，或修改你作为作者或负责人的页面的编辑。同一成员在一个批次中修改超过 20 个页面时，其编辑合并为一条“修改了 N 个页面，包括你的”；提及和分配仍是单独的条目；
  - 决策结果：负责人在你可以投票的决策上记录结论并关闭时通知你。

  你自己的提交绝不会通知你。修正已提到你的那一行中的错字、移动、剪切粘贴、重命名、只改标记以及移入归档的页面都不会产生动态。
- **提醒。** Identity 的提醒（指派、缺失截止日期、即将到期/已逾期、文档审阅、投票、草案、到期决策和评论提及）显示在**待处理**中。Git 动态正常时，提及和评论提及提醒不再单独弹出横幅，因为对应的动态条目已经连同发送者通知过同一事件。到期/逾期提醒每日更新；完成或取消任务后不再出现。系统不会自动完成任务或作出决策。
- **Agent 审阅请求。** Agent 会话可以请你审阅它完成的工作（见 [Agent 审阅请求](#agent-审阅请求)）；Agent 撰写、带 `origin: agent`、`status: review` 且 `orbit_reviewers` 列出你的页面会留在**待处理**中，直到有人移除 `status: review`。
- **横幅。** 每次刷新最多弹出一个标题为“Orbit”的**系统通知横幅**，内容为发送者和动作，例如“Bob 回复了你”；多条更新显示为“2 条新动态 · Bob 回复了你”。同一成员在合并时间窗（30 分钟，可调整）内对同一页面的后续更新并入先前的收件箱条目，不再弹出新横幅；评论讨论的合并时间为 5 分钟。点击单条横幅打开该条目，点击汇总横幅打开收件箱；操作前重新检查当前身份、提供方及条目是否仍然有效。macOS 通常在右上角显示横幅，Windows 使用原生通知区域。位置、可见性、声音、专注/勿扰和历史记录由操作系统控制。**不回退到居中弹窗**，不承诺一定送达。
- **首次使用与补发。** **每个本地身份首次启用**时，静默记录当前 Git 提交和现有提醒，避免历史通知洪泛；现有提醒仍可在收件箱查看。之后在 Obsidian 关闭期间到达的工作，会在重新打开后以一个汇总横幅通知。首次启用后（或 Git 历史被改写后）的 2 分钟内，提及提醒仍会弹出横幅，因此这段时间到达的变化可能产生两个横幅。必须运行 Obsidian 才能投递，这不是后台推送服务器。
- **发送者。** 发送者显示为别名，没有别名时显示 login。提交邮箱不是 GitHub noreply 地址时显示为**有人**（Someone），带 `origin: agent` 的页面的发送者显示为“<别名>（Agent）”。扫描设备的本人绝不会被显示为其他成员变更的发送者。

Git 只读不写。Notify 在笔记库仓库中只运行只读 Git 命令 `rev-parse`、`cat-file`、`merge-base`、`log`、`diff` 和 `blame`，绝不 fetch、pull、提交、检出或写入 `.git`。Git 缺失或出错时，收件箱显示“Git 动态不可用”及原因，读取按退避间隔重试，提醒（包括提及）仍会弹出横幅。不增加模型调用、AI 推断、遥测、在线通知服务、实时在线状态或身份认证。Git 身份仍是可编辑的署名信息，不是认证。文件传输由单独配置的 Git/同步工具负责。

## 构建与安装

开发需要 Node.js 22.19+ 和完整仓库，包括 pi-notify 的唯一共享实现。无需下载运行/构建依赖。在仓库根目录运行：

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/orbit-notify/install.sh /absolute/path/to/test-vault
```

先在获授权的临时 Vault 验收。替换文件前禁用插件或关闭 Obsidian。安装器要求已有 Vault 和 `.obsidian` 文件夹，拒绝符号链接源/目标，只复制 **main.js、manifest.json、styles.css**；保留其他文件，不启用插件、不更改同步设置或笔记。三个文件的复制不是原子事务，请保留经过检查的备份。可用第二个参数指定已有配置文件夹：

```sh
bash Obsidian/orbit-notify/install.sh /absolute/path/to/test-vault .custom-obsidian
```

手动安装也只把这三个文件放到 `<vault>/<config>/plugins/orbit-notify/`。使用稳定副本，不要链接到会切换分支的源码目录。先启用匹配的 Identity，再在社区插件中启用 Orbit Notify。主动执行 **Orbit Notify: 开启系统通知**（Enable system notifications）请求权限；若被拒绝，请检查 Obsidian 的系统通知设置。设置页面提供明确的**发送测试横幅**（Send a test banner）操作。安装成功或通知构造成功都不能证明横幅实际可见。

构建器从 `Pi/pi-notify/shared/notification.js` 逐字生成 `orbit-collab-core/native-notification.js`，并与 Git 读取器（`git-history.js`）和动态分类器（`activity.js`）一起打包进插件，不要手改此镜像。安装后的插件不依赖 Python 或源码仓库。

## 控件与默认值

界面跟随 Identity 的语言设置（默认简体中文）；下文使用中文界面名称，括号中为英文界面名称。

| 控件 | 行为 |
| --- | --- |
| 铃铛图标 / **打开通知收件箱**（Open notification inbox） | 打开右侧栏收件箱，不是居中弹窗。顶部显示你的身份、系统通知是否已允许（未允许时提供**开启系统通知**）、Git 动态状态、**刷新**，横幅发送失败时还有**重试失败的横幅**。 |
| **动态**（Activity） | 其他成员所做的与你有关的事，最新在前；显示 200 条，每个身份保留 500 条。每条显示未读圆点、发送者、动作、页面或记录的实时标题、时间，更新合并时显示 ×次数；Agent 请求另附其摘要。**打开条目**（Open item）跳到页面所在行、评论、决策或任务，并标为已读；**标为已读**（Mark read）和**全部标为已读**（Mark all read）清除圆点。 |
| **待处理**（To do） | 未确认的提醒和等你审阅的 Agent 页面，显示 200 条；确认已处理的条目后可看到更多。**打开条目** / **确认**（Acknowledge）分别打开当前条目、在本设备的 Identity 中确认；打开不会自动确认。**1 小时后提醒** / **明天提醒**（Remind in 1 hour / Remind tomorrow）在本地延后 1 小时 / 24 小时：条目仍显示，到时且 Obsidian 运行中只提醒一次，已确认或失效的条目不再提醒。 |
| **开启系统通知**（Enable system notifications） | 显式请求公开通知权限，然后重试此前失败的提交；不能绕过系统拒绝。 |
| **重试失败的横幅**（Retry failed banners） | 只重试失败的提交，不重播已提交或基线中的条目。 |
| **将全部动态标为已读**（Mark all activity read） | 命令，清除“动态”中的全部未读圆点。 |

设置（**Settings → Orbit Notify**）：

| 设置 | 默认值 | 行为 |
| --- | --- | --- |
| **系统通知横幅**（System notification banners） | 开启 | 关闭后仍保留收件箱和回执；新条目会等到重新开启横幅后再提示。 |
| **在横幅中显示标题**（Show titles in banners） | 关闭 | 在横幅中加入页面或记录标题。标题可能包含仅限团队的信息，并可能显示在锁屏上。关闭时横幅只显示发送者和动作。 |
| **通知我以下内容**（Notify me about）：**提及与分配**、**评论**、**编辑**、**决策结果**、**等待审阅的 Agent 页面**、**Agent 通知** | 全部开启 | 关闭的类型仍进入收件箱，只是不弹出横幅。其他提醒（指派、截止日期、文档审阅、投票、草案）没有开关。 |
| **合并时间窗（分钟）**（Fold window (minutes)） | 30 | 5–240。同一成员在此时间窗内对同一页面的后续更新并入先前的通知。评论讨论始终按五分钟合并。 |
| **请求系统通知权限**、**发送测试横幅** | — | 显式操作。测试成功只证明已提交，不证明横幅可见。 |
| Git 动态状态 | — | 上次运行时间、读取位置（提交的短 SHA），不可用时显示原因。 |

仓库 HEAD 变化（每 2 秒检查一次）、协作与评论事件（1 秒防抖）、窗口获得焦点、带 `orbit_reviewers` 的页面 front matter 变化时以及每 60 秒，Notify 都会刷新；**刷新**还会立即重试 Git。这些计时器不是 Git 同步。保留显式配置的扫描目录，以及私有、归档、隐藏目录、符号链接和本地排除规则：动态只读取 Identity 范围允许的页面，插件不会扩大范围。新套件配置默认扫描安全的全 Vault Markdown。共享 Vault 的每位成员需要通过获授权的同步收到匹配构建和协作数据，然后在本地启用自己的插件和 Git 身份。不要分发其他成员的启用列表、身份缓存或通知回执。

## Agent 审阅请求

Agent 会话可以通过本地 Agent 桥接（[`agent.mjs`](../orbit-collab-core/README.zh-CN.md#本地-agent-cli)）请操作者审阅已完成的工作；桥接把所有 `notify.*` 操作交给 Orbit Notify：

```json
{"operation":"notify.review","summary":"Drafted the Q4 plan; please review","paths":["Projects/Q4 plan.md"],"key":"session-63:q4-plan"}
```

`summary`（1–200 个字符）必填。`paths`（Identity 范围内已存在的 Markdown 页面）、`decisions` 和 `tasks`（已存在的 ID）各最多 20 项，`key`（最多 128 个字符，只能使用 `A–Z`、`a–z`、`0–9`、`.`、`_`、`:` 和 `-`）均可选；未知字段会报错。Notify 为当前身份记录一条“动态”，立即弹出其横幅，并返回 `{id, status}`：`submitted`、`folded`（已关闭 Agent 通知）、`duplicate`（相同 `key`，或无 `key` 时内容相同）、`disabled`（横幅已关闭）、`failed` 或 `pending`（已记录，下次刷新时投递）。`notify.list` 返回当前身份的“动态”和“待处理”条目及 Git 动态状态，不含标题或摘要。没有当前 Orbit 身份时，两者都会失败。完整字段见 [CONTRACT.md（英文）](../orbit-collab-core/CONTRACT.md#agent-querywrite-interface)。

Agent 为他人审阅撰写的页面，在 front matter 中带有 `origin: agent`、`status: review` 和 `orbit_reviewers: [<login>]`。它会出现在该成员的**待处理**中，直到有人移除 `status: review`。Notify 首次看到这类页面时等待 2 分钟：这段时间内针对该页面的 `notify.review` 负责唯一的横幅，页面提醒并入其中；没有请求时，页面提醒在 2 分钟结束时弹出横幅。之后才发送的请求会再弹出一个横幅，因为“任务完成”是另一个事件。

## API 与存储

每次操作重新获取 `app.plugins.plugins["orbit-notify"]?.api`，要求 `version === 1`：

```js
await api.open();
const rows = await api.query(); // 当前提醒条目（待处理）
await api.snooze(rows[0].id, 3600000); // 当前 ID；1 分钟至 30 天
await api.refresh();
const inbox = await api.request({ operation: "notify.list" });
```

Identity 的 request API 提供 `reminders.list`、`reminders.ack` 和 `reminders.open`。启用 Notify 后，Identity 的**查看我的提醒**（Show my reminders）和状态计数都会打开本收件箱。评论通过 Orbit Comments 的评论服务打开。确认记录仍位于 Identity 原有的 `<config>/plugins/orbit-identity/reminders.json`，本适配器不重复存储。

`<config>/plugins/orbit-notify/data.json` 保存 schema 2：偏好（`enabled: true`、`previews: false`、`foldMinutes: 30`、`threadFoldMinutes: 5` 及每种类型一个开关），以及每个身份的 SHA-256 回执（含本地时间、状态和延后截止时间）、合并时间、Git 读取位置（最后分析的提交）和最多 500 条收件箱条目。**必须保持设备本地，并从 Git/同步中排除。** 条目只保存类型、原因代码、login、路径、行号、记录 ID、提交 SHA、次数和时间；不保存笔记标题、笔记文字、评论文字、引用、原始邮箱、凭据、提示词或模型输出，唯一的文字是你自己的 Agent 为审阅请求写的摘要（最多 200 个字符）。从 schema 1 升级时保留回执，并静默记录当前提醒，因此升级本身不弹出横幅。本次升级一次性改变了提醒 ID，因此升级前已在 Identity 中确认的条目可能在**待处理**中再出现一次。共享日志/Markdown 和 Identity 收件箱继续保存其协作数据。系统通知中心可能保留可见通知；开启预览可能在锁屏暴露团队内部标题。卸载不会清除系统历史或共享记录。

Git 动态只读取 Identity 范围允许、且不在归档、隐藏、私有文件夹和 Orbit 存储中的页面，以及 `Agent/collaboration/events/` 中新增的事件文件。它通过 `git blame` 得知每个变更行的作者，绝不读取被跳过的路径。

原生提交**之前**先保存预留回执：两步之间崩溃可能丢失横幅，但收件箱仍保留条目。失败提交会显示错误，要求显式重试，而不是反复骚扰拒绝权限的系统。系统也可能在接受后异步报告错误，因此回执不是对方实际收到通知的证据，应检查保留的收件箱。延后只对当前设备有效，不是跨设备已读回执。设置损坏、提供方变化或协作诊断会停止投递，不会静默重置原文件。当前提醒和收件箱条目都不再需要的回执在 180 天后过期。所有身份合计保留 **20,000 条回执** 后停止写入，等待经过审查的迁移；不自动清理导致历史重播。重置回执只会建立新基线，不能恢复投递历史。

## 验证与限制

从仓库根目录执行：

```sh
node Obsidian/orbit-collab-core/build.mjs
npm --prefix Obsidian/orbit-notify run check
npm --prefix Obsidian/orbit-notify test
npm --prefix Pi/pi-notify test
node --test Obsidian/orbit-collab-core/test/*.test.cjs Obsidian/orbit-identity/test/*.test.cjs
```

离线检查覆盖接收人隔离、静默基线、重启/离线到达去重、批量合并、隐私默认值、权限/保存失败、延后、范围/冲突过滤、字面量/别名提及、日期边界、生成源码一致性和导航保护。双日志夹具传输不可变事件字节，**不是**真实 Git/Obsidian 同步测试。共享原生适配器测试模拟 macOS/Windows 宿主构造器，不证明系统横幅外观。Git 动态、条目合并、收件箱分区、页面审阅和 `notify.review` 没有专门的离线测试：2026-10-20 由一次性仓库中的临时脚本和隔离的 Obsidian 1.14.4 会话检查过（见[验收记录（英文）](../../docs/orbit-upgrade-verification.md)）。macOS/Windows 可见横幅、专注模式、Windows、真实双设备 Obsidian Git 同步及大型日志下的性能仍未验证。不会仅为测试使用私有/共享 Vault 或付费模型调用。

已知限制：只在合并提交中发生的变化（例如解决冲突）不会产生动态。blame 无法指出是谁删除了某一行，因此删除你所写内容的操作会归给删除该文件的成员，否则归给本批次中最后修改该页面的其他成员。你分配给自己的任务，仍会在你自己的设备上弹出分配横幅。

此未发布插件仍需独立发布策略登记/分组，才能发布；本地测试和文件复制不是发布批准。本指南不代表已发布到注册表/GitHub/npm，也不代表已部署到 TeamHub。

## 卸载

禁用 Orbit Notify，关闭 Obsidian，仅删除 `<config>/plugins/orbit-notify/`（链接安装只删除链接）。如需保留偏好/回执请先备份。其他 Orbit 插件及所有任务、评论、日志、历史文件保持不变。除非另行授权清理，Identity 收件箱和确认记录继续保留；**查看我的提醒**会重新打开 Identity 自己的提醒列表。移除此适配器会停止系统横幅和 Git 读取，但不会擦除 Git 副本或系统通知历史。

## 许可

[MIT](../../LICENSE) © 2026 Orbit Labs contributors。见 [CHANGELOG.zh-CN.md](CHANGELOG.zh-CN.md)。
