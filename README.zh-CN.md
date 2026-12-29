<!-- markdownlint-disable MD033 MD041 -->
<p align="center">
  <a href="https://github.com/Orbit-Labs-AI"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/orbit-o-icon-night.svg"><img src="docs/assets/readme/orbit-o-icon.svg" alt="Orbit Labs" width="46" height="46"></picture></a>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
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

同一个安装包既适合个人仓库，也适合团队仓库，独自使用时隐藏团队控件。

### 任务与看板

可以从看板或笔记复选框新建任务，在列表、表格、分列和依赖图之间切换，设置重复规则、前置任务、项目和默认一周后截止日期。归档与删除均支持撤销。[管理任务](docs/guide/tasks.zh-CN.md)、[项目](docs/guide/projects.zh-CN.md)和[笔记里的任务](docs/guide/note-tasks.zh-CN.md)。

### 讨论与提及

可以对选中的字词、多段原文或整篇笔记发起评论，重启后保留未发送草稿。用 `@` 提及成员或 AlphainO，在收件箱与通知设置中处理到期任务和回复。[写评论](docs/guide/comment.zh-CN.md)、[待处理](docs/guide/waiting.zh-CN.md)和[通知](docs/guide/notices.zh-CN.md)。

### 审阅与决策

把笔记提交审阅，跟踪通过、要求修改以及签收后的再次编辑。可以创建个人决策，也可以发起带截止时间、法定人数和关联任务处理的团队投票。[做决定](docs/guide/decide.zh-CN.md)和[审阅 Agent 笔记](docs/guide/agent-notes.zh-CN.md)。

### 日历与统计

日期条目（截止、开始、决策截止和复盘日期）以及统计指标定义已在包中注册，供后续视图和 Agent 调用。完整的日历和统计界面见路线图。[日历](Obsidian/orbit/src/modules/calendar/features.ts)和[统计](Obsidian/orbit/src/modules/metrics/features.ts)。

### 写作与导出

使用统一的富文本输入，绘制 Mermaid 示意图和热力图，并在同一个窗口中把笔记导出为 PDF 或 Word（`.docx`）文件。[写作](docs/guide/write.zh-CN.md)、[示意图](docs/guide/diagrams.zh-CN.md)和[导出](docs/guide/export.zh-CN.md)。

### 同步与历史

在个人仓库中查看 Obsidian Sync 状态并处理冲突，保护私有文件夹和删除操作，在桌面端通过私有 `refs/orbit/` 引用运行 Git 同步（团队空间必选）与可选实时备份。笔记历史视图已在包中注册。[同步](Obsidian/orbit/src/modules/sync/README.zh-CN.md)。

### AlphainO

使用你自己的 Anthropic、OpenAI 或 Google API 密钥，在笔记、评论和任务中直接向内置 Agent 提问，支持每月估算费用限额和发送前确认。真实模型服务商目前仅用替身测试过。[Agent 账号](Obsidian/orbit/src/modules/auth/README.zh-CN.md)。

### 人与 Agent 共用同一操作

界面按钮、命令和 Agent 工具调用都经过同一份操作清单和权限检查。投票、批准、定论和验收由人确认，每次写入都记录发起者。[内核说明](Obsidian/orbit/src/kernel/README.zh-CN.md)。

仍在开发或计划中的内容见[开发里程碑 1](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1)。

## 为什么这样设计

- 笔记始终是仓库里的普通 Markdown 文件。Orbit 把自己的结构化记录放在 `Orbit/log/` 和 `Orbit/private/log/` 里；停用插件不会删除你的笔记。
- 默认本地优先。任务、评论、决策、审阅和导出都不依赖 Orbit 服务器；未发送的草稿和本地索引保存在仓库之外、这台设备的 IndexedDB 里。
- 个人仓库同步方式可选：可使用 Obsidian Sync、在电脑上启用 Git 同步与实时备份、两者并用，或完全不同步。团队空间要求使用 Git；Obsidian Sync 仅适用于个人仓库。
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

完整图文步骤见[安装 Orbit](docs/install.zh-CN.md)和[开始使用 Orbit](docs/guide/start.zh-CN.md)。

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

Orbit 需要 Obsidian `1.15.0` 或更新版本（`isDesktopOnly: false`）。从源码构建需要 Node.js `>=22.19.0`；GitHub 工作流使用 Node.js `26`。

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

界面按钮、命令和 AlphainO 的工具调用都先经过同一层操作与权限检查，再写入任何记录。这一层负责可见性判断、预览确认、撤销以及“最终决定由人作出”的规则。团队空间要求使用 Git，`Orbit/private/` 下的私密记录留在写入它的那台设备上，不会共享给队友；Obsidian Sync 仅用于个人仓库，会将 `Orbit/private/` 同步到你自己的其他设备。模块边界和构建命令见[架构概览](docs/architecture.zh-CN.md)、[开发包说明](Obsidian/orbit/README.zh-CN.md)和[内核说明](Obsidian/orbit/src/kernel/README.zh-CN.md)。

## 隐私说明

