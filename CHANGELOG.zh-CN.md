---
added: 2026-12-29
updated: 2026-12-30
---

# 更新日志

[English](CHANGELOG.md) | 简体中文

本页按时间倒序记录 Orbit in Obsidian 的主要变化，格式遵循 [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)。版本号规则与发布流程见 [docs/releases.zh-CN.md](docs/releases.zh-CN.md)。

自 `0.1.0-dev.24` 起，Orbit in Obsidian 合并为单个插件（`orbit`）。此前各独立插件的更新日志保留原处，详见[早期版本线](#早期版本线)，不在此重复抄录。

## [Unreleased]

### 变更

- **安装程序接管**：统一安装程序现在会在旧团队版或个人版插件保持启用时安装并启用 `orbit`，逐字节保留所有旧插件文件夹、`data.json` 以及 `community-plugins.json` 中对应条目，并提示用户在 Obsidian 状态栏选择“切换”。在通过 Orbit Sync 共享插件列表的团队仓库中，安装程序保持共享列表不变并说明后续步骤。不受支持的个人版 0.0.1 旧存储仍会被拒绝；`main.js` 最后写入，中断后只会留下完整的旧程序或完整的新程序。

后续计划见[路线图](ROADMAP.zh-CN.md)。

## [0.1.0-dev.24] — 2026-12-30

这是内部开发版，仅供隔离测试。尝试导入或团队功能前，请先阅读[已知限制](docs/release-notes/0.1.0-dev.24.zh-CN.md#已知问题与尚未完成的内容)。

### 新增

- 14 个模块入口现在都有简短的首次进入操作引导，用不遮挡操作的浮动卡片逐步指向主要控件，弹窗、设置和依赖图也包括在内。可以在指南里重看或重置任一模块的引导，也可以在**通用 → 高级**中停用“首次进入时引导操作”。
- **单一统一插件**：以一个 `orbit` 插件（`Obsidian/orbit/`）取代原有的 10 个 `orbit-collab` 插件和 8 个 `orbit-personal` 插件，同一安装包同时支持个人仓库与团队仓库；个人仓库不显示同事相关控件。
- **内置 AlphainO Agent**：基于 `@earendil-works/pi-durable` 与 `@earendil-works/pi-ai` 重新编写。支持连接 10 家云端服务商的 API 密钥（Anthropic、OpenAI、Google、DeepSeek、Moonshot AI、MiniMax、xAI、OpenRouter、Groq 与 Mistral），仅存入本机钥匙串且不同步；同时支持本地或自建的 OpenAI 兼容模型服务（无论是否需要密钥）。新增发送与费用确认弹窗（默认每月估算限额 20 美元）、每日异地请求上限（默认 20 次），以及在笔记、评论、任务与对话视图中通过 `@AlphainO` 流式提问、停止、在笔记中替换或追加内容并撤销。
- **共享团队对话、跨设备投递、记忆、日志与工具**：**新建团队对话**按成员共享新问题和完整回答（重复发送只显示一次；只有发起人可以解决冲突；已有私密对话、个人说明、草稿和附件仍然私密；Orbit 会从提示词与共享回答中过滤服务商密钥和 OAuth 令牌）。新增共享评论中的跨设备远程 Agent 投递、记忆页（查看当前记忆、时间线和来源，私密保存所选内容，更正或撤销 Agent 记下的内容，并在共享前核对记忆）、Agent 日志与状态视图，以及内置工具与技能。
- **任务、项目、决策、审阅与 GitHub**：重构任务弹窗（标题、状态与日期摘要、富文本正文、可折叠详情、子任务、重复规则及默认一周后截止日期），看板新增可调列宽的**表格**视图与**依赖图**视图，新增按文件夹管理的项目、结构化决策、仅由人作终审的笔记审阅，以及 GitHub 议题与拉取请求集成和发布。
- 可以从页边回到原文的[评论](docs/guide/comment.zh-CN.md)，筛选讨论，重启后继续写草稿。团队工具包括提及、留言板、可折叠的收件箱、通知、身份与设备设置。
- 在电脑上可以用 Git 同步或备份。团队空间必须使用 Git；个人仓库也可以用 Obsidian Sync 同步，只用 Git 备份。[笔记历史](docs/guide/versions.zh-CN.md)可以查看 Git、Obsidian Sync 和本机恢复副本中的历史版本。个人仓库提供归档、删除与恢复命令。
- 可以插入交互块、图表、示意图、热力图和模板，在[链接与卡片](docs/guide/cards.zh-CN.md)间切换，整理[笔记属性](docs/guide/properties.zh-CN.md)，运行写作检查。[文献引用](docs/guide/cite.zh-CN.md)使用 Markdown 脚注，支持离线查找、按需联网查询、查询本机 Zotero 和整理参考文献。
- 支持本地运行的电脑可以用 EmbeddingGemma 2 [按意思查找](docs/guide/find.zh-CN.md)。下载前可以查看许可和可用磁盘空间，也可以停止下载或移除模型。还可以选用远程向量模型。
- 在[日历](docs/guide/calendar.zh-CN.md)上查看任务和决策，在[动态记录](docs/guide/done.zh-CN.md)中回顾变化，查看[写作和任务统计](docs/guide/numbers.zh-CN.md)，设置[自动规则](docs/guide/automate.zh-CN.md)。
- [分栏显示文件](docs/guide/panes.zh-CN.md)，可以收起各栏，选择每栏显示的文件夹，或换回单个列表，不会移动文件。
- 可以在 Orbit 内读取使用指南，查看诊断结果，在[维护](docs/guide/lead-care.zh-CN.md)中预览过期文件。社区版不含使用数据发送模块。用 `--usage` 构建的直发版只有在[展示说明并征得你同意](docs/privacy.zh-CN.md#使用数据)后，才会统计或发送使用数据。
- **外观、设置与撤销**：提供单一可搜索的 **Orbit in Obsidian** 设置入口，停用功能时保留已有数据；在跟随 Obsidian 主题之外新增 Orbit 自己的浅色与深色外观；删除任务和决策等可撤销操作直接执行并在右下角显示**撤销**提示条。
- **统一安装器、发布与来源校验**：新增电脑端离线安装器（`orbit-installer.zip`）、面向 `orbit-v<version>` 标签的 `draft-release.yml` 工作流、`scripts/provenance-guard.mjs`、`scripts/public-readiness.mjs`，以及第三方声明自动生成与校验（`npm run notices` 与 `npm run check:notices`）。
- PDF、Word 和 Markdown 共用预览上方的一行工具。窗口较窄时，可以在导出窗口内切换预览和选项。
- 每位成员可以在电脑上选择不同的 Pi 订阅账号。Pi 将登录信息保存在仓库外，只供 `@Pi` 使用，不会让 AlphainO 登录。Orbit 也会按成员和设备分开管理 API 账号和本地模型服务。
- 在电脑上，每位成员可分别为语义检索和结果排序选择 Google 或自己服务器上的模型，并按用途单独授权。切换付费账号会停止正在进行的模型检索。停用其中一个模型只会撤销它的授权，不影响另一个模型或聊天。
- 迁移完成后，团队维护者可以在维护页预览过期索引和长期不用的设备标记，一次 Git 提交只移除已确认的文件。预览内容有变时，清理会停止。

### 变更

- 看板、日历、依赖图和统计页统一对齐。“分列”的卡片把项目与上级任务放在同一行；子任务显示为图标加 4/8；日历左侧切换视图、右侧切换时间段，各周高度一致；依赖图标出“现在可以开始”和“终点”；统计页对 Git 问题只提示一次。
- **最低 Obsidian 版本**：要求 Obsidian `1.15.0` 或更新版本（`minAppVersion: "1.15.0"`），移除 Obsidian `1.14` 兼容回退。
- **统一数据根目录（`Orbit-Ob/`）**：记录现存放在 `Orbit-Ob/`。升级时，Orbit 只复制一次 `Orbit/` 中经核实的记录，保留原件，不改动无关笔记，文件冲突时会提示且不覆盖。团队 Git 排除 `Orbit-Ob/private/` 与 `Orbit/private/` 两个私密目录。
- **单一全局语言设置**：所有功能共用 Orbit 的单一语言设置（英文或简体中文）。
- **旧插件切换与记录导入**：检测到旧版 Orbit 插件处于启用状态时，Orbit 保持休眠以防同时写入。在“设置 → 第三方插件”停用旧插件并在电脑端唤醒后，Orbit 会一次性转换 `hotkeys.json`（不覆盖已有或无关快捷键），从 `orbit-pdf/data.json` 读取已保存的 PDF 排版与格式选项，保持旧版 `orbit-decision` 与 `orbit-choice` 块原位渲染，并提供**查看旧版插件** → **只检查** → **导入旧记录** 以及**导入本机旧草稿**（详见[从旧版本换过来](docs/guide/earlier.zh-CN.md)）。
- **看板工具栏与触屏输入**：点击放大镜、按 Tab 键或按 `/` 都能打开看板搜索，搜索生效时保留底色，视图名称较长时工具栏先为它腾出空间，尽量保留**筛选**和**显示**的文字。在触摸屏上，任务的展开按钮不再与状态按钮重叠，评论输入框只保留下划线，发送按钮仅在可用时显示底色。
- [项目](docs/guide/projects.zh-CN.md)在查找文件夹前会先确认其共享状态，发布位置有冲突时会停止发布。只有团队维护者才能修改团队项目关联的仓库。智能体更改关联前需要征得确认，包括新建项目时关联整个仓库，打开共享项目也不再算作读取私有内容。
- PDF 导出会沿用个人版的附加样式和导出窗口选择，直到你更改或重置相应的设置。更换纸张大小后，预览仍停在原来的阅读位置。
- 核对冲突时，Orbit 会指出文件里当前是哪一版，不再猜测作者。如果两版都没有来源信息，且只有一版与文件相符，可以选择**保留文件当前内容**或**采用另一个版本**。
- 在打开的笔记、任务移动、冲突选择和发布时执行编辑规则。Git 将受限修改暂留在本机，替换前先保留本地副本。导入的人员名单需要确认后才能授予权限。
- 无需插入 Agent 名字即可就选中文字提问，也可以在任务或决策中点击**保存并请求**。@ 列表可选择团队成员、技能和可用工具。笔记检查会标出指向不明的名字和损坏的链接。
- 导入旧版通知时不重复提醒。个人版的 Agent 报告保持私密，迟到的团队通知只出现在已确认收件人的收件箱里。
- [收件箱](docs/guide/waiting.zh-CN.md)一次显示一条提示，按需展开原文。[评论](docs/guide/comment.zh-CN.md)指向多处原文时，“解决”仍在回复框下方；手机上的选块操作排在一行。
- **术语与发布文档统一**：统一中英文界面用语（例如 `Vault`、`Note`、`Board`、`Thread`、`Message`、`Owner`、`Assignee`、`Maintainer`、`this device`，英文统一采用美式拼写），并将当前发布记录移至根目录本文件与 [docs/releases.zh-CN.md](docs/releases.zh-CN.md)。
- 在[评论](docs/guide/comment.zh-CN.md)列表上方可以按状态切换讨论。按 Escape 返回后再打开另一段讨论，仍能正常回复。收件箱把当前操作排在最前，等待确认的设备把移除操作放在“更多操作”里，文件预览单独列出目标位置。
- [从旧版切换](docs/guide/earlier.zh-CN.md)时保留审阅记录、卡片位置和任务完成日期。旧版的通过记录不能确认笔记的当前版本。
- 切换弹窗会说明哪些记录还不能导入，或同步还缺少什么条件。即使任务在笔记两次改名后才编辑，任务里的旧链接也能找到该笔记。
- 切换后保留旧版的每日任务数量和个人版字数，不会共享私密写作数据。每天的提及次数可以按人记录。

### 修复

- 早期版本在你独自使用时存进共享历史的已打开标签页，现在会在 Orbit 打开时、此类文件到达时以及 Git 发送或备份前从中移除。其他人不会再收到这些笔记路径，个人仓库转为团队仓库后也是如此。你的其他记录及其签名保持不变。仓库打开期间旧版本保存的标签页仍可能被 Obsidian Sync 带走；每台设备在打开或收到时都会将其移除。
- 重试后重新连上同一个 GitHub 账号时，登录窗口会自动关闭。切换账号时，Orbit 不再把旧账号显示为已连接，并会清除它在本机缓存的审阅请求、拉取请求状态和动态。即使清理中断，重启后也会继续。
- **共享提示词中的私密内容**：同事的请求现在会略去共享笔记中的私密引文；文件移动、消失或共享范围改变时，Orbit 也会拒绝使用先前读取的上下文。
- **免密钥本地模型服务**：现在无需云端账号即可使用不要求密钥的本地模型服务；只有本人能查询模型列表，发送内容仍需另行同意。
- **共享记忆归属与隐私边界**：只有作者本人可以移走或合并共享记忆；加入团队后，你的 Agent 仍可合并私密记忆，经你批准后也可忘掉它们；记忆有变动时，共享或收回前需要重新核对；共享回答可以使用本人允许且与问题相关的那句话，不会暴露私密来源、说明或状态错误详情。
- **私密对话总结引用记忆**：私密对话的总结现在会引用选中的记忆，不再依赖自动匹配。共享提问不会带上这些选择。
- **每日异地请求上限回执**：同事的设备当天接收的请求已满时，回执会写明同事的名字，并提示在那台设备的本地零点后重试。
- **清空本机存储后的身份恢复**：清空本机存储后，即使仓库里只有一位作者，Orbit 也会等你选择身份，提醒你本机草稿可能已丢失，不再自动打开该作者的私密记录。
- **导出、功能区与首次启动修复**：PDF 导出默认使用 A4 纸张，右下角撤销提示不再遮挡导出弹窗按钮，功能区隐藏与排序偏好在 Obsidian `1.16.2` 上重新生效，首次启动时选中的外观偏好退出时也会保留。
- Orbit 无法确认笔记、附件、嵌入内容和链接目标均已共享时，会停止向 GitHub 发布。议题、评论和审阅在发送前也会核对库内链接。
- 撤销或选择冲突版本时，Orbit 现在会核对看板视图的创建者、项目负责人和团队设置的修改权限，也不会再移除他人的审阅决定。
- 授权说明现已写明：价格未知的托管模型不增加估算金额，但估算金额达到每月限额后，仍会停止向它发送请求。
- 在看板上撤销勾选时，不再改动相似的行或覆盖后续编辑。
- 复制的看板链接不再包含私有笔记或文件夹的名称和编号。若有筛选条件被略去，Orbit 会提示你。
- 即使**选项**代替了**预览**，导出 PDF 时也会按最终版式核对所选页码。两个标签页都能看到仓库链接提示。
- **同步与备份**分别显示 Obsidian Sync、Git 同步和 Git 备份的状态。待核对的冲突计入待决定项，不再显示为已同步。
- 设置页将返回按钮和页名放在一起，展开高级设置时隐藏概述，窄屏上控件和重置文字不再超出页面。开锁图标标示尚未锁定的设置。可编辑的弹窗标题会显示键盘焦点，平板上的弹窗会标出两个可调整大小的底角。
- 独自使用仓库时，现在也能在**通知**的**高级**设置中调整[同类通知合并间隔](docs/guide/notices.zh-CN.md)。
- 维护者可以为新建的团队决策设置默认平票拍板人。本次决策指定的人选优先，已有投票和个人决策不受影响。
- 关闭自动署名后，你仍可通过**新建笔记**[仅为一篇共享笔记署名](docs/guide/together.zh-CN.md)，无需更改团队设置。
- 重启团队仓库时不再写入空的每日统计。团队的私有文件夹规则确定前，写作统计只对本人可见。
- 永久抹除记录时，Orbit 也会统计并清理相关请求在本机留下的追问、修改建议和修改计划。其他请求的记录不受影响。
- 即使分栏稍后才加载，[文件列表](docs/guide/panes.zh-CN.md)也会展开分配给你的成员文件夹。等待窗口就绪时不再显示启动错误。
- 在[文件列表](docs/guide/panes.zh-CN.md)中切换笔记分区后，可以立即切回；链接命令会随光标位置更新。文件菜单中的 Orbit 操作优先显示保护选项，归档、删除和恢复对同一选择各显示一次。

### 移除

以下为 2026-12-29 用户确认不再保留的功能，以及 `0.1.0-dev.24` 之前已退役的项目：

- 卡片、示意图与独立 PDF 导出的单独语言设置（改为全局单一语言设置）。
- 独立的 `orbit-pdf` 安装包、各子插件的安装脚本与封装目录，以及跨分支同步核心代码的检查（改为单一 `orbit` 包）。
- 可手动调整高度的收件箱分区（改为可折叠标题的单列表）和外部第三方插件提供的收件箱数据源（改为内部模块提供，标准接口留给 Agent 调用）。
- 由 Agent 代人提交最终审阅结论（最终结论仅由人作出）。
- 基于 `.split-explorer` 文件的 Git 文本合并和静默启用独立同步插件的做法。
- Obsidian `1.14` 的旧版 Mermaid 回退、每次启动时扫描已退役隐藏事件目录的做法、评论服务向 Identity 注册的旧链路，以及已由统一内核接管的旧插件退出刷新、生命周期和切换账号补丁。
- 此前已退役的旧项目：`board.bases-view`、`board.old-display`、`diagram.old-crop`、`detail.old-dialog`、`split.legacy-header-controls`、`task.db-copy`、`decision.manual-result`、旧版评论侧栏、旧 UI 样式表项，以及不再支持的 `0.0.1` 存储和 `orbit-service` 格式（启动前安全拦截）。

### 已知限制

尚未解决的问题和指定安装包的实际测试情况见[发布说明](docs/release-notes/0.1.0-dev.24.zh-CN.md)。

## 早期版本线

统一插件 `0.1.0-dev.24` 之前的历史改动保留在原有文件中：

- **早期团队套件（`orbit-collab`，10 个插件）**：[Obsidian/orbit-collab-core/CHANGELOG.zh-CN.md](Obsidian/orbit-collab-core/CHANGELOG.zh-CN.md)（至 `0.1.0-dev.23`，2026-12-23）、[0.0.1 至 0.0.9](Obsidian/orbit-collab-core/CHANGELOG-0.0.zh-CN.md) 与 [0.1.0-dev.23 缺陷修复清单](Obsidian/orbit-collab-core/CHANGELOG-0.1.0-dev.23.zh-CN.md)。
- **早期各独立插件**：[Identity](Obsidian/orbit-identity/CHANGELOG.zh-CN.md)、[Board](Obsidian/orbit-board/CHANGELOG.zh-CN.md)、[Decisions](Obsidian/orbit-decisions/CHANGELOG.zh-CN.md)、[Comments](Obsidian/orbit-comments/CHANGELOG.zh-CN.md)、[Notify](Obsidian/orbit-notify/CHANGELOG.zh-CN.md)、[Sync](Obsidian/orbit-sync/CHANGELOG.zh-CN.md)、[Projects](Obsidian/orbit-projects/CHANGELOG.zh-CN.md)、[Split View](Obsidian/split-explorer/CHANGELOG.zh-CN.md)、[Diagrams](Obsidian/diagrams/CHANGELOG.zh-CN.md) 与 [Tweet Card](Obsidian/tweet-card/CHANGELOG.zh-CN.md)。
- **早期个人版（`orbit-personal`，8 个插件）**：[Obsidian/orbit-personal/CHANGELOG.zh-CN.md](Obsidian/orbit-personal/CHANGELOG.zh-CN.md)（本分支快照至 `0.0.8`；2026-12-23 的 `0.0.12` 与 `CHANGELOG-0.0.md`（含 `CHANGELOG-0.0.zh-CN.md`）保留在 [`orbit-personal` 分支](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/CHANGELOG.zh-CN.md)）。
