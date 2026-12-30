<!-- markdownlint-disable MD033 MD041 -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/hero-banner-zh-dark.svg">
    <img src="docs/assets/readme/hero-banner-zh-light.svg" alt="Orbit in Obsidian：让人和 Agent 在 Obsidian Markdown 笔记中协作的插件" width="100%">
  </picture>
</p>

<p align="center">
  <a href="Obsidian/orbit/manifest.json"><img alt="版本 0.1.0-dev.24" src="https://img.shields.io/badge/version-0.1.0--dev.24-c4963a?style=flat-square"></a>
  <a href="https://obsidian.md"><img alt="Obsidian 1.15.0 或更新版本" src="https://img.shields.io/badge/Obsidian-1.15%2B-6c5a9c?style=flat-square"></a>
  <a href="SUPPORT.zh-CN.md#平台支持状态"><img alt="支持 macOS、Windows、Linux 与 iOS" src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux%20%7C%20iOS-4a5560?style=flat-square"></a>
  <a href="docs/wiki/06-alphaino-agent-search-memory.zh-CN.md"><img alt="内置 AlphainO" src="https://img.shields.io/badge/agent-AlphainO-c8442a?style=flat-square"></a>
  <a href="docs/wiki/api-operations-index.zh-CN.md"><img alt="可通过 MCP 调用" src="https://img.shields.io/badge/MCP-ready-3f6f63?style=flat-square"></a>
  <a href="LICENSE"><img alt="MIT 许可证" src="https://img.shields.io/badge/license-MIT-4a5560?style=flat-square"></a>
</p>
<!-- markdownlint-enable MD033 MD041 -->

[English](README.md) | 简体中文

