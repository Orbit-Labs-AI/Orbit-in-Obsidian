---
added: 2026-12-29
updated: 2026-12-29
---

# 更新日志

[English](CHANGELOG.md) | 简体中文

本页按时间倒序记录 Orbit in Obsidian 的主要变化，格式遵循 [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)。版本号规则与发布流程见 [docs/releases.zh-CN.md](docs/releases.zh-CN.md)。

自 `0.1.0-dev.24` 起，Orbit in Obsidian 合并为单个插件（`orbit`）。此前各独立插件的更新日志保留原处，详见[早期版本线](#早期版本线)，不在此重复抄录。

## [Unreleased]

- PDF 导出会沿用个人版的附加样式和导出窗口选择，直到你更改或重置相应的设置。更换纸张大小后，预览仍停在原来的阅读位置。
- 核对冲突时，Orbit 会指出文件里当前是哪一版，不再猜测作者。如果两版都没有来源信息，且只有一版与文件相符，可以选择**保留文件当前内容**或**采用另一个版本**。

尚未合入 `next` 或公开发布前仍待完成的工作：

- 分栏文件列表（`split`）、链接卡片（`card`）、笔记属性（`property`）、Markdown 导出弹窗接入、动态记录（`activity`）、完整的日历视图与提醒、完整的统计页面（`metrics`）、自动流程（`flow`）、内置使用指南阅读器、清理与诊断（`system`）以及可关闭的使用情况上报（`telemetry`）。
- 编辑已发评论、评论回应、页边评论、讨论列表筛选以及选区原文并排对比。
- 订阅账号登录。
- 弹窗内自动切换旧插件、团队笔记归档/删除/恢复的路径规则、跨传输通道的受保护与锁定笔记编辑器只读限制，以及其余高优先级缺陷修复。
- 在 Windows、Linux 以及真实 iPhone 与 iPad 设备上的验证，以及面向各云端服务商的 AlphainO 实测扩展。

## [0.1.0-dev.24] — 准备中

开发预发布版本线，尚未发布 `orbit-v0.1.0-dev.24` 标签。以下内容对应当前 `next` 主干上统一 `orbit` 插件的已有功能；仍在分支中的内容留在 [Unreleased](#unreleased)。

### 新增

- **单一统一插件**：以一个 `orbit` 插件（`Obsidian/orbit/`）取代原有的 10 个 `orbit-collab` 插件和 8 个 `orbit-personal` 插件，同一安装包同时支持个人仓库与团队仓库；个人仓库不显示同事相关控件。
- **内置 AlphainO Agent**：基于 `@earendil-works/pi-durable` 与 `@earendil-works/pi-ai` 重新编写。支持连接 10 家云端服务商的 API 密钥（Anthropic、OpenAI、Google、DeepSeek、Moonshot AI、MiniMax、xAI、OpenRouter、Groq 与 Mistral），仅存入本机钥匙串且不同步；同时支持本地或自建的 OpenAI 兼容模型服务（无论是否需要密钥）。新增发送与费用确认弹窗（默认每月估算限额 20 美元）、每日异地请求上限（默认 20 次），以及在笔记、评论、任务与对话视图中通过 `@AlphainO` 流式提问、停止、在笔记中替换或追加内容并撤销。
- **共享团队对话、跨设备投递、记忆、日志与工具**：**新建团队对话**按成员共享新问题和完整回答（重复发送只显示一次；只有发起人可以解决冲突；已有私密对话、个人说明、草稿和附件仍然私密；Orbit 会从提示词与共享回答中过滤服务商密钥和 OAuth 令牌）。新增共享评论中的跨设备远程 Agent 投递、记忆页（查看当前记忆、时间线和来源，私密保存所选内容，更正或撤销 Agent 记下的内容，并在共享前核对记忆）、Agent 日志与状态视图，以及内置工具与技能。
- **任务、项目、决策、审阅与 GitHub**：重构任务弹窗（标题、状态与日期摘要、富文本正文、可折叠详情、子任务、重复规则及默认一周后截止日期），看板新增可调列宽的**表格**视图与**依赖图**视图，新增按文件夹管理的项目、结构化决策、仅由人作终审的笔记审阅，以及 GitHub 议题与拉取请求集成和发布。
- **讨论与团队协作**：支持锚定到正文选区的评论及跨重启保留的草稿、提及、团队消息板、带可折叠分组的收件箱、可配置通知以及团队成员身份与设备管理。
- **同步、历史与生命周期**：新增 Git 同步与实时备份（团队空间必选，个人仓库可选）、面向个人仓库的 Obsidian Sync 支持（含征得同意的设置引导）、跨 Git 与 Obsidian Sync 或恢复副本的笔记历史，以及防崩溃的笔记归档、删除与恢复（目前仅个人仓库可用）。
- **写作、搜索与导出**：实时渲染的富文本输入框（支持 `/` 命令与 `@` 提及）、笔记交互块与图表、示意图、热力图、文件夹结构图、笔记模板、写作检查规则（`lint`）、使用普通 Markdown 脚注的[文献引用](docs/guide/cite.zh-CN.md)（支持离线查找、按需查询在线登记机构与本机 Zotero 及整理参考文献）、支持语义搜索的全库检索（支持本地运行的电脑可用 EmbeddingGemma 2 按意思查找，可查看许可和磁盘空间、同意或停止下载以及移除模型，也可选远程向量模型），以及整合在同一窗口中的 PDF（电脑端，默认 A4）与 Word 导出。
- **外观、设置与撤销**：提供单一可搜索的 **Orbit in Obsidian** 设置入口，停用功能时保留已有数据；在跟随 Obsidian 主题之外新增 Orbit 自己的浅色与深色外观；删除任务和决策等可撤销操作直接执行并在右下角显示**撤销**提示条。
- **统一安装器、发布与来源校验**：新增电脑端离线安装器（`orbit-installer.zip`）、面向 `orbit-v<version>` 标签的 `draft-release.yml` 工作流、`scripts/provenance-guard.mjs`、`scripts/public-readiness.mjs`，以及第三方声明自动生成与校验（`npm run notices` 与 `npm run check:notices`）。

### 变更

- **最低 Obsidian 版本**：要求 Obsidian `1.15.0` 或更新版本（`minAppVersion: "1.15.0"`），移除 Obsidian `1.14` 兼容回退。
- **统一数据根目录（`Orbit-Ob/`）**：记录现存放在 `Orbit-Ob/`。升级时，Orbit 只复制一次 `Orbit/` 中经核实的记录，保留原件，不改动无关笔记，文件冲突时会提示且不覆盖。团队 Git 排除 `Orbit-Ob/private/` 与 `Orbit/private/` 两个私密目录。
- **单一全局语言设置**：所有功能共用 Orbit 的单一语言设置（英文或简体中文）。
- **旧插件切换与记录导入**：检测到旧版 Orbit 插件处于启用状态时，Orbit 保持休眠以防同时写入。在“设置 → 第三方插件”停用旧插件并在电脑端唤醒后，Orbit 会一次性转换 `hotkeys.json`（不覆盖已有或无关快捷键），从 `orbit-pdf/data.json` 读取已保存的 PDF 排版与格式选项，保持旧版 `orbit-decision` 与 `orbit-choice` 块原位渲染，并提供**查看旧版插件** → **只检查** → **导入旧记录** 以及**导入本机旧草稿**（详见[从旧版本换过来](docs/guide/earlier.zh-CN.md)）。
- **看板工具栏与触屏输入**：点击放大镜、按 Tab 键或按 `/` 都能打开看板搜索，搜索生效时保留底色，视图名称较长时工具栏先为它腾出空间，尽量保留**筛选**和**显示**的文字。在触摸屏上，任务的展开按钮不再与状态按钮重叠，评论输入框只保留下划线，发送按钮仅在可用时显示底色。
- **术语与发布文档统一**：统一中英文界面用语（例如 `Vault`、`Note`、`Board`、`Thread`、`Message`、`Owner`、`Assignee`、`Maintainer`、`this device`，英文统一采用美式拼写），并将当前发布记录移至根目录本文件与 [docs/releases.zh-CN.md](docs/releases.zh-CN.md)。

### 修复

- 重试后重新连上同一个 GitHub 账号时，登录窗口会自动关闭。切换账号时，Orbit 不再把旧账号显示为已连接，并会清除它在本机缓存的审阅请求、拉取请求状态和动态。即使清理中断，重启后也会继续。
- **共享提示词中的私密内容**：同事的请求现在会略去共享笔记中的私密引文；文件移动、消失或共享范围改变时，Orbit 也会拒绝使用先前读取的上下文。
- **免密钥本地模型服务**：现在无需云端账号即可使用不要求密钥的本地模型服务；只有本人能查询模型列表，发送内容仍需另行同意。
- **共享记忆归属与隐私边界**：只有作者本人可以移走或合并共享记忆；加入团队后，你的 Agent 仍可合并私密记忆，经你批准后也可忘掉它们；记忆有变动时，共享或收回前需要重新核对；共享回答可以使用本人允许且与问题相关的那句话，不会暴露私密来源、说明或状态错误详情。
- **私密对话总结引用记忆**：私密对话的总结现在会引用选中的记忆，不再依赖自动匹配。共享提问不会带上这些选择。
- **每日异地请求上限回执**：同事的设备当天接收的请求已满时，回执会写明同事的名字，并提示在那台设备的本地零点后重试。
- **清空本机存储后的身份恢复**：清空本机存储后，即使仓库里只有一位作者，Orbit 也会等你选择身份，提醒你本机草稿可能已丢失，不再自动打开该作者的私密记录。
- **导出、功能区与首次启动修复**：PDF 导出默认使用 A4 纸张，右下角撤销提示不再遮挡导出弹窗按钮，功能区隐藏与排序偏好在 Obsidian `1.16.2` 上重新生效，首次启动时选中的外观偏好退出时也会保留。

### 移除

以下为 2026-12-29 用户确认不再保留的功能，以及 `0.1.0-dev.24` 之前已退役的项目：

- 卡片、示意图与独立 PDF 导出的单独语言设置（改为全局单一语言设置）。
- 独立的 `orbit-pdf` 安装包、各子插件的安装脚本与封装目录，以及跨分支同步核心代码的检查（改为单一 `orbit` 包）。
- 可手动调整高度的收件箱分区（改为可折叠标题的单列表）和外部第三方插件提供的收件箱数据源（改为内部模块提供，标准接口留给 Agent 调用）。
- 由 Agent 代人提交最终审阅结论（最终结论仅由人作出）。
- 基于 `.split-explorer` 文本文件的 Git 合并协作（迁入按设备存储的内核集合，过渡期仍读取旧 `.split-explorer` 文件），以及静默自动启用独立同步插件的行为。
- Obsidian `1.14` 的旧版 Mermaid 回退、每次启动时扫描已退役隐藏事件目录的做法（改为迁移时导入一次）、评论服务向 Identity 注册的旧链路，以及已由统一内核接管的旧插件退出刷新、生命周期和切换账号补丁。
- 此前已退役的旧项目：`board.bases-view`、`board.old-display`、`diagram.old-crop`、`detail.old-dialog`、`split.legacy-header-controls`、`task.db-copy`、`decision.manual-result`、旧版评论侧栏、旧 UI 样式表项，以及不再支持的 `0.0.1` 存储和 `orbit-service` 格式（启动前安全拦截）。

### 已知限制

- 开发版仅限装入新建的空测试仓库，切勿装入存放真实笔记的仓库。
- 列于 [Unreleased](#unreleased) 的功能（包括分栏文件列表、链接卡片、笔记属性、Markdown 导出弹窗接入、完整的日历与统计页面、动态记录、自动流程、内置指南阅读器、清理与诊断、编辑已发评论/回应/页边评论以及订阅账号登录）尚未进入当前构建。
- 当前构建的已知缺陷包括：团队笔记归档、删除与恢复会一律拒绝；受保护或锁定笔记尚未在编辑器中只读锁定（目前仅在 Git 传输校验）；未明确指定额外私有目录的团队仓库会按共享处理；弹窗内自动切换旧插件仍仅供预览；旧版 `orbit-pdf` 的 `replaceBuiltin` 与 `customCss` 尚未自动继承；部分 Git 同步与段落增删后的整篇历史恢复边界问题；团队审阅请求暂不能指定审阅人/截止时间/通过规则；单人决策在同事加入后失去管理操作；以及私密标签交接、布局快照与输入法崩溃问题。面向使用者的说明见 [docs/release-notes/0.1.0-dev.24.zh-CN.md](docs/release-notes/0.1.0-dev.24.zh-CN.md)。
- Windows、Linux 以及真实 iPhone 与 iPad 设备尚未在当前发布构建上验证；Android 暂缓。

## 早期版本线

统一插件 `0.1.0-dev.24` 之前的历史改动保留在原有文件中：

- **早期团队套件（`orbit-collab`，10 个插件）**：[Obsidian/orbit-collab-core/CHANGELOG.zh-CN.md](Obsidian/orbit-collab-core/CHANGELOG.zh-CN.md)（至 `0.1.0-dev.23`，2026-12-23）、[0.0.1 至 0.0.9](Obsidian/orbit-collab-core/CHANGELOG-0.0.zh-CN.md) 与 [0.1.0-dev.23 缺陷修复清单](Obsidian/orbit-collab-core/CHANGELOG-0.1.0-dev.23.zh-CN.md)。
- **早期各独立插件**：[Identity](Obsidian/orbit-identity/CHANGELOG.zh-CN.md)、[Board](Obsidian/orbit-board/CHANGELOG.zh-CN.md)、[Decisions](Obsidian/orbit-decisions/CHANGELOG.zh-CN.md)、[Comments](Obsidian/orbit-comments/CHANGELOG.zh-CN.md)、[Notify](Obsidian/orbit-notify/CHANGELOG.zh-CN.md)、[Sync](Obsidian/orbit-sync/CHANGELOG.zh-CN.md)、[Projects](Obsidian/orbit-projects/CHANGELOG.zh-CN.md)、[Split View](Obsidian/split-explorer/CHANGELOG.zh-CN.md)、[Diagrams](Obsidian/diagrams/CHANGELOG.zh-CN.md) 与 [Tweet Card](Obsidian/tweet-card/CHANGELOG.zh-CN.md)。
- **早期个人版（`orbit-personal`，8 个插件）**：[Obsidian/orbit-personal/CHANGELOG.zh-CN.md](Obsidian/orbit-personal/CHANGELOG.zh-CN.md)（本分支快照至 `0.0.8`；2026-12-23 的 `0.0.12` 与 `CHANGELOG-0.0.md`（含 `CHANGELOG-0.0.zh-CN.md`）保留在 [`orbit-personal` 分支](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/CHANGELOG.zh-CN.md)）。
