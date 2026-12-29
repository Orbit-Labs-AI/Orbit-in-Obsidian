<!-- markdownlint-disable MD033 MD041 -->
<p align="center">
  <a href="https://github.com/Orbit-Labs-AI"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/orbit-mark-paper.svg"><img src="docs/assets/readme/orbit-mark-ink.svg" alt="Orbit Labs" width="57" height="44"></picture></a>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://github.com/Alphainfix/AlphainO"><img src="docs/assets/readme/alphaino-mark.svg" alt="AlphainO" width="46" height="46"></a>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://obsidian.md/"><img src="docs/assets/readme/obsidian-logo-gradient.svg" alt="Obsidian" width="44" height="44"></a>
</p>

<h1 align="center">Orbit in Obsidian</h1>

<p align="center">一个 Obsidian 插件，把任务、原文旁评论、审阅与决策、同步、导出以及内置 Agent AlphainO 放进由普通 Markdown 文件组成的仓库里。</p>

<p align="center">
  <a href="Obsidian/orbit/manifest.json"><img alt="manifest.json 中的开发版本" src="https://img.shields.io/badge/version-dev%20build%20(manifest.json)-5f6b6f?style=flat-square"></a>
  <a href="LICENSE"><img alt="MIT 许可" src="https://img.shields.io/badge/license-MIT-4f6d7a?style=flat-square"></a>
  <a href="https://obsidian.md/"><img alt="Obsidian 1.15+" src="https://img.shields.io/badge/Obsidian-1.15%2B-3f4650?style=flat-square"></a>
  <a href="#平台与系统要求"><img alt="平台 macOS Windows iOS iPadOS" src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20iOS%20%7C%20iPadOS-5f6b6f?style=flat-square"></a>
  <a href=".github/workflows/verify.yml"><img alt="PR 检查工作流" src="https://img.shields.io/badge/checks-PR%20checks-4f6d7a?style=flat-square"></a>
  <a href="README.md"><img alt="语言 英文与简体中文" src="https://img.shields.io/badge/languages-EN%20%7C%20%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-5f6b6f?style=flat-square"></a>
  <a href="CONTRIBUTING.zh-CN.md"><img alt="欢迎提交拉取请求" src="https://img.shields.io/badge/PRs-welcome-4f6d7a?style=flat-square"></a>
</p>
<!-- markdownlint-enable MD033 MD041 -->

[English](README.md) | 简体中文

Orbit in Obsidian 由 Orbit Labs 制作。Obsidian 的开发方没有参与，也没有为它背书。当前版本（见 [`Obsidian/orbit/manifest.json`](Obsidian/orbit/manifest.json)）是开发中的测试版本：请只装在新建的空测试仓库里，不要装进存有真实笔记的仓库。

<!-- markdownlint-disable-next-line MD033 -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/board-desktop-dark.png">
    <img src="docs/assets/readme/board-desktop-light.png" alt="Orbit in Obsidian 桌面端任务看板，展示合成测试任务、视图切换和状态计数" width="840">
  </picture>
</p>

<!-- markdownlint-disable-next-line MD033 -->
<p align="center"><sub>开发构建中的任务看板（合成仓库数据，2026-12-29 截取）。</sub></p>

## 核心功能

同一个安装包既适合个人仓库，也适合团队仓库；个人使用时隐藏团队控件。下表区分本分支已接入的功能与仍在开发或计划中的部分。