1. 笔记始终是仓库中的 Markdown 文件；Orbit 记录存放在 `Orbit/log/`（共享）和 `Orbit/private/log/`（私密），未发送草稿保存在仓库外、这台设备的 IndexedDB 中。
2. 分目录存放不等于加密：Orbit 会将 `Orbit/private/` 排除在团队 Git 同步之外，但手动共享仓库目录或未清理的 Git 历史仍会暴露 `Orbit/private/` 中曾经写入的内容。
3. 网络请求和子进程默认关闭，只有在启用 Git 同步、GitHub 或 AlphainO 等需要联网的功能时才开启。
4. 模型 API 密钥只写入 Obsidian 的设备钥匙串（同一仓库的其他插件也可读取），不会进入仓库或参与同步；只有在你同意发送条款并处于每月估算限额内时，提问才会直连所选服务商。
5. 可选使用数据（`Obsidian/orbit/src/modules/telemetry/` 与仅监听 `127.0.0.1` 的接收程序 `Obsidian/orbit/server/telemetry/pulse.ts`）位于本仓库中，默认社区构建会自动剔除；当前没有开放公共服务器。完整说明见 [docs/privacy.zh-CN.md](docs/privacy.zh-CN.md)。

## 文档、路线图与社区

| 主题 | 链接 |
| --- | --- |
| 文档索引 | [docs/README.zh-CN.md](docs/README.zh-CN.md) |
| 安装 | [docs/install.zh-CN.md](docs/install.zh-CN.md) |
| 更新与迁移 | [docs/update.zh-CN.md](docs/update.zh-CN.md) |
| 隐私说明 | [docs/privacy.zh-CN.md](docs/privacy.zh-CN.md) |
| 故障排查与常见问题 | [docs/troubleshooting.zh-CN.md](docs/troubleshooting.zh-CN.md)、[docs/faq.zh-CN.md](docs/faq.zh-CN.md) |
| 团队指南 | [docs/team.zh-CN.md](docs/team.zh-CN.md) |
| 维护者指南 | [docs/maintainers.zh-CN.md](docs/maintainers.zh-CN.md) |
| 设置说明 | [docs/guide/settings.zh-CN.md](docs/guide/settings.zh-CN.md) |
| 开发包与构建说明 | [Obsidian/orbit/README.zh-CN.md](Obsidian/orbit/README.zh-CN.md) |
| 路线图 | [ROADMAP.zh-CN.md](ROADMAP.zh-CN.md)、[开发里程碑 1](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1) |
| 版本发布与更新日志 | [CHANGELOG.zh-CN.md](CHANGELOG.zh-CN.md)、[docs/releases.zh-CN.md](docs/releases.zh-CN.md) |
| 参与贡献 | [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md) |
| 治理与维护者 | [GOVERNANCE.zh-CN.md](GOVERNANCE.zh-CN.md)、[MAINTAINERS.zh-CN.md](MAINTAINERS.zh-CN.md) |
| 获取帮助 | [SUPPORT.zh-CN.md](SUPPORT.zh-CN.md) |
| 编程 Agent 规则 | [AGENTS.zh-CN.md](AGENTS.zh-CN.md) |
| 行为准则 | [.github/CODE_OF_CONDUCT.md](.github/CODE_OF_CONDUCT.md) |
| 安全报告 | [.github/SECURITY.md](.github/SECURITY.md) |
| 开源协议 | [MIT 协议](LICENSE) |
| 声明与商标 | [NOTICE.zh-CN.md](NOTICE.zh-CN.md)、[TRADEMARKS.zh-CN.md](TRADEMARKS.zh-CN.md) |
| 第三方许可声明 | [THIRD_PARTY_NOTICES.zh-CN.md](THIRD_PARTY_NOTICES.zh-CN.md)、[THIRD_PARTY_NOTICES.txt](Obsidian/orbit/THIRD_PARTY_NOTICES.txt) |

### 路线图

计划中的功能、里程碑与社区插件目录提交进度见 [ROADMAP.zh-CN.md](ROADMAP.zh-CN.md) 与[开发里程碑 1](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1)。

### 开源协议

Orbit in Obsidian 按 [MIT 协议](LICENSE) 发布。归属声明见 [NOTICE.zh-CN.md](NOTICE.zh-CN.md)，商标说明见 [TRADEMARKS.zh-CN.md](TRADEMARKS.zh-CN.md)。打包依赖和静态语言数据（包括 Unicode Unihan `18.0.0` 与 opencc-data TSCharacters `1.4.2`）的摘要见 [THIRD_PARTY_NOTICES.zh-CN.md](THIRD_PARTY_NOTICES.zh-CN.md)，完整许可原文见 [`Obsidian/orbit/THIRD_PARTY_NOTICES.txt`](Obsidian/orbit/THIRD_PARTY_NOTICES.txt)。

### 致谢

感谢 Orbit 创始成员、[AlphainO](https://github.com/Alphainfix/AlphainO) 作者 Alphainfix 提供小熊猫形象美美，来源与授权状态记录在[素材说明](docs/assets/readme/README.zh-CN.md)（对外再分发的书面授权在发布清单中跟进）。感谢 [Obsidian](https://obsidian.md/) 社区及第三方许可声明中所列开源项目的维护者。
