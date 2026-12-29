---
added: 2026-12-29
updated: 2026-12-29
---

# 更新日志

[English](CHANGELOG.md) | 简体中文

本页按时间倒序记录 Orbit in Obsidian 的主要变化，格式遵循 [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)。版本号规则与发布流程见 [docs/releases.zh-CN.md](docs/releases.zh-CN.md)。

自 `0.1.0-dev.24` 起，Orbit in Obsidian 合并为单个插件（`orbit`）。此前各独立插件的更新日志保留原处，详见[早期版本线](#早期版本线)，不在此重复抄录。

## [Unreleased]

- [项目](docs/guide/projects.zh-CN.md)在查找文件夹前会先确认其共享状态，发布位置有冲突时会停止发布。只有团队维护者才能修改团队项目关联的仓库。智能体更改关联前需要征得确认，包括新建项目时关联整个仓库，打开共享项目也不再算作读取私有内容。

- **新建团队对话**按成员共享新问题和完整回答。重复发送只显示一次。只有发起人可以解决冲突。已有私密对话、个人说明、草稿和附件仍然私密。Orbit 会从提示词中过滤服务商密钥和 OAuth 令牌，不将中断或含凭据的回答写入团队对话。

- 记忆页可查看当前记忆、时间线和来源。可以私密保存所选内容，更正或撤销 Agent 记下的内容，并在共享前查看记忆。
- [文献引用](docs/guide/cite.zh-CN.md)使用普通 Markdown 脚注，支持离线查找、按需查询登记机构和本机 Zotero，以及整理参考文献。

`next` 分支上正在推进、`0.1.0-dev.24` 尚未完成的工作：

- 将团队版和个人版的其余功能整合到统一插件（`Obsidian/orbit/`）中。
- 在打开的笔记、任务移动、冲突选择和发布时执行编辑规则。Git 将受限修改暂留在本机，替换前先保留本地副本。导入的人员名单需要确认后才能授予权限。
- 完成旧版任务、评论与记录向统一存储的自动导入。
- 记录现存放在 `Orbit-Ob/`。升级时，Orbit 只复制一次 `Orbit/` 中经核实的记录，保留原件，不改动无关笔记。文件冲突时会提示，不会覆盖。团队 Git 排除新旧两个私密文件夹。
- 无需插入 Agent 名字即可就选中文字提问，也可以在任务或决策中点击**保存并请求**。@ 列表可选择团队成员、技能和可用工具。笔记检查会标出指向不明的名字和损坏的链接。
- 导入旧版通知时不重复提醒。个人版的 Agent 报告保持私密，迟到的团队通知只出现在已确认收件人的收件箱里。
- 补齐 Git 同步（团队空间必选）与实时备份的设置页和历史页、其余团队协作功能、Markdown 导出弹窗接入、链接卡片、笔记属性、写作检查规则以及分栏文件列表（笔记历史、笔记交互块和跨设备 Agent 投递已合入 `next` 等待走查）。
- 使用真实服务商接口测试 AlphainO，改进费用和 API 密钥相关的错误提示，并在发布下一个预览包前确认共享笔记的提示词不会包含私人笔记内容。
- 在真实的 Windows、iPhone 与 iPad 设备上完成验证。
- 每位成员可以在电脑上选择不同的 Pi 订阅账号。登录信息由 Pi 保存在仓库外。Orbit 也会按成员和设备分开管理 API 账号和本地模型服务。
- 在电脑上，每位成员可分别为语义检索和结果排序选择 Google 或自己服务器上的模型，并按用途单独授权。切换付费账号会停止正在进行的模型检索。停用其中一个模型只会撤销它的授权，不影响另一个模型或聊天。

### 新增

- 支持本地运行的电脑可用 EmbeddingGemma 2 按意思查找。你可以查看许可和磁盘空间，同意或停止下载，也可以移除模型。

### 变更

- 点击放大镜、用 Tab 键或按 `/` 都能打开看板搜索。搜索生效时，搜索框会保留底色。视图名称较长时，工具栏会先为它腾出空间，尽量保留**筛选**和**显示**的文字。
- 在触摸屏上，任务的展开按钮不再与状态按钮重叠。评论输入框只保留下划线，发送按钮仅在可用时显示底色。

### 修复

- 授权说明现已写明：价格未知的托管模型不增加估算金额，但估算金额达到每月限额后，仍会停止向它发送请求。
- 现在无需云端账号即可使用不要求密钥的本地模型服务。只有你本人能查询模型列表，发送内容仍需另行同意。
- 只有作者本人可以移走或合并共享记忆。加入团队后，你的 Agent 仍可合并私密记忆，经你批准后也可以忘掉它们。记忆有变动时，共享或收回前需要重新核对。共享回答可以使用本人允许且与问题相关的那句话，不会暴露私密来源、说明或状态错误详情。
- 私密对话的总结现在会引用选中的记忆，不再依赖自动匹配。共享提问不会带上这些选择。
- 同事的设备当天接收的请求已满时，回执会写明同事的名字，并提示在那台设备的本地零点后重试。
- 同事的请求现在会略去共享笔记中的私密引文。文件移动、消失或共享范围改变时，Orbit 也会拒绝使用先前读取的上下文。
- 清空本机存储后，即使仓库里只有一位作者，Orbit 也会等你选择身份，提醒你本机草稿可能已丢失，不再自动打开该作者的私密记录。

## [0.1.0-dev.24] — 准备中

开发预览版本，尚未打最终发布标签。下方“新增”与“变更”仅列出截至 2026-12-29 已在第五个预览包或 `next` 主干中的内容；仍在分支中的功能列于 [Unreleased](#unreleased)。

### 新增

- **单一统一插件**：以一个 `orbit` 插件（`Obsidian/orbit/`）取代原有的 10 个 `orbit-collab` 插件和 8 个 `orbit-personal` 插件，同一安装包同时支持个人仓库与团队仓库；个人仓库不显示同事相关入口。
- **内置 AlphainO Agent**：基于 `@earendil-works/pi-durable` 与 `@earendil-works/pi-ai` 重新编写。支持连接 Anthropic、OpenAI 或 Google 的 API 密钥（仅存入这台设备的钥匙串，不写入仓库也不同步）、选择模型、通过发送与费用确认弹窗（默认每月估算限额 20 美元，可修改），并在笔记、评论和任务中通过 `@AlphainO` 发起流式问答、停止与撤销。目前仅用替身服务商测试过。
- **任务与规划**：重构任务弹窗，依次展示标题、状态与日期摘要、富文本正文和可折叠详情，支持重复任务，新任务默认截止日期为一周后（可更改或清空）。看板新增可调整列宽的**表格**视图与**依赖图**视图。
- **评论、决策与审阅**：支持锚定到正文选区的评论及重启不丢失的草稿、包含选项与理由的结构化决策，以及笔记审阅（提交审阅、通过或要求修改）。
- **导出与示意图**：将 PDF 和 Word 导出整合到同一窗口，并支持示意图、热力图和文件夹结构图。
- **外观与设置**：提供单一可搜索的 **Orbit in Obsidian** 设置入口，按模块分页，停用功能时保留已有数据。在跟随 Obsidian 主题之外，新增 Orbit 自己的浅色与深色外观。
- **减少打扰**：删除任务和决策等可撤销操作直接执行，并在右下角显示可撤销提示条。
- **统一发布与来源校验**：新增面向 `orbit-v<version>` 标签的 `draft-release.yml` 工作流、`scripts/provenance-guard.mjs`、`scripts/public-readiness.mjs`，以及第三方声明自动生成与校验（`npm run notices` 与 `npm run check:notices`）。

### 变更

- **最低 Obsidian 版本**：要求 Obsidian `1.15.0` 或更新版本（`minAppVersion: "1.15.0"`），移除 Obsidian `1.14` 兼容回退。
- **单一全局语言设置**：所有模块共用 Orbit 的单一语言设置（英文或简体中文）。
- **安全切换旧插件**：在电脑端，检测到旧 Orbit 插件仍处于启用状态时，Orbit 会保持休眠；切换前不修改或删除旧插件目录、设置与草稿，按需转换 `hotkeys.json` 中的快捷键（不覆盖已有或无关快捷键），读取 `orbit-pdf/data.json` 中的 `replaceBuiltin` 与 `customCss`，并可通过 **切回旧版插件** 切回旧插件（详见[从旧版切换](docs/guide/earlier.zh-CN.md)）。旧任务与旧评论的自动导入仍在开发中。
- **术语统一**：统一中英文界面用语（例如 `Vault`、`Note`、`Board`、`Thread`、`Message`、`Owner`、`Assignee`、`Maintainer`、`this device`，英文统一采用美式拼写）。
- **发布文档调整**：当前版本的更新记录移至仓库根目录本文件，[docs/releases.zh-CN.md](docs/releases.zh-CN.md) 已改为面向 `orbit-v<version>` 单一发布线。

### 移除

以下为 2026-12-29 用户确认不再保留的功能，以及 `0.1.0-dev.24` 之前已退役的项目：

- 卡片、示意图与独立 PDF 导出的单独语言设置（改为全局单一语言设置）。
- 独立的 `orbit-pdf` 安装包、各子插件的安装脚本与封装目录，以及跨分支同步核心代码的检查（改为单一 `orbit` 包）。
- 可手动调整高度的收件箱分区（改为可折叠标题的单列表）和外部第三方插件提供的收件箱数据源（改为内部模块提供，标准接口留给 Agent 调用）。
- 由 Agent 代人提交最终审阅结论（最终结论仅由人作出）。
- 基于 `.split-explorer` 文本文件的 Git 合并协作（迁入按设备存储的内核集合，过渡期仍读取旧 `.split-explorer` 文件），以及静默自动启用独立同步插件的行为。
- Obsidian `1.14` 的旧版 Mermaid 回退、每次启动时扫描已退役隐藏事件目录的做法（改为迁移时导入一次），以及评论服务向 Identity 注册的旧链路。
- 此前已退役的旧项目：`board.bases-view`、`board.old-display`、`diagram.old-crop`、`detail.old-dialog`、`split.legacy-header-controls`、`task.db-copy`、`decision.manual-result`，以及不再支持的 `0.0.1` 存储和 `orbit-service` 格式（启动前安全拦截）。

### 已知限制

- 预览包仅限在新建的空测试仓库中使用，请勿装入存放重要笔记的仓库。
- AlphainO 尚未用 Anthropic、OpenAI 或 Google 的真实 API 密钥测试，也不导入订阅凭据。要使用受支持的订阅，请在电脑上向 Pi 提问。这条路径只用模拟程序做过测试。
- 预览包暂未包含团队协作（成员、通知、GitHub 集成、Git 同步与实时备份）、笔记历史、链接卡片、分栏文件列表、Markdown 导出及已发评论编辑。
- 在多文件崩溃安全修复合入前，请避免执行批量整理笔记操作。
- 已在 macOS 的 Obsidian `1.16.2` 上验证（中英文、浅色与深色）。iPhone 与 iPad 尚未真机验证；Windows 已试通安装与恢复；Android 暂缓。

## 早期版本线

统一插件 `0.1.0-dev.24` 之前的历史改动保留在原有文件中：

- **早期团队套件（`orbit-collab`，10 个插件）**：[Obsidian/orbit-collab-core/CHANGELOG.zh-CN.md](Obsidian/orbit-collab-core/CHANGELOG.zh-CN.md)（至 `0.1.0-dev.23`，2026-12-23）、[0.0.1 至 0.0.9](Obsidian/orbit-collab-core/CHANGELOG-0.0.zh-CN.md) 与 [0.1.0-dev.23 缺陷修复清单](Obsidian/orbit-collab-core/CHANGELOG-0.1.0-dev.23.zh-CN.md)。
- **早期各独立插件**：[Identity](Obsidian/orbit-identity/CHANGELOG.zh-CN.md)、[Board](Obsidian/orbit-board/CHANGELOG.zh-CN.md)、[Decisions](Obsidian/orbit-decisions/CHANGELOG.zh-CN.md)、[Comments](Obsidian/orbit-comments/CHANGELOG.zh-CN.md)、[Notify](Obsidian/orbit-notify/CHANGELOG.zh-CN.md)、[Sync](Obsidian/orbit-sync/CHANGELOG.zh-CN.md)、[Projects](Obsidian/orbit-projects/CHANGELOG.zh-CN.md)、[Split View](Obsidian/split-explorer/CHANGELOG.zh-CN.md)、[Diagrams](Obsidian/diagrams/CHANGELOG.zh-CN.md) 与 [Tweet Card](Obsidian/tweet-card/CHANGELOG.zh-CN.md)。
- **早期个人版（`orbit-personal`，8 个插件）**：[Obsidian/orbit-personal/CHANGELOG.zh-CN.md](Obsidian/orbit-personal/CHANGELOG.zh-CN.md)（本分支快照至 `0.0.8`；2026-12-23 的 `0.0.12` 与 `CHANGELOG-0.0.md` 与 `CHANGELOG-0.0.zh-CN.md` 保留在 [`orbit-personal` 分支](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/CHANGELOG.zh-CN.md)）。