| 方向 | 本分支已接入 | 开发中或计划中 | 指南 |
| --- | --- | --- | --- |
| 任务与看板 | 从看板或笔记复选框新建任务，在列表、表格、分列和依赖图之间切换，支持重复规则、前置任务、项目和默认一周后截止日期，归档与删除支持撤销。 | 窄屏布局细节以及部分旧版行为迁移。 | [管理任务](docs/guide/tasks.zh-CN.md) |
| 讨论与提及 | 对选中的字词、多段原文或整篇笔记发起评论，重启后保留未发送草稿，用 `@` 提及成员或 AlphainO，并在收件箱与通知设置中处理到期任务和回复。 | 团队消息板与动态记录模块已在分支中实现，尚未接入本分支。 | [写评论](docs/guide/comment.zh-CN.md)、[待处理](docs/guide/waiting.zh-CN.md) |
| 审阅与决策 | 把笔记提交审阅并跟踪通过、要求修改和签收后的再次编辑；创建个人决策或团队投票，支持截止时间、法定人数和关联任务处理。 | 剩余的团队投票与审阅边界场景。 | [做决定](docs/guide/decide.zh-CN.md)、[审阅 Agent 笔记](docs/guide/agent-notes.zh-CN.md) |
| 日历与统计 | 日历视图按日期、逾期和未设日期展示任务，支持节假日配置与导出文件；统计模块已接入活跃度、任务和写作统计。 | 剩余统计视图与交互检查。 | [日历](Obsidian/orbit/src/modules/calendar/features.ts)、[统计](Obsidian/orbit/src/modules/metrics/features.ts) |
| 写作与导出 | 统一富文本输入、Mermaid 示意图与热力图，以及同一窗口中的 PDF 和 Word（`.docx`）导出。 | Markdown 导出、链接卡片、笔记属性、交互块、模板、引用和检查规则已在分支开发或列入计划。 | [写作](docs/guide/write.zh-CN.md)、[示意图](docs/guide/diagrams.zh-CN.md)、[导出](docs/guide/export.zh-CN.md) |
| 同步与历史 | Obsidian Sync 状态与冲突处理、删除与私有文件夹保护，以及桌面端通过私有 `refs/orbit/` 引用运行的 Git 同步和实时备份。 | 笔记级历史时间线处于设计与开发阶段。 | [同步](Obsidian/orbit/src/modules/sync/README.zh-CN.md) |
| AlphainO | 内置 Agent，使用你自己的 Anthropic、OpenAI 或 Google API 密钥在笔记、评论和任务中原地回答，支持费用限额和发送前确认。 | 真实模型服务商尚未实测，目前仅用替身测试；订阅登录、全仓库语义搜索和记忆功能正在开发或计划中。 | [Agent 账号](Obsidian/orbit/src/modules/auth/README.zh-CN.md) |
| 人与 Agent 共用同一操作 | 按钮、命令和 Agent 工具调用经过同一份操作清单和权限检查；投票、批准、定论和验收由人确认，每次写入都记录发起者。 | 补全其余模块的工具覆盖与 Agent 技能说明。 | [内核说明](Obsidian/orbit/src/kernel/README.zh-CN.md) |

在提交 `97a62ee93` 上，65 个计划模块中已有 37 个接入 [`Obsidian/orbit/src/modules/index.ts`](Obsidian/orbit/src/modules/index.ts)。早期团队协作插件与个人插件正在合并进这一个安装包：已登记的 1,270 项旧功能中，638 项已在新包中声明（258 项已在 Obsidian 内实际走查），597 项仍在迁移。

## 为什么这样设计

- 笔记始终是仓库里的普通 Markdown 文件。Orbit 把自己的结构化记录放在 `Orbit/log/` 和 `Orbit/private/log/` 里；停用插件不会删除你的笔记。
- 默认本地优先。任务、评论、决策、审阅和导出都不依赖 Orbit 服务器；未发送的草稿和本地索引保存在仓库之外、这台设备的 IndexedDB 里。
- 同步方式可选。可以配合 Obsidian Sync，也可以在电脑上启用 Git 同步与实时备份，或者完全不同步。
- 一个插件同时服务个人和团队。单独使用时隐藏成员列表、分配控件和投票规则，不再需要从两套安装包里二选一。

## 三步安装

> 当前开发版本只能装在新建的空测试仓库里。不要放进存有真实笔记的仓库，也不要与旧版 Orbit 插件同时启用。

1. 解压发布压缩包，得到包含 `main.js`、`manifest.json` 和 `styles.css` 的 `orbit` 文件夹；也可以在安装 Node.js 22.19 或更新版本后从源码构建：

   ```sh
   npm ci --ignore-scripts && npm run build
   ```

   构建产物位于 `Obsidian/orbit/dist/`。
