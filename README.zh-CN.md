# Orbit Tools

[English](./README.md) | 简体中文

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/@orbit-labs-ai/translator?logo=npm&label=npm)](https://www.npmjs.com/package/@orbit-labs-ai/translator)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.19-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Integrations](https://img.shields.io/badge/integrations-Pi%20%7C%20Claude%20Code%20%7C%20Obsidian-8A2BE2)](#工具)
[![Documentation](https://img.shields.io/badge/docs-English%20%7C%20Simplified%20Chinese-blue)](CONTRIBUTING.md#language-and-documentation-policy)

**为日常 AI agent 工作打造的小而实用的工具。**

Orbit Tools 是 [Orbit Labs](https://github.com/Orbit-Labs-AI) 出品的一组相互独立的小工具。每个工具解决日常 AI 辅助工作中的一个具体问题，例如让与 AI 的交互更顺畅、扩展 agent 的能力、让笔记更丰富，或省去重复步骤。每个工具都有独立的目录、安装器、配置、测试，以及中英文文档，可以只使用其中一个，而不必引入其余部分。

## 工具

| 工具 | 功能 | 适用于 | 文档 |
| --- | --- | --- | --- |
| [Translator](Hooks/translator/) | 用中文写提示词，向模型发送英文；可选地以中文阅读每个回答。原始提示词和显示用译文不进入模型上下文 | Pi、Claude Code | [简体中文](Hooks/translator/README.zh-CN.md) · [English](Hooks/translator/README.md) |
| [Orbit Cards](Obsidian/tweet-card/) | 把链接单独粘贴成一行，即可看到卡片：带正文、完整媒体、引用帖、链接预览、投票、文章或社区笔记的 X 帖子，以及标题为 "card" 的 GitHub Issue、拉取请求、仓库、提交和其他网页。原名 Tweet Card；从 0.0.6 起属于 Orbit in Obsidian 团队协作版 | Obsidian | [简体中文](Obsidian/tweet-card/README.zh-CN.md) · [English](Obsidian/tweet-card/README.md) |
| [Diagrams](Obsidian/diagrams/) | 用当前主题的颜色安静地绘制 Mermaid 图表，浅色和深色模式各自原生绘制，并适应所在空间；附可缩放、拖动的全尺寸查看和热力图类型。从 0.0.5 起属于 Orbit in Obsidian 团队协作版 | Obsidian 1.14+ | [简体中文](Obsidian/diagrams/README.zh-CN.md) · [English](Obsidian/diagrams/README.md) |
| [Orbit Split View](Obsidian/split-explorer/) | 把文件列表分成 Human 区和 Agent 区，两区沿用同一套文件夹，不新建文件夹，分布在侧栏的三个窗格中：两层一级文件夹各用一行图标选择，下方是 Agent 区（原名 Split Explorer）；记录和 AI 审计有各自的视图，名称以日期开头的项目从新到旧排列；笔记按属性归类，其他文件和文件夹按规则归类；拖放会把条目移入指针下的文件夹，归档保留原目录结构，`.claude` 等隐藏项默认显示在 Agent 区，可由 Git 同步的历史能撤销每次拖放并保存还原点。从 0.0.3 起属于 Orbit in Obsidian 团队协作版 | Obsidian（桌面端） | [简体中文](Obsidian/split-explorer/README.zh-CN.md) · [English](Obsidian/split-explorer/README.md) |
| [Orbit Identity](Obsidian/orbit-identity/) | Git 身份、别名与彩色提及、受管理成员文件夹、受保护的署名及结构化 Markdown 索引 | Obsidian（桌面端） | [简体中文](Obsidian/orbit-identity/README.zh-CN.md) · [English](Obsidian/orbit-identity/README.md) |
| [Orbit Board](Obsidian/orbit-board/) | 按状态组织的个人任务与子任务、富文本提及行、分组决策及行内嵌套讨论 | Obsidian + Orbit Identity | [简体中文](Obsidian/orbit-board/README.zh-CN.md) · [English](Obsidian/orbit-board/README.md) |
| [Orbit Decisions](Obsidian/orbit-decisions/) | Markdown／斜杠决策、成员提案、具名选票／Other 及明确确认后应用的结论 | Obsidian + Orbit Identity | [简体中文](Obsidian/orbit-decisions/README.zh-CN.md) · [English](Obsidian/orbit-decisions/README.md) |
| [Orbit Comments](Obsidian/orbit-comments/) | 正文旁页边的便签式评论（实时 Markdown／LaTeX）、选区评论、成员色叠层下划线、赞同／不赞同，并为 Board 与 Decisions 的讨论提供评论服务 | Obsidian + Orbit Identity | [简体中文](Obsidian/orbit-comments/README.zh-CN.md) · [English](Obsidian/orbit-comments/README.md) |
| [Orbit Notify](Obsidian/orbit-notify/) | 根据只读 Git 动态（含 `@所有人` 在内的提及、评论、编辑、决策结果）、Orbit 提醒和 Agent 审阅请求发出 macOS／Windows 原生横幅；双分区收件箱、合并、延后及本地去重 | Obsidian 桌面端 + Orbit Identity | [简体中文](Obsidian/orbit-notify/README.zh-CN.md) · [English](Obsidian/orbit-notify/README.md) |
| [Orbit Sync](Obsidian/orbit-sync/) | 共享笔记库的桌面端 Git 同步：在一个周期内提交、拉取、不写冲突标记地合并同时进行的编辑并推送，附冲突记录及团队共享的插件设置 | Obsidian 桌面端 + Orbit Identity | [简体中文](Obsidian/orbit-sync/README.zh-CN.md) · [English](Obsidian/orbit-sync/README.md) |
| [Orbit Projects](Obsidian/orbit-projects/) | 把团队笔记库的项目文件夹绑定到 GitHub 仓库：在 Obsidian 中查看议题和拉取请求（先显示本设备保存的列表），用自己的 GitHub 账号执行一步操作和审阅，在 Orbit Notify 中提示审阅请求，并把最终页面以拉取请求发布；GitHub 的内容不会写入笔记库。从 0.1.0 开发版起属于 Orbit in Obsidian 团队协作版 | Obsidian 桌面端 + Orbit Identity | [简体中文](Obsidian/orbit-projects/README.zh-CN.md) · [English](Obsidian/orbit-projects/README.md) |
| [Orbit in Obsidian 个人效率版](Obsidian/orbit-personal/) | 给个人笔记库用的五个插件（含与屏幕外观一致的 PDF 导出）：任务、对 Agent 所写页面的审阅、带到期横幅的待办、库内改动的动态，以及分成 Human 和 Agent 两部分的文件列表。没有账号，没有人名，不用 Git | Obsidian 桌面版 1.14+ | [简体中文](Obsidian/orbit-personal/README.zh-CN.md) · [English](Obsidian/orbit-personal/README.md) |
| [Pi Metrics](Pi/pi-metrics/README.zh-CN.md) | 活动 TTFT／TPS 和性能优先单行页脚；显式接入子／其他智能体观测，显示原生用量及独立的 Translator 收据小计 | Pi 1.1.0+ | [简体中文](Pi/pi-metrics/README.zh-CN.md) · [English](Pi/pi-metrics/README.md) |
| [pi-notify](Pi/pi-notify/README.zh-CN.md) | 默认 macOS 原生横幅，可选声音／铃声、Pi 适配器及 Orbit Notify 复用的原生模块；可见性由系统权限控制 | macOS 12+、Python 3.10+；适配器 0.0.7 已验证 Pi 1.6.1；桌面 JS 适配器 | [简体中文](Pi/pi-notify/README.zh-CN.md) · [English](Pi/pi-notify/README.md) |
| [Rich Markdown（richmd）](Pi/rich-markdown/) | 丰富 Markdown／公式、本地输入辅助与可缩放图表／图像，以及私密预览；不改写已存消息 | Pi；运行时 API／冲突检查（已验证 1.7.0） | [简体中文](Pi/rich-markdown/README.zh-CN.md) · [English](Pi/rich-markdown/README.md) |
| [Pi Antigravity](Pi/pi-antigravity/) | 面向 Pi 的 Antigravity（`agy`）ACP／stream-json Provider，支持实时回合中 steering 注入、codemode／MCP 桥接与旧配置无损迁移 | Pi 1.5.1+（已验证 1.7.0）、`agy` CLI | [简体中文](Pi/pi-antigravity/README.zh-CN.md) · [English](Pi/pi-antigravity/README.md) |

### Translator

你用中文输入，agent 的模型收到清晰的英文。回答对模型而言仍是英文；需要的话，也会以中文显示给你。

**0.7.4** 以 **Pi 1.7.0** 和 **Claude Code 2.1.334** 为最低要求并跟进它们：Pi 中带图片的提示重新显示原文，对更早宿主的支持结束（这些宿主请继续使用 0.7.3）。**2026-12-03** 使用本地 fixture 在**未经修改的官方 Pi 1.7.0** 和 Claude Code CLI **2.1.334** 上验证，不改变偏好，也无需修改 Pi 核心。GitHub 与 npm 发布独立于本地验证，已有安装不会自动更新。详见[验证与边界](Hooks/translator/docs/testing.md#verification-record-for-074)（英文）。

- **提交前翻译。** 中文正文由单独的隔离请求翻译；英文原样放行。
- **上下文互不混淆。** 你的原文和中文回答都是仅供显示的记录，模型从不读取。
- **翻译前保护代码与数据。** 两个方向都先识别代码、公式、链接、文件名、路径和标识符，将其排除于语言判断之外，并在请求中遮蔽。字面量逐字节恢复；翻译后不再用语言审核或修复调用拦截保留的名称。
- **原文与译文一起显示。** Pi 在译后用户提示词真正送达后才显示中文原文，不再于 steer / follow-up 排队期间提前显示。Claude Code 保持原有的英文提示词下方同步展示，恢复会话后也会重新出现。
- **统一设置。** `/translator` 打开原生五项设置面板：输入、语言要求、输出、翻译模型和思考档位。原有开关栏与快捷键保持同步；模型和思考档位的修改只影响翻译器。
- **失败时保守处理。** 提示词无法翻译时不会被发送；回答无法翻译时，原回答保持不变。
- **复用已有成果。** 完全相同的提示词直接复用之前的译文，不再调用模型；更换翻译模型后仍可复用。

快速开始：

```sh
git clone https://github.com/Orbit-Labs-AI/Orbit-Tools.git "Orbit Tools"
cd "Orbit Tools/Hooks/translator"
./install.sh
```

然后重启 agent，并参阅 [Translator 使用指南](Hooks/translator/README.zh-CN.md#快速开始)了解命令和设置。[更新日志](Hooks/translator/CHANGELOG.zh-CN.md)列出了各版本的变化。

> 隔离不等于离线：待翻译的文本会发送给你配置的模型服务商，原文和译文以明文保存在本机。详见[数据与隐私](Hooks/translator/README.zh-CN.md#数据与隐私)。

### Orbit Cards

面向引用帖子和网页的笔记的 Obsidian 插件，原名 Tweet Card（插件 ID 仍为 `orbit-tweet-card`）。把链接单独粘贴成一行，它就变成一张卡片，实时预览和阅读视图都支持。

- **只在需要的地方显示卡片。** 单独成行的 X 帖子链接会变成卡片，标题为 `card` 的链接也是；句中的链接和代码里的链接保持普通链接，每张卡片的菜单都能把它变回链接。
- **完整、不裁切。** 作者、带链接的正文、按原始比例完整显示的图片、视频和 GIF、引用帖、链接预览、投票、X 文章和社区笔记。
- **也支持 GitHub 和网页。** Issue、拉取请求、仓库和提交（启用 Orbit Projects 时由它提供），以及显示标题和简介的其他 https 网页。粘贴网址时生成短链接。
- **可按需调整。** 带实时预览的设置页可以调整宽度、媒体高度、配色、密度、语言、卡片显示的内容以及缓存数量。
- **轻量、本地。** 没有依赖；套件的构建器从 `src/` 打包它的源码。只为接近可见区域的卡片发出请求，缓存只保存在你的设备上。

快速开始：

```sh
node "Orbit Tools/Obsidian/orbit-collab-core/build.mjs"
cd "Orbit Tools/Obsidian/tweet-card"
./install.sh /path/to/vault
```

然后在 **设置 → 第三方插件** 中打开 **Orbit Cards**。在运行 Orbit in Obsidian 团队协作版的团队笔记库（例如 TeamHub）中，由套件负责安装和更新。[Orbit Cards 使用指南](Obsidian/tweet-card/README.zh-CN.md)介绍用法和设置，[更新日志](Obsidian/tweet-card/CHANGELOG.zh-CN.md)列出了各版本的变化。

### Orbit Split View

面向与 AI Agent 共用仓库的 Obsidian 插件，原名 Split Explorer。文件列表分成 Human 和 Agent 两个区，放在三个窗格中：上栏和中栏各有一行图标，对应各自的一级文件夹，下方是 Agent 栏（选择两个列表布局时，Agent 区位于文件列表下方）。

- **不新建文件夹。** 两个区都显示仓库里真实的文件夹，各自只列出本区的文件以及通往它们的文件夹。
- **按属性或规则归类。** 带有 `workspace: agent` 的笔记进入 Agent 区；写法同 `.gitignore` 的规则可以把文件夹和其他文件送进 Agent 区。其余都在 Human 区。
- **用分层代替成堆的文件夹。** 上栏和中栏各用自己的一级文件夹图标，把其中一个作为该栏的根列出，不影响另一栏；名称以日期开头的项目从新到旧排列；在成员根目录（`团队`）中，你自己的文件夹会展开。由 `record:` 和 `audit:` 行指定的记录以及 AI 审计与调研不出现在列表中，由标题栏的两个按钮打开各自的视图。
- **拖动与 Obsidian 一致。** 把文件或文件夹拖到列表中的文件夹上，或拖到文件夹的图标上，它们会在磁盘上移入该文件夹并更新链接，并留在放下时所在的区。拖到 Agent 图标上（两个列表布局中是分区标签），或右键 → **移到 Agent 区**，则只改变所属分区。Agent 设置这个属性，就能自己归类笔记。
- **归档保留原目录结构。** 拖进 `Archive`（或从右键菜单归档）的条目会移到 `Archive/<原路径>`，复用已有的归档文件夹；不会重复创建文件夹，每次拖放都可撤销。
- **隐藏项放在 Agent 区。** `.claude`、`.agents`、`.github` 等名称以点开头的文件和文件夹默认显示在 Agent 区；每一项都可以改放到任意一个区，或者隐藏。
- **可共享、可撤销。** 仓库规则保存在 `.split-explorer`，更改记录和还原点保存在 `.split-explorer-history/`。用 Git 跟踪这些文件即可共享；撤销会保护后来的编辑，恢复前会显示预览。
- **仍是 Obsidian 的文件列表。** 右键呼出的“本栏选项”（新建文件夹、支持日期前缀识别的排序规则、全部折叠、全部展开、自动定位当前文件）、支持原生文件夹右键菜单的 26 px 横向滚动目录图标、带文件夹高亮的拖放、重命名和 Iconic 图标在每个视图中都可用。
- **属于 Orbit 套件。** 与 Orbit 插件一起使用时，它跟随 Identity 的界面语言和成员的 GitHub 登录名（也用来展开成员自己的文件夹），Orbit Sync 的团队设置（例如维护者对隐藏项的选择）会同步到每台设备；单独使用时与以前一样。

快速开始：

```sh
node "Orbit Tools/Obsidian/orbit-collab-core/build.mjs"
cd "Orbit Tools/Obsidian/split-explorer"
./install.sh /path/to/vault
```

然后在 **设置 → 第三方插件** 中打开 **Orbit Split View**。[Orbit Split View 使用指南](Obsidian/split-explorer/README.zh-CN.md)介绍规则、设置和限制，[更新日志](Obsidian/split-explorer/CHANGELOG.zh-CN.md)列出了各版本的变化。

### Orbit in Obsidian 团队协作版插件

十个独立插件基于 [`Obsidian/orbit-core`](Obsidian/orbit-core/README.zh-CN.md)（零依赖共享运行时、UI 组件、独立注入样式层、构建打包器与 CLI 传输层）与 [`Obsidian/orbit-collab-core`](Obsidian/orbit-collab-core/README.zh-CN.md)（版本化协作协议、构建入口与本地 Agent 路由）协同工作。Identity 提供署名、目录权限规则与提醒，Board 提供多视图任务协同，Decisions 提供去中心化投票，Comments 提供页边便签讨论与 Git 变更轨，Notify 将 Git 动态和收件箱接入系统横幅并提供经校准的团队活跃度面板，Sync 通过 Git 提交、合并并推送笔记库并共享团队配置，Orbit Split View 把文件列表分为 Human 区和 Agent 区，Diagrams 用主题的颜色绘制 Mermaid 图表并适应所在空间，Orbit Cards（原名 Tweet Card）把 X 帖子、GitHub 条目和网页显示为卡片，Orbit Projects 通过零配置 Git 身份自动匹配把项目文件夹绑定到 GitHub 仓库。Git 分发不可变事件文件及每个插件自包含 `orbit-core-styles` 样式层的三个构建文件（`main.js`、`manifest.json`、`styles.css`）。身份、设备绑定和投递回执留在各设备上；同一 GitHub 账号在各处都应一致的内容（已读、已归档的待办、提醒回执、打开的标签页）作为账号状态跟随该账号到它的每台设备。

Comments 以正文旁页边的便签显示讨论，无需右键即可显示选区操作，实时渲染 Markdown／LaTeX，重叠作者的身份色下划线分层显示，并在文档、任务、决策线程间共享赞同／不赞同、回复和解决状态。建议快捷键：**Mod+Shift+M**。不确定的来源映射会被拒绝，而不是猜测。Notify 只读不写地读取 Git 历史：其他成员提到你（包括 `@all`）、评论或编辑你写的内容或你的页面、回复你或记录决策结果时，合并弹出一个原生横幅；它还投递提醒和 Agent 审阅请求，合并连续更新，支持延后，且不回退到居中弹窗。可见性仍由权限和专注模式控制。同一账号的每台设备显示相同的动态历史，新设备会安静地载入最近 30 天的动态。成员仍在编辑某个章节时，文字在几秒内同步，但通知会等到编辑完成后才发出，其他人会在笔记上看到“@x 正在编辑”。插件设置是从维护者设备共享的团队设置并即时生效，维护者的侧栏在启动时成为团队布局，冲突以从你的角度出发的简洁卡片显示（**保留我的** · **用 @x 的** · **两者都保留**）。安装新版本后，每位成员都会收到附带可复制 Agent 提示词的更新待办。**验收尚未完成：**2026-10-20 的隔离 Obsidian 检查已通过，但系统横幅的实际显示、Windows 及真实双设备同步仍未验证；详见[验收记录（英文）](docs/orbit-upgrade-verification.md)。

十个插件都默认使用简体中文，可在 Identity 中选择 English。新的正式任务保留原文，存储在个人 Markdown 文档中；权限属于本地协作保护，不是仓库访问控制。

完整产品指南与技术契约请参阅 **[Orbit Tools 文档库](docs/README.md)**：[简体中文产品指南](docs/human/zh-CN/orbit-collab/index.md)、[English Product Guides](docs/human/en-US/orbit-collab/index.md) 与 [Agent 与工程规范（英文）](docs/agent/orbit-collab/README.md)。

这些插件作为套件 **Orbit in Obsidian 团队协作版** 一起发布，最新正式版本为 **0.0.9**（Identity、Board、Decisions 为 0.0.9；Comments、Notify、Sync 为 0.0.8；Orbit Split View 为 0.0.7；Diagrams 为 0.0.2；Orbit Cards 为 0.0.5；`orbit-collab` 分支 **0.1.0-dev.12** 开发构建中的第十个插件 Orbit Projects 为 0.0.1）。每次发布的套件版本和各插件版本记录在 [`suite.json`](Obsidian/orbit-collab-core/suite.json)；插件只在发布的文件有变化时升版本（[版本规则（英文）](docs/releases.md#orbit-collab-versions)）。本实现借鉴 Linear／Notion 的交互方式，不是完整功能替代。Git 身份不是认证，同步不是实时的，结论须由所有者明确记录。[共享设计、参考、构建、检查和信任边界](Obsidian/orbit-collab-core/README.zh-CN.md)说明了具体限制。无需下载依赖即可构建并检查：

```sh
pnpm --dir Obsidian/orbit-collab-core run build
pnpm --dir Obsidian/orbit-collab-core test
```

测试命令先确认已提交的插件包与源码一致，再一次运行两个核心和全部十个插件的离线测试（[开发约定（英文）](Obsidian/orbit-collab-core/docs/development.md#testing-rules)）。

只对已授权的笔记库运行安装程序。从 0.1.0 起，发布版附带一步安装程序：在发布页下载 `orbit-installer-macos-linux.zip` 或 `orbit-installer-windows.zip`，解压后打开 **Install-Orbit.command**（macOS）、**Install-Orbit.cmd**（Windows）或 `install.sh`（Linux）。它从 Obsidian 已知的笔记库中选择目标，写入之前用发布版的 `SHA256SUMS` 核对每个下载的文件，保留各插件的 `data.json`，不需要管理员权限，任何一步失败都会把笔记库恢复原样（[详情](Obsidian/orbit-collab-core/README.zh-CN.md#构建安装与分发)）。校验和与压缩包来自同一个发布版，因此只能说明下载完整无损，不能证明发布者是谁。发布版还以 `<插件 ID>-<版本>.zip` 附带每个插件的构建文件；未上架 Community Plugins。

### Orbit in Obsidian 个人效率版

给个人笔记库用的五个插件：Orbit PDF（按屏幕上的外观导出 PDF，保留中文）、Orbit Board（任务和审阅）、Orbit Notify（待办、到期横幅、Agent 发来的通知，以及列出库内改动、带统计面板的 **个人动态**）、Orbit Split View，以及它们背后的记录服务。所有任务、审阅和通知都属于使用这个库的那一个人，所以其中不出现任何人名：没有账号，没有 `@`，没有多人共用的功能。库不必是 Git 仓库，任何插件都无法启动进程，同步继续用你现有的方案。插件在库里保存的内容都在 `Orbit/` 这一个文件夹里。一个库要么运行 Orbit in Obsidian 个人效率版，要么运行 Orbit in Obsidian 团队协作版，不能同时运行。

[**0.0.8**](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/orbit-personal-v0.0.8) 是当前版本。从 0.0.2 起，Orbit in Obsidian 个人效率版有自己的源码；它源自 Orbit Collab 0.1.0-dev.6，此后不再跟随它。

```sh
cd "Orbit Tools/Obsidian/orbit-personal"
node build.mjs
node install.mjs "/path/to/your vault" --enable
```

[Orbit in Obsidian 个人效率版说明](Obsidian/orbit-personal/README.zh-CN.md)介绍每个插件的功能、插件在库里写入的内容、设置和限制；[设计说明](Obsidian/orbit-personal/docs/design.md)（英文）记录产品和存储的规则。

### Pi Metrics

本地 Pi 扩展：活动 TTFT 跨工具轮次保持不变，有效 TPS 用报告的输出量（包含推理）除以首次观测到 token 至响应完成的时间来估计解码速度，排除每个请求的 TTFT，并另行显示实时近似已观测流速率。性能优先单行布局也显示显式接入的子／其他智能体 TTFT／TPS。自带 subagent 详情只有用量、没有请求时钟；调度器接入文档所述桥接前，这些报告仍只显示用量，绝不用父工具总耗时替代。带版本的会话记录保留逐请求、活动／工具计时及所有采样点，不降采样、不额外调用模型。页脚显示上下文、缓存及原生全会话用量／费用，性能跟随当前分支。无法观测的隐藏思考细节保持未知：这些是客户端观测估计，不是精确的服务端 TTFT 或解码速度测量。

**0.0.11** Antigravity/agy 桥接模型（ACP 与 `-p`/stream-json）可从 Pi 模型注册表解析标准价目表计费（不给免费本地模型计费），排除合成 ACP Gate-B `toolUse` 估算，并在停靠 `toolUse` 回合期间于页脚和 `/metrics` 中保留当前分支最近一次真实缓存命中率。

需要 Pi 1.1.0+ 和 Node.js 22.19+；候选版使用未经修改的官方 Pi 1.5.1 和 1.5.0 SDK 检查。宿主 peer 依赖由 Pi 提供，不内置 Pi，无需单独安装依赖或构建。已为以 `@orbit-labs-ai/pi-metrics` 名称进行**首次公开 npm 分发**及 GitHub 发布做好准备，尚未确认发布完成。维护者验证 npm 可获取后：

```sh
pi install npm:@orbit-labs-ai/pi-metrics@0.0.11
```

该版本已固定。发布前，或从仓库根目录单次试用源码：

```sh
pi -e ./Pi/pi-metrics/index.ts
```

现有本地副本不会自动更新：切换到 npm 前，请在空闲时移除其精确注册项，或在切分支工作目录之外注册全新的稳定副本。不要加载两份。白名单 npm tarball 包含 `translator.ts` 和本地 MIT 许可证，不含测试、日志、个人运行数据、生成的宿主声明或打包依赖。安装／卸载、指标定义、页脚冲突、隐私和验证边界见 [Pi Metrics 使用指南](Pi/pi-metrics/README.zh-CN.md)，版本历史见[更新日志](Pi/pi-metrics/CHANGELOG.zh-CN.md)。

### Rich Markdown（richmd）

**Rich Markdown 0.0.14** 清除全部 TypeScript 模块、ESM worker 与辅助脚本中的剩余静态分析错误与警告（改用惰性 `DOMParser` 解析 SVG、静态字面量正则、显式 `URL`/`JSON.parse` 校验与 `WeakKey` 表面钩子），并完整保留 0.0.13 的直接 Rex Kitty 图形与 `[Image #N]` 富输入支持。

[Rich Markdown **0.0.7**](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/rich-markdown-v0.0.7) 新增以块为单位、进入时展开源码的富输入、本地列表／配对／数学补全，可选的独立草稿预览区，以及带缩放／平移查看器的完整引擎 Mermaid／图像预览。Mermaid 使用已安装的本地 Chrome／Chromium，不下载浏览器；像素预览需要直接运行 Ghostty／Kitty。支持全屏滚轮／按钮与键盘控制，不支持原生捏合。渲染仍只影响显示；输入辅助会显式编辑草稿文字。真实终端图形、IME 和 Linux 执行仍未验证。

已有安装不会自动更新。从 **0.0.10**、**0.0.9**、**0.0.8**、更早发布版或**本地 0.0.7 候选快照**升级时，请选择 [npm 迁移](Pi/rich-markdown/README.zh-CN.md#npm-安装与升级)或[全新目录源码升级](Pi/rich-markdown/README.zh-CN.md#从-006-或本地-007-快照升级)。只移除／替换旧登记，保留过滤条件和旧稳定源码以便回滚，不要同时加载两份。升级受管理 npm 副本前先停止使用它的会话。相同的本地版本号不能证明已安装发布版功能或修复；不带参数的 `pi update` 更新的是 Pi 本身，不只是本扩展。

0.0.6 提供的只读状态覆盖层及需要显式批准的引导式安装仍然可用。首次仓库源码 **0.0.4** 导入到 `Pi/rich-markdown`。原始本地 README 记载了 0.0.1–0.0.3，但没有可用的独立快照；这些版本只保留为文档历史，不编造标签。npm **0.0.14** 发布后，可通过 Pi 默认 npm 后端首次安装（先检查是否已有登记）：

```sh
pi list
npm_config_ignore_scripts=true pi install npm:fhgs-pi-rich-markdown@0.0.14
```

npm 包不含测试、开发／安装器脚本、凭据、历史或日志；引导式安装器和完整锁定依赖仍可通过源码快照使用。这些命令要求对应版本已经发布；准备本次发布不会发布包或改变正在使用的安装。仓库外的 npm／源码安装、升级与移除、`/rich-markdown` 命令、本地图像自动读取、隐私、兼容性及视觉测试边界见 [Rich Markdown 使用指南](Pi/rich-markdown/README.zh-CN.md)；完整的已记录版本演进见[更新日志](Pi/rich-markdown/CHANGELOG.zh-CN.md)。

### Pi Antigravity

**Pi Antigravity 0.0.1**（`@orbit-labs-ai/pi-antigravity`）是 Orbit Labs 独立维护的 Pi Antigravity（`agy`）Provider，支持官方 ACP（`agy acp`，默认）与 `stream-json` 引擎，基于 `@estebanforge/pi-antigravity-bridge@1.17.2` 分叉并通过 [docs/upstream.md](Pi/pi-antigravity/docs/upstream.md)（英文）选择性跟踪上游更新。它在桥接工具返回时实时将 Pi 回合中 steering（文本与图片）直接注入当前回合，原子无损迁移旧版 `~/.pi/agent/antigravity-bridge/` 配置而不覆盖或删除原文件，并提供 `/agy` 控制命令与 `AskAntigravity` 委派工具。

请在经常切换分支的仓库目录外安装发布副本（例如 `~/.local/share/orbit-tools/pi-antigravity-0.0.1`），并在 `~/.pi/agent/settings.json` 中仅保留一个 Antigravity provider。安装、迁移、配置、隐私与卸载说明见 [Pi Antigravity 使用指南](Pi/pi-antigravity/README.zh-CN.md)，版本记录见[更新日志](Pi/pi-antigravity/CHANGELOG.zh-CN.md)。

## 仓库结构

规范的 GitHub 仓库名和检出目录名分别为 `Orbit-Labs-AI/Orbit-Tools` 和 `Orbit Tools`：Orbit Labs 的本地文件夹用空格分词，GitHub 名称保留连字符。旧的小写 GitHub 链接仍可解析；已有的 `Orbit-Tools` 检出目录直接改名，不要再建第二份。

```text
Orbit Tools/
├── README.md、README.zh-CN.md   # 本概览的英文与简体中文版本
├── CONTRIBUTING.md              # 贡献方式与文档规范
├── AGENTS.md                    # 给在本仓库工作的 AI coding agent 的说明
├── LICENSE                      # MIT 许可证
├── Hooks/
│   └── translator/              # Translator：源码、安装器、文档与测试
├── Obsidian/
│   ├── orbit-core/              # 共享基础层：运行时、UI 组件、样式层、打包器与 CLI 传输
│   ├── orbit-collab-core/       # 套件清单、共享协议、构建入口与本地 Agent 路由
│   ├── orbit-identity/          # 身份、成员卡片、目录负责人规则与新笔记署名
│   ├── orbit-board/             # 共享多视图任务看板与讨论
│   ├── orbit-decisions/         # Markdown 投票和决策管理
│   ├── orbit-comments/          # 页边便签、讨论线程、回应及 Git 变更轨
│   ├── orbit-notify/            # Git 动态、原生桌面横幅、通知收件箱与团队活跃度统计
│   ├── orbit-sync/              # 桌面端 Git 同步、合并与共享插件设置
│   ├── orbit-personal/          # Orbit Personal：给个人笔记库用的五个插件，有自己的源码
│   ├── orbit-projects/          # Orbit Projects：把项目文件夹绑定到 GitHub 仓库
│   ├── diagrams/                # Diagrams（Orbit Collab 插件）：源码、安装器与文档
│   ├── split-explorer/          # Orbit Split View：源码、安装器、文档与测试
│   └── tweet-card/              # Orbit Cards，原名 Tweet Card：源码、安装器、文档与测试
├── Pi/
│   ├── pi-antigravity/          # Antigravity（agy）ACP／stream-json Provider 与实时回合中 steering
│   ├── pi-metrics/              # Pi 请求指标、终端页脚、指南与测试
│   ├── pi-notify/               # macOS 通知与 Pi 适配器
│   └── rich-markdown/           # 丰富 Markdown／公式、本地输入辅助与私密预览
├── scripts/                     # 发布规则检查与离线测试
└── docs/                        # 中英双语产品指南（human/zh-CN、human/en-US）、Agent 规范与 releases.md
```

每个工具都自成一体，内部结构见 [docs/README.md](docs/README.md) 或各自的文档，例如 [Translator 架构](Hooks/translator/docs/architecture.md)（英文）。运行时数据，包括个人配置、翻译历史、会话日志和自动生成的类型声明，都保留在本机，并被 Git 忽略。

## 开发

Translator 需要 Node.js 22.19 或更高版本，没有需要安装的 npm 依赖：

```sh
cd Hooks/translator
npm run test:all
```

测试使用本地模型 fixture，从不产生付费模型调用。集成测试会运行本机安装的真实 Pi 和 Claude Code；缺少其中一个时，相应测试会跳过并如实报告为跳过，而不是通过。完整测试矩阵及当前版本记录的测试结果见[测试文档](Hooks/translator/docs/testing.md)（英文）。

Orbit Cards 的测试同样需要 Node.js 22.19 或更高版本；它们加载源码模块，使用合成的 fixture，从不访问网络：

```sh
cd Obsidian/tweet-card
npm test
```

Diagrams 没有第三方 npm 依赖，由 `Obsidian/orbit-collab-core/build.mjs` 从 `src/` 打包生成 `main.js`；离线检查需要 Node.js 22.19 或更高版本。渲染效果同时在隔离的测试库中检查，详见其[开发与测试](Obsidian/diagrams/README.zh-CN.md#开发与测试)一节：

```sh
cd Obsidian/diagrams
npm test
```

Orbit Split View 的测试同样需要 Node.js 22.19 或更高版本；它们使用模拟的仓库，不需要 Obsidian：

```sh
cd Obsidian/split-explorer
npm test
```

Pi Metrics 使用离线核心、真实 SDK 本地 provider，以及渲染器／生命周期 fixture，不产生付费调用。在仓库根目录执行：

```sh
npm --prefix Pi/pi-metrics test
npm --prefix Pi/pi-metrics run typecheck
npm --prefix Pi/pi-metrics run test:package
```

打包检查覆盖 dry-run／实际 tarball 内容及隔离 SDK 加载，不执行安装或调用 provider。npm 包不包含测试和开发脚本。缺少 Pi 时，依赖宿主的测试会跳过；真实 fullscreen／regular 终端测试还需要 macOS／Linux 上的 tmux。可用 `npm --prefix Pi/pi-metrics run test:cli` 单独运行隔离的安装／卸载、JSON、重载与终端检查。类型检查需要 Pi SDK 和现有 TypeScript 编译器。[测试说明](Pi/pi-metrics/README.zh-CN.md#开发与测试)涵盖 `PI_SDK_PATH`、`PI_TSC_PATH`、本机已验证结果，以及尚待完成的桌面终端／provider 验证。

Rich Markdown 完整测试要求 macOS／Linux、已安装的 Pi SDK 及其自身的 TUI；使用 `PI_SDK_PATH` 选择 Pi 1.5.0 及可用的旧回归宿主，不以宿主版本号限制；缺少必需的宿主测试依赖时会失败，而非跳过。不使用付费模型或个人设置：

```sh
cd Pi/rich-markdown
npm ci --ignore-scripts --legacy-peer-deps
npm run check
npm test
npm audit --omit=dev
```

宿主路径覆盖方式及尚需进行的视觉／平台检查见其[验证指南](Pi/rich-markdown/README.zh-CN.md#验证)。

Pi Antigravity 使用基于本地 Pi SDK 的严格类型检查、离线 steering／运行时／打包单元测试及依赖审计，不产生付费 API 调用：

```sh
cd Pi/pi-antigravity
npm ci --ignore-scripts --legacy-peer-deps
npm run typecheck
npm test
npm audit --omit=dev
```

`PI_SDK_PATH`／`PI_TSC_PATH` 路径覆盖及上游选择性跟踪说明见其[开发、测试与验证](Pi/pi-antigravity/README.zh-CN.md#开发测试与验证)。

仓库发布规则测试：`node --test scripts/release-policy.test.mjs`。

## 分支与发布

使用独立长期分支：`translator`、`pi-antigravity`、`pi-metrics`、`pi-notify`、`rich-markdown`、`orbit-personal`、`orbit-collab`（十个 Orbit in Obsidian 团队协作版插件及其核心；Orbit Split View 从套件 0.0.3 起、Diagrams 从套件 0.0.5 起、Tweet Card（现名 Orbit Cards）从套件 0.0.6 起、Orbit Projects 从 0.1.0 开发版起在这里发布；原来的 `split-explorer`、`diagrams` 和 `tweet-card` 分支已于 2026-10-29 删除）。原 `wechat-gateway` 已于 2026-11-20 拆分迁移至独立仓库 `Orbit-Labs-AI/Orbit-Durable`。短期分支合并进 `main` 后即删除。任何发布都不得混入其他工具的未发布改动。日常改进在各自分支勤提交；只有通过测试的版本发布 PR 才进入 `main`，用 merge commit 保留记录，再创建 `<工具>-v<版本>` 标签及 GitHub Release。Agent 默认**只递增补丁位**，minor/major 必须获得对具体版本的明确授权，详见[发布检查与授权流程](docs/releases.md)（英文）。后台服务不要直接使用经常切换分支的工作目录。

## 参与贡献

提交 issue 或 pull request 之前，请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)（英文）。简而言之：保持每个工具自成一体，附带可运行的测试，不把个人数据提交进仓库，并同步更新中英文文档。以由多个小提交组成的小型 pull request 推进工作，把每项变化写入工具的更新日志，发布时只提升版本号的最后一位；详见[设计与迭代准则](CONTRIBUTING.md#design-and-iteration-guidelines)（英文）。

## 许可证

[MIT](LICENSE) © 2026 Orbit Labs。