[安装](#安装) · [教程](docs/wiki/tutorials.zh-CN.md) · [文档](#文档) · [更新日志](CHANGELOG.zh-CN.md) · [路线图](ROADMAP.zh-CN.md) · [求助](SUPPORT.zh-CN.md)

Orbit in Obsidian 是一个 Obsidian 插件。你照常写 Markdown 笔记，它在笔记旁边补上协作需要的东西：针对原文的评论、任务和看板、审阅和决策，还有一个能读懂上下文的 Agent。人和 Agent 在同一篇笔记里工作，用的是同一套操作；Agent 改了什么都有记录，可以撤销，最后的通过和投票只能由人来做。笔记始终是普通的 Markdown 文件，没有 Orbit 也能读。

<!-- markdownlint-disable MD033 -->
<!-- picture: overview -->
<p align="center">
  <img src="docs/assets/readme/plate-overview-zh.png" alt="Orbit 的三个窗口。左侧是 Obsidian 里的笔记“秋季报告 2026”，其中一句带标记；侧边栏里 AlphainO 回答说，贻贝减少最可能是十月 26–27 日的大风造成的，并链接所依据的两篇现场记录，写明哪些还不能下结论。右侧上方是报告的任务和日期，下方是这句话的评论，一问一答。" width="100%"><br>
  <em>笔记、任务、评论和 AlphainO 都在同一个 Obsidian 仓库里，围绕同一段文字工作。</em>
</p>
<!-- markdownlint-enable MD033 -->

> [!NOTE]
> 目前是开发版 0.1.0-dev.24。请在新建的测试仓库里试用，先不要用在存有真实笔记的仓库上。还没有完成的部分列在[发布说明](docs/release-notes/0.1.0-dev.24.zh-CN.md#已知问题与尚未完成的内容)里。

## 能做什么

### 在原文旁边讨论和审阅

选中一句话就能评论，正文保持原样。笔记以后改名、移动或者修改，评论仍然找得到那句话；如果有两处文字相似，Orbit 会列出来请你确认，不会自己猜。写好的笔记可以提交审阅，审阅人看到的是自上次通过以来改了什么，通过之后又有修改，标题下面也会写明。需要取舍的事记成一条决策，选项、理由和投票都留在那里，作出决定以后，等着它的任务就能开始。

<!-- markdownlint-disable MD033 -->
<!-- picture: discuss -->
<p align="center">
  <img src="docs/assets/readme/plate-discuss-zh.png" alt="左侧是一篇笔记，顶部写着“沈以宁请你审阅”，旁边是“通过”按钮；正文有两处标记，页边是沈以宁和周沐的评论。右侧是一次投票：要不要设永久样方，三个选项各有利弊，已有两票。" width="100%"><br>
  <em>评论停在所指的段落旁，审阅请求显示在笔记上方，投票附有各选项的利弊。</em>
</p>
<!-- markdownlint-enable MD033 -->

操作步骤见[给笔记写评论](docs/guide/comment.zh-CN.md)、[请人审阅笔记](docs/guide/review.zh-CN.md)和[做决定](docs/guide/decide.zh-CN.md)，工作原理见 [Wiki 第 5 章](docs/wiki/05-collaboration-comments-messages.zh-CN.md)。

### 把笔记里的话变成任务

笔记里的一行、一个复选框或者一段原文都能变成任务；任务完成后，笔记里那一行也随之勾上。看板用今天、列表、表格和分列显示同一批任务，决策和审阅也在其中。依赖图从目标往回画，说明现在能做什么、什么在等别的事、哪一串任务决定完成的时间。日历、项目、GitHub 和统计读的是同一份记录，不用另外登记。

<!-- markdownlint-disable MD033 -->
<!-- picture: tasks -->
<p align="center">
  <img src="docs/assets/readme/plate-tasks-zh.png" alt="上方是分列显示的看板，从待规划到待验收，每张卡片写着负责人和截止日期。左下是任务“重数 B2 的 7 个样方”的信息、说明和三个子任务，其中两个已完成。右下是“交秋季报告”的依赖图：三项现在可做，一项等重数完成，最后是目标。" width="100%"><br>
  <em>看板说明谁在做什么，任务说明怎样做，依赖图说明目标还在等什么。</em>
</p>
<!-- markdownlint-enable MD033 -->

操作步骤见[管理任务](docs/guide/tasks.zh-CN.md)和[安排看板的显示方式](docs/guide/board.zh-CN.md)，工作原理见 [Wiki 第 3 章](docs/wiki/03-tasks-board-workflow.zh-CN.md)。

### 让 AlphainO 在笔记里帮忙

AlphainO 是内置的 Agent。你可以在侧边栏里和它对话，也可以在正文、评论和任务里用 @ 叫它。它先在这台设备上查找有关的笔记、任务和记忆，再请你选的模型回答。内容第一次发往某个服务之前，Orbit 会写明发什么、发给谁、用哪个账号、参考费用是多少，你同意以后才发送。回答附上出处，点一下就回到原文；它修改笔记以后，撤销一次就恢复原样。

<!-- markdownlint-disable MD033 -->
<!-- picture: assistant -->
<p align="center">
  <img src="docs/assets/readme/plate-assistant-zh.png" alt="单人使用时的四个 AlphainO 窗口。左上：内容发给谁，写明模型、价格、地址和每月费用上限，带有“同意发送”按钮。右上：搜索“坏天气”，按意思找到没有写这几个字的笔记。左下：回答 B2 的贻贝为什么少了这么多，指出最可能是十月 26–27 日的大风，链接两篇现场记录，并说明哪些还不能下结论。右下：记忆，列出关于调查、设备和方法的简短事实。" width="100%"><br>
  <em>AlphainO 根据你的笔记回答并注明出处；发送之前，你能看到内容发给谁、最多花多少钱。</em>
</p>
<!-- markdownlint-enable MD033 -->

搜索既看字面，也看意思，换一种说法也能找到那一段。在 macOS 和 Windows 上，图片和扫描版 PDF 里的字也能搜到，由电脑自带的文字识别读取（Windows 需要安装对应的文字识别语言包，WebP 和 HEIC 还需要系统解码器），不用上传。按意思搜索用的模型在电脑本地运行，笔记不用上传。回答问题的模型可以用 Anthropic、OpenAI、Google、DeepSeek、Moonshot AI、MiniMax、xAI、OpenRouter、Groq 或 Mistral 的 API 密钥，也可以用自己电脑上的 Ollama。如果在电脑上用 Pi 登录了 ChatGPT（Codex）、GitHub Copilot 或 Google AI Ultra 订阅，AlphainO 也能用它回答。密钥存放在 Obsidian 的密钥存储里，不写进仓库。

<!-- markdownlint-disable MD033 -->
<!-- picture: agent-collaboration-flow -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/agent-collaboration-flow-zh-dark.svg">
    <img src="docs/assets/readme/agent-collaboration-flow-zh-light.svg" alt="一次提问分四步：选中笔记里的一句话并输入 @AlphainO；它在这台设备上找到一篇笔记、一项任务和一条记忆，私密笔记不会用在别人能看到的回答里；第一次发送之前列出发给谁、发什么、谁付费和价格，由你同意；回答附上出处，可以放进笔记，也可以撤销。" width="100%">
  </picture><br>
  <em>从选中一句话到带出处的回答：找资料在本机完成，发送要你同意，写进笔记也由你决定。</em>
</p>
<!-- markdownlint-enable MD033 -->

操作步骤见[和 AlphainO 对话](docs/guide/chat.zh-CN.md)和[选择模型，控制费用](docs/guide/models.zh-CN.md)，工作原理见 [Wiki 第 6 章](docs/wiki/06-alphaino-agent-search-memory.zh-CN.md)。

### 写出可以交付的文档

在表格旁边放一个统计图，它会跟着表格里的数字变化；独占一行的网址变成链接卡片；文献引用写成普通的脚注。离开 Orbit，这些内容仍是看得懂的文字。定稿以后可以导出为 PDF、Word 或 Markdown：导出前先看到版面，评论和私密内容不会跟着出去，指向仓库内部的链接怎样处理由你选择。

<!-- markdownlint-disable MD033 -->
<!-- picture: writing -->
<p align="center">
  <img src="docs/assets/readme/plate-writing-zh.png" alt="同一篇笔记分成两栏。左栏是 Markdown 原文，有脚注、两个 orbit 代码块、一个链接和一张表格。右栏是阅读视图：268 和 180 两个数字，八月到十一月的折线图里 B2 下降、C3 持平，下面是一张链接卡片。" width="100%"><br>
  <em>数字、统计图和链接卡片都来自几行 Markdown，没有 Orbit 也能读懂这篇笔记。</em>
</p>
<!-- markdownlint-enable MD033 -->

操作步骤见[写作和调整内容](docs/guide/write.zh-CN.md)和[导出 PDF、Word 或 Markdown](docs/guide/export.zh-CN.md)，工作原理见 [Wiki 第 4 章](docs/wiki/04-writing-rich-content-export.zh-CN.md)。

### 一个人用，或者一个团队用

一个人用的时候，界面里只有你和你的 Agent，没有成员名单，也没有分配和投票。加入团队空间以后，同一个插件会显示成员、权限和共同的审阅，笔记的格式不变。自己的仓库有了 Git 远程仓库以后，在电脑上就能把它变成团队空间；已有团队的仓库，Orbit 会自动认出来。电脑、平板和手机装的是同一个插件。第一次打开看板、搜索或者别的功能时，会有一张小卡片指着按钮说明用法，随时可以跳过，以后在指南里还能重看。用不到的模块可以停用，设置用平常的话就能搜到。

<!-- markdownlint-disable MD033 -->
<!-- picture: everywhere -->
<p align="center">
  <img src="docs/assets/readme/plate-everywhere-zh.png" alt="三个窗口。左上是设置搜索，输入“链接卡片不出来”后，说明这台设备不联网加载链接卡片，并提供“允许联网”按钮。左下是“今天”页面，引导卡片“新建任务”是第 1 步，共 2 步，指着同名按钮。右边是手机上的同一批任务。" width="100%"><br>
  <em>用平常的话就能找到设置；第一次打开一个地方时，小卡片会说明用法；手机上用的是同一个 Orbit。</em>
</p>
<!-- markdownlint-enable MD033 -->

操作步骤见[开始使用 Orbit](docs/guide/start.zh-CN.md)和[设置](docs/guide/settings.zh-CN.md)，团队空间见[和团队一起使用](docs/team.zh-CN.md)。

## 笔记留在你手里

刚装好的 Orbit 不联网。同步、链接卡片、GitHub 和模型服务都要由你打开。几台设备怎样保持一致，有四种方式可选；其他功能不受影响，以后也能更换。

| 方式 | 适合 | 要知道的事 |
| --- | --- | --- |
| 只在这台设备上 | 只用一台电脑，或者先试用 | 没有第二份，仓库要自己备份 |
| Obsidian Sync | 一个人用几台设备，包括手机 | 要在 Obsidian 里允许同步其他类型的文件 |
| Git | 电脑，团队空间必须用它 | 手机和平板上没有 Git |
| Obsidian Sync，另用 Git 备份 | 既要手机同步，又要完整的历史版本 | Git 只往外备份，不会把旧内容拉回来覆盖笔记 |

<!-- markdownlint-disable MD033 -->
<!-- picture: sync-privacy-boundary -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/sync-privacy-boundary-zh-dark.svg">
    <img src="docs/assets/readme/sync-privacy-boundary-zh-light.svg" alt="六类内容各能走多远：笔记和附件、任务与评论可以到你的其他设备和团队成员；私密记录只在个人仓库里随你到其他设备，不进入团队的 Git；搜索索引、草稿和 API 密钥留在这台设备上；提问时附上的原文在你同意以后才发给你选的模型服务。" width="100%">
  </picture><br>
  <em>笔记和共享记录随同步方式到达别处，私密记录停在团队的 Git 之前，索引和密钥不离开这台设备。</em>
</p>
<!-- markdownlint-enable MD033 -->

共享的记录存放在仓库的 `Orbit-Ob/log/`，私密记录存放在 `Orbit-Ob/private/`，后者不进入团队的 Git。这是分开存放，不是加密。两台设备改了同一处时，两种写法都会保留，由你选择。详细说明见[隐私与数据](docs/privacy.zh-CN.md)。

## 安装

需要 Obsidian `1.15.0` 或更新版本。先新建一个空仓库，例如 `Orbit Test`，打开一次，再完全退出 Obsidian。

1. 从[发布页](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases)下载 `orbit-installer.zip` 和 `SHA256SUMS`，[核对校验值](docs/install.zh-CN.md#环境要求)，再把安装包解压到仓库以外的文件夹。
2. macOS 上双击 `Install-Orbit.command`，Windows 上双击 `Install-Orbit.cmd`，Linux 上在终端运行 `bash ./install.sh`。核对窗口里显示的仓库路径，再确认安装。
3. 重新打开这个仓库，在第三方插件里确认 Orbit in Obsidian 已经启用，然后从命令面板运行**打开看板**。

只有插件压缩包时，请按[手动安装](docs/install.zh-CN.md#手动安装)操作，手机和平板见[在 iPhone 与 iPad 上安装](docs/install.zh-CN.md#在-iphone-与-ipad-上安装)。用过早期的多插件版本，请先读[更新与迁移](docs/update.zh-CN.md)：保持旧插件启用，运行安装程序，再点状态栏的**新版 Orbit 已暂停，查看切换方式**完成切换；旧记录会复制一份过来，原来的文件保持不变。

<!-- markdownlint-disable MD033 -->
<details>
<summary>从源码构建</summary>

需要 Git 和 Node.js `22.19.0` 或更新版本。

```sh
git clone --branch next --single-branch https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian.git
cd Orbit-in-Obsidian
npm ci --ignore-scripts
npm run build
```

把 `Obsidian/orbit/dist/` 里的 `main.js`、`manifest.json` 和 `styles.css` 复制到测试仓库的 `.obsidian/plugins/orbit/`，刷新插件列表后启用 Orbit in Obsidian。

</details>
<!-- markdownlint-enable MD033 -->

## 文档

| 想做什么 | 从这里开始 |
| --- | --- |
| 跟着做一遍 | [教程](docs/wiki/tutorials.zh-CN.md)：前十五分钟、用 AlphainO 写作、两台设备、交付一份报告、小团队、接入外部 Agent |
| 查一件事怎样做 | [使用指南](docs/README.zh-CN.md)，在 Orbit 里也能打开 |
| 弄懂一个模块 | [Wiki](docs/wiki/README.zh-CN.md)：每个模块做什么、怎样工作、和谁配合 |
| 查操作、设置和错误码 | [参考](docs/reference/README.zh-CN.md)，由代码生成 |
| 带一个团队 | [团队空间](docs/team.zh-CN.md)、[维护者](docs/maintainers.zh-CN.md) |
| 遇到问题 | [故障排查](docs/troubleshooting.zh-CN.md)、[常见问题](docs/faq.zh-CN.md)、[求助](SUPPORT.zh-CN.md) |

Wiki 分为七章：[Orbit 的内部结构](docs/wiki/01-architecture-kernel-store.zh-CN.md)、[同步、修改记录与权限](docs/wiki/02-sync-history-security.zh-CN.md)、[任务、决策与审阅](docs/wiki/03-tasks-board-workflow.zh-CN.md)、[写作、富内容与导出](docs/wiki/04-writing-rich-content-export.zh-CN.md)、[评论与消息](docs/wiki/05-collaboration-comments-messages.zh-CN.md)、[AlphainO、搜索与记忆](docs/wiki/06-alphaino-agent-search-memory.zh-CN.md)、[界面、设置与上手引导](docs/wiki/07-ui-design-layout-onboarding.zh-CN.md)。

## 给 Agent 和开发者

Orbit 的每个功能都声明为一项操作。界面上的按钮、AlphainO、命令行和 MCP 调用的是同一项操作，经过同样的权限检查，留下同样的记录。Claude Code、Codex、Pi 和其他支持 MCP 的程序都可以接进来，也随时可以断开；哪些事它们能直接做、哪些事要先问你，在设置里决定。接入方法见[从 Agent 和脚本调用 Orbit](docs/wiki/api-operations-index.zh-CN.md)。

<!-- markdownlint-disable MD033 -->
<!-- picture: architecture-overview -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/architecture-overview-zh-dark.svg">
    <img src="docs/assets/readme/architecture-overview-zh-light.svg" alt="四种来源提出同一项修改：你在看板上改日期、AlphainO、命令行脚本、经 MCP 接入的程序。它们汇成一条路，依次经过找到操作、核对权限、必要时请你确认、写入四关，每一关都可能停下并说明原因；写入以后看板、笔记、收件箱和其他设备一起更新。" width="100%">
  </picture><br>
  <em>不论谁提出修改，都要经过同样的四关；停在哪一关，就说明哪一关的原因。</em>
</p>
<!-- markdownlint-enable MD033 -->

源码在 `Obsidian/orbit/`，用 TypeScript 写成。模块之间不直接引用代码，只通过契约里声明的操作、事件和扩展点配合，合并之前由检查脚本核对这条规则。各层的职责见[架构](docs/architecture.zh-CN.md)。

```mermaid
flowchart LR
  person["界面"] --> ops
  cli["命令行、MCP"] --> ops
  agent["AlphainO"] --> ops
  ops["操作：查找、核对权限、执行、记录"] --> modules["模块"]
  modules --> kernel["内核：存储、事件、后台工作"]
  kernel --> platform["平台：Obsidian、文件、网络、Git"]
  platform --> vault[("你的仓库")]
  kernel -.->|"事件"| modules
```

## 平台

| 平台 | 现在的情况 |
| --- | --- |
| macOS | 主要的验证平台，功能最完整 |
| Windows | 已在 CI 配置真实 Obsidian 自动检查，但近期未运行；真机验证尚未完成 |
| Linux | 桌面构建可用，人工验证还在补充 |
| iPhone 和 iPad | 移动端构建通过类型检查，还没有完成真机验证 |
| Android | 这个版本暂不测试 |

各平台的功能差异见[平台支持情况](docs/reference/platforms.zh-CN.md)。

## 参与

报告问题请用[缺陷报告表单](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=bug_report.yml)，提建议请用[功能请求表单](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=feature_request.yml)。安全问题请按[安全政策](.github/SECURITY.md)私下报告，不要写在公开的 Issue 里。想改代码或文档，请先读[贡献指南](CONTRIBUTING.zh-CN.md)和[行为准则](.github/CODE_OF_CONDUCT.md)，Pull Request 的目标分支是 `next`；编码 Agent 还要遵守 [AGENTS](AGENTS.zh-CN.md)。项目怎样作决定见[项目治理](GOVERNANCE.zh-CN.md)。

## 许可与致谢

代码和文档以 [MIT 许可证](LICENSE)发布，另见[归属声明](NOTICE.zh-CN.md)、[第三方许可说明](THIRD_PARTY_NOTICES.zh-CN.md)和[商标使用规则](TRADEMARKS.zh-CN.md)。

[AlphainO](https://github.com/Alphainfix/AlphainO) 和它的小熊猫美美出自 Alphainfix，他也是 Orbit 的创始成员。图片的来源见[图片说明](docs/assets/readme/README.zh-CN.md)，截图里的仓库、人物和数据都是为演示编写的。Orbit in Obsidian 由 Orbit Labs 独立开发，与 Obsidian 没有隶属关系，也未获其认可。