2. 把包含上述三个文件的 `orbit` 文件夹放进 `<vault>/.obsidian/plugins/`。
3. 打开 Obsidian，进入“设置 → 第三方插件”，退出受限模式，重新加载插件，然后启用 Orbit in Obsidian。

完整图文步骤与首次启动窗口见[开始使用 Orbit](docs/guide/start.zh-CN.md)。

## 上手前十分钟

打开命令面板（macOS 按 `Cmd+P`，Windows 和 Linux 按 `Ctrl+P`），输入 `orbit`：

1. 选择 **打开看板**，点 **新建任务**，输入标题（截止日期默认填为一周后），再点 **新建**。
2. 打开任务，推进状态或标为完成，再点提示里的 **撤销**，确认修改能完整退回。
3. 在笔记里选中几个字，运行“评论选中的文字或整篇笔记”，写一条评论，再留一条未发送回复，重启后确认草稿仍在。
4. 运行 **新建决策**，填写两三个选项，选定其中一项并作出决定。
5. 打开一篇笔记，运行“提交审阅”，查看页面顶部的审阅栏。
6. 运行“导出这篇笔记”，选择 PDF 或 Word 文档。
7. 可选：打开设置，进入 Orbit in Obsidian 的 Agent 页，连接 Anthropic、OpenAI 或 Google API 密钥并同意发送条款，在一篇测试笔记里输入 `@AlphainO` 提问。

## 平台与系统要求

Orbit 需要 Obsidian `1.15.0` 或更新版本（`isDesktopOnly: false`）。从源码构建需要 Node.js `>=22.19.0`；GitHub 工作流使用 Node.js `26`。Obsidian 社区插件目录不允许插件名称包含“Obsidian”，提交审核前会调整显示名称。

| 平台 | 最低要求 | 当前验证状态 |
| --- | --- | --- |
| macOS | Obsidian `1.15.0` 或更新版本 | 已在 Obsidian `1.16.2` 中测试（桌面端、中英文、浅色与深色）。 |
| Windows | Obsidian `1.15.0` 或更新版本 | 已检查安装、重启与崩溃恢复，已配置 CI 工作流；完整交互走查进行中。 |
| iPhone（iOS） | iOS `17.4+`（ES2024、Web Locks）及 Obsidian `1.15.0+` | 已在 Obsidian 手机模式检查；真机验证待完成。 |
| iPad（iPadOS） | iPadOS `17.4+`（ES2024、Web Locks）及 Obsidian `1.15.0+` | 已在 Obsidian 平板模式检查；真机验证待完成。 |
| Linux | Obsidian `1.15.0` 或更新版本 | 尚未在 Obsidian 桌面端验证。 |
| Android | 较新 WebView（ES2024、Web Locks） | 暂缓测试，暂无设备验证记录。 |

<!-- markdownlint-disable-next-line MD033 -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/board-phone-dark.png">
    <img src="docs/assets/readme/board-phone-light.png" alt="Orbit in Obsidian 在 390 px 手机宽度下的任务看板（合成测试数据）" width="240">
  </picture>
</p>

<!-- markdownlint-disable-next-line MD033 -->
<p align="center"><sub>390 px 视口下的任务看板（合成仓库数据，2026-12-29 截取）。</sub></p>

## 内部结构

<!-- markdownlint-disable-next-line MD033 -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/architecture-zh-dark.svg">
    <img src="docs/assets/readme/architecture-zh-light.svg" alt="Orbit in Obsidian 架构图：成员操作、命令和 AlphainO 经统一操作与权限层进入共享与私密记录、本机 IndexedDB 与钥匙串、同步载体以及模型 API 边界" width="680">
  </picture>
</p>

界面按钮、命令和 AlphainO 的工具调用都先经过同一层操作与权限检查，再写入任何记录。这一层负责可见性判断、预览确认、撤销以及“最终决定由人作出”的规则。个人仓库使用 Obsidian Sync 时，`Orbit/private/` 会同步到你自己的其他设备；团队仓库使用 Obsidian Sync 时，私密记录留在写入它的那台设备上。模块边界和构建命令见[开发包说明](Obsidian/orbit/README.zh-CN.md)和[内核说明](Obsidian/orbit/src/kernel/README.zh-CN.md)。

## 隐私说明

1. 笔记始终是仓库中的 Markdown 文件；Orbit 记录存放在 `Orbit/log/`（共享）和 `Orbit/private/log/`（私密），未发送草稿保存在仓库外、这台设备的 IndexedDB 中。
2. 分目录存放不等于加密：共享仓库或其 Git 历史会暴露 `Orbit/private/` 中曾经写入的内容；团队仓库使用 Obsidian Sync 时，私密内容只留在当前设备上。
3. 网络请求和子进程默认关闭，只有在启用 Git 同步、GitHub 或 AlphainO 等需要联网的功能时才开启。
4. 模型 API 密钥只写入 Obsidian 的设备钥匙串（同一仓库的其他插件也可读取），不会进入仓库或参与同步；只有在你同意发送条款并处于每月估算限额内时，提问才会直连所选服务商。
5. 可选使用数据代码位于开发分支，对应监听 `127.0.0.1` 的维护者接收程序；当前服务器未开放，展示开关前不会发送任何数据，提交社区目录的构建也会完全剔除该代码。

## 文档、路线图与社区

| 主题 | 链接 |
| --- | --- |
| 使用指南（个人） | [docs/README.zh-CN.md](docs/README.zh-CN.md) |
| 团队指南 | [docs/team.zh-CN.md](docs/team.zh-CN.md) |
| 维护者指南 | [docs/maintainers.zh-CN.md](docs/maintainers.zh-CN.md) |
| 设置说明 | [docs/guide/settings.zh-CN.md](docs/guide/settings.zh-CN.md) |
| 加入团队 | [docs/guide/join.zh-CN.md](docs/guide/join.zh-CN.md) |
| 开发包与构建说明 | [Obsidian/orbit/README.zh-CN.md](Obsidian/orbit/README.zh-CN.md) |
| 路线图与里程碑 | [开发里程碑 1](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1) |
| 版本发布与更新日志规则 | [docs/releases.zh-CN.md](docs/releases.zh-CN.md) |
| 参与贡献 | [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md) |
| 编程 Agent 规则 | [AGENTS.zh-CN.md](AGENTS.zh-CN.md) |
| 行为准则 | [.github/CODE_OF_CONDUCT.md](.github/CODE_OF_CONDUCT.md) |
| 安全报告 | [.github/SECURITY.md](.github/SECURITY.md) |
| 开源协议 | [MIT 协议](LICENSE) |
| 第三方许可声明 | [THIRD_PARTY_NOTICES.txt](Obsidian/orbit/THIRD_PARTY_NOTICES.txt) |

### 路线图

当前工作集中在接入剩余统一模块（包括笔记历史、链接卡片、属性、Markdown 导出、语义搜索和记忆），补齐 iPhone、iPad、Windows 和 Linux 真机验证，用真实模型服务商测试 AlphainO，验证旧版插件迁移，并准备提交至 Obsidian 社区插件目录。

### 开源协议

Orbit in Obsidian 按 [MIT 协议](LICENSE)发布。打包依赖和静态语言数据（包括 Unicode Unihan `18.0.0` 与 opencc-data TSCharacters `1.4.2`）的归属声明见 [`Obsidian/orbit/THIRD_PARTY_NOTICES.txt`](Obsidian/orbit/THIRD_PARTY_NOTICES.txt)。

### 致谢

感谢 Orbit 创始成员、[AlphainO](https://github.com/Alphainfix/AlphainO) 作者 Alphainfix 提供小熊猫形象美美，来源与授权状态记录在[素材说明](docs/assets/readme/README.zh-CN.md)（对外再分发的书面授权在发布清单中跟进）。感谢 [Obsidian](https://obsidian.md/) 社区及第三方许可声明中所列开源项目的维护者。
