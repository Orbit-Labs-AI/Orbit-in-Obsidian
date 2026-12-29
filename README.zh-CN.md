<!-- markdownlint-disable MD033 MD041 -->
<p align="center">
  <a href="https://github.com/Orbit-Labs-AI"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/orbit-o-icon-night.svg"><img src="docs/assets/readme/orbit-o-icon.svg" alt="Orbit Labs" width="46" height="46"></picture></a>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://github.com/Alphainfix/AlphainO"><img src="docs/assets/readme/alphaino-mark.svg" alt="AlphainO" width="46" height="46"></a>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://obsidian.md/"><img src="docs/assets/readme/obsidian-logo-gradient.svg" alt="Obsidian" width="44" height="44"></a>
</p>

<h1 align="center">Orbit in Obsidian</h1>

<p align="center">跟踪任务，围绕原文讨论，审阅并确认要分享的笔记版本。</p>

<p align="center">
  <a href="Obsidian/orbit/manifest.json"><img alt="开发版本" src="https://img.shields.io/badge/build-development-5f6b6f?style=flat-square"></a>
  <a href="SUPPORT.zh-CN.md#平台支持状态"><img alt="Obsidian 1.15+" src="https://img.shields.io/badge/Obsidian-1.15%2B-3f4650?style=flat-square"></a>
  <a href="LICENSE"><img alt="MIT 许可" src="https://img.shields.io/badge/license-MIT-4f6d7a?style=flat-square"></a>
</p>

[English](README.md) | 简体中文

使用 Orbit，你可以在 Obsidian 仓库里跟踪任务、审阅笔记，还可以[管理项目](docs/guide/projects.zh-CN.md)、[记录决策](docs/guide/decide.zh-CN.md)，或就一段原文[向内置 Agent AlphainO 提问](docs/guide/ask-agent.zh-CN.md)。个人仓库和团队仓库使用同一个插件，笔记仍是 Markdown 文件。

<p align="center">
  <img src="docs/assets/readme/field-guide-task.png" alt="观鸟手册的章节任务，列出了截止日期、任务说明和三项子任务" width="480"><br>
  <em>照片、图注和日期分成三项子任务，便于逐项核对。</em>
</p>

> 这是内部开发版，只能在新建的空仓库中用虚构数据单独测试；迁移已有旧版 Orbit 插件的仓库前，请先阅读[更新与迁移](docs/update.zh-CN.md)。不要依赖团队权限限制。

[完整指南](docs/README.zh-CN.md) · [平台兼容性](SUPPORT.zh-CN.md#平台支持状态) · [更新日志](CHANGELOG.zh-CN.md) · [路线图](ROADMAP.zh-CN.md)

## 在测试仓库中安装

请在电脑上使用 [Obsidian](https://obsidian.md/) 1.15.0 或更新版本。安装前请查看[发布说明](docs/release-notes/0.1.0-dev.24.zh-CN.md)，了解已知问题和这个安装包在哪些系统上做过测试。

1. 在 Obsidian 的“管理仓库”中，选一个位于其他仓库之外的位置，新建空仓库 `Orbit Test`，打开一次后退出 Obsidian。
2. 如果[发布页](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases)为这个版本提供了 `orbit-installer.zip`，请下载并对照同一版本的 `SHA256SUMS` [核对 SHA-256 校验值](docs/install.zh-CN.md#环境要求)。将安装包完整解压到同一目录，里面的插件压缩包不要解压。
3. macOS 上双击 `Install-Orbit.command`，Windows 上双击 `Install-Orbit.cmd`。Linux 上在解压后的目录中运行 `bash ./install.sh`。核对完整路径，确认选择 `Orbit Test` 或输入它的编号。安装程序只会安装并启用一个插件 `orbit`。
4. 重新打开仓库。如有提示，请在“设置 → 第三方插件”中允许这个测试仓库使用第三方插件，确认 Orbit in Obsidian 已开启。关闭设置。如果出现“Orbit 可以用了”窗口，请核对设置，再点“开始使用”。

如果只有插件压缩包，或是自己从源码构建的插件，请改用[手动安装](docs/install.zh-CN.md#手动安装)。如果要更新已有的测试仓库，请先阅读[更新与迁移](docs/update.zh-CN.md)。用过早期的多插件版本，请保持旧插件启用并运行安装程序，打开 Obsidian 后点击状态栏的**新版 Orbit 已暂停，查看切换方式**完成切换；旧记录会复制一份过来，原来的文件保持不变。

<details>
<summary>使用 Git 和 Node.js 22.19.0 或更新版本从源码构建</summary>

```sh
git clone --branch next --single-branch https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian.git
cd Orbit-in-Obsidian
npm ci --ignore-scripts
npm run build
```

将 `Obsidian/orbit/dist/` 中的 `main.js`、`manifest.json` 和 `styles.css` 复制到 `Orbit Test/.obsidian/plugins/orbit/`，刷新插件列表，启用 Orbit in Obsidian。

</details>

<p align="center">
  <img src="docs/assets/readme/first-start.png" alt="首次启动窗口提供两种外观预览，右下角是“开始使用”按钮" width="560"><br>
  <em>可以在这里选择外观，以后也可以在 Orbit 设置中更改。</em>
</p>

如果列表里没有 Orbit，请先核对[安装路径](docs/install.zh-CN.md)，再刷新列表。截图来自示例仓库，界面语言为简体中文。[更改界面语言](docs/guide/settings.zh-CN.md)不会改变笔记内容。

## 审阅观鸟手册的一条图注

图注初稿写的是幼鸟，但资料里没有注明鸟龄。下面从标出疑问开始，修改图注，再确认定稿。整个过程无需开启同步，也不需要模型账号。

在 macOS 上按 <kbd>Cmd+P</kbd>，在 Windows 和 Linux 上按 <kbd>Ctrl+P</kbd> 打开命令面板。输入 `Orbit` 即可找到下文的命令。

### 1. 新建任务

运行**打开看板**，点**新建任务**。输入标题“核对第 3 篇的图注”，点**新建**。你可以更改截止日期，也可以[拆分子任务](docs/guide/tasks.zh-CN.md)。

<p align="center">
  <img src="docs/assets/readme/new-task.png" alt="新建任务窗口中，光标停在标题输入框，下面是截止日期，底部是“新建”按钮" width="482"><br>
  <em>只填写标题即可新建任务，说明可以留空。</em>
</p>

切换到**列表**，即可看到新建的任务。看板较宽时，将鼠标移到放大镜上会显示搜索框。点击放大镜或按 `/`，输入“图注”即可筛选列表。只要框里还有搜索词，搜索框就会保持展开。按 Escape 清除搜索词。

<p align="center">
  <img src="docs/assets/readme/board-actions.png" alt="看板工具栏，放大镜位于筛选、显示、更多和新建任务按钮左侧" width="350"><br>
  <em>搜索框收起时，放大镜在“筛选”左侧。</em>
</p>

### 2. 在有疑问的原文旁评论

在 Obsidian 文件列表中点“新建笔记”，命名为“冬季鸻鹬”，写下“勺形的嘴在幼鸟期就已经成形。”选中“在幼鸟期”，运行**评论选中的文字或整篇笔记**。在**写评论**中输入“资料里注明鸟龄了吗？”，点**评论**。

<p align="center">
  <img src="docs/assets/readme/passage-comment.png" alt="一条关于幼鸟嘴形的评论，下方附有所选原文" width="380"><br>
  <em>评论下方的引文标明了疑问所指的原文。</em>
</p>

[发表评论](docs/guide/comment.zh-CN.md)不会修改笔记。决定删去有关鸟龄的说法后，打开这段讨论，点**解决**。回到笔记，将原句改为“照片中可以看到勺形的嘴。”

### 3. 审阅并通过修改后的笔记

在实时预览或阅读模式下打开笔记，运行**提交审阅**。读完修改后的图注，点笔记顶部审阅栏中的**通过**。

<p align="center">
  <img src="docs/assets/readme/review-bar.png" alt="笔记顶部的审阅栏，右侧是“通过”按钮" width="679"><br>
  <em>通过的是刚刚读过的这一版。</em>
</p>

Orbit 会保存审阅时的全文。以后再修改笔记，可以点**有什么变化**，[对照当前版本和已通过的版本](docs/guide/agent-notes.zh-CN.md)。审阅必须由人确认，Agent 不能代为通过。回到[看板](docs/guide/board.zh-CN.md)，打开“核对第 3 篇的图注”，点**完成**，即可结束这项任务。

### 4. 导出副本

重新打开笔记，运行**导出这篇笔记**。需要固定版式时选 PDF，需要可编辑的文档时选 Word，要转到其他编辑器时选 Markdown。

<p align="center">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/assets/readme/export-page.png">
    <img src="docs/assets/readme/export-preview.png" alt="观鸟手册的图文预览，上方可选 PDF 或 Word，当前选中 PDF" width="840">
  </picture><br>
  <em>在预览区上方可以切换 PDF 和 Word。</em>
</p>

如果要将 PDF 分享给他人，请打开**链接和保存**，在**指向其他笔记的链接**下选择**仅保留文字**，以免链接地址泄露仓库名称和笔记路径。

检查预览，点**导出**，再选择保存位置。原来的 Markdown 笔记仍留在仓库中。更多选项见[导出指南](docs/guide/export.zh-CN.md)。

## 同步与隐私

在“设置”中选择 Orbit in Obsidian，进入**同步与备份**，查看这台设备如何收发修改。

- 个人仓库：可以不开启同步，也可以使用 Obsidian Sync，或在电脑上使用 Git。如果已经通过 Obsidian Sync 在设备间同步，可以用 Git 保留历史或备份，避免同时开启两套双向同步。详见[设备设置](docs/guide/devices.zh-CN.md)。
- 团队空间：[设置团队空间](docs/guide/lead-start.zh-CN.md)需要在电脑上使用 Git。Obsidian Sync 只用于个人仓库。这个版本的团队使用场景尚未通过验证。

团队 Git 同步会排除私有记录文件夹，但不会给它们加密。仓库副本和旧的 Git 历史都可能泄露私人信息。测试前请阅读[隐私与数据](docs/privacy.zh-CN.md)。

## 就一段原文向 AlphainO 提问

即使是私人笔记，也请只用虚构的内容。尝试协作前先查看[已知问题](docs/release-notes/0.1.0-dev.24.zh-CN.md#已知问题与尚未完成的内容)。向模型发送请求可能产生费用。

1. 在 Orbit 设置中打开 **Agent**。在**模型和账号**下点**连接账号**，按[账号设置指南](docs/guide/models.zh-CN.md)操作。接着选一个可用模型。如果列表没有自动打开，点**选择模型**。
2. 如果没有自动弹出说明窗口，点**查看并决定**。核对服务商、发送地址、付费账号和价格，再决定是否点**同意发送**。服务商可能收到你的问题、附近的原文，以及 AlphainO 为回答而读取的其他笔记和图片。
3. 切换到实时预览模式，在图注下方另起一段。输入 `@`，选择 **AlphainO**，再输入“这条图注注明鸟龄了吗？”核对模型和账号后，点**提问**。如果首次点击只显示发送条件，请核对后再点一次**提问**以发送问题。[回答会出现在段落下方](docs/guide/ask-agent.zh-CN.md)。

Orbit 将 API 密钥保存在这台设备的钥匙串中，不会写入仓库。同一仓库中的其他插件也可以读取 Obsidian 的钥匙串。

## 获取帮助与参与贡献

- [报告缺陷](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=bug_report.yml)时，请附上在测试仓库中可以复现的步骤。发现安全漏洞或数据泄露时，请改用[私密报告渠道](.github/SECURITY.md)。
- 参与贡献前，请阅读[贡献指南](CONTRIBUTING.zh-CN.md)和[行为准则](.github/CODE_OF_CONDUCT.md)。[架构概览](docs/architecture.zh-CN.md)介绍了各模块如何协作。请向 `next` 分支提交拉取请求。
- [治理规则](GOVERNANCE.zh-CN.md)说明项目如何决策，[维护者名单](MAINTAINERS.zh-CN.md)列出了各部分的负责人。

## 许可与致谢

Orbit Labs 以 [MIT 许可证](LICENSE)发布代码和文档。另请参阅[归属声明](NOTICE.zh-CN.md)、[第三方许可](THIRD_PARTY_NOTICES.zh-CN.md)和[商标使用规则](TRADEMARKS.zh-CN.md)。

小熊猫吉祥物美美由 [AlphainO](https://github.com/Alphainfix/AlphainO) 的作者 Alphainfix 创作。标志和截图的来源见[素材说明](docs/assets/readme/README.zh-CN.md)。Orbit 是独立项目，Obsidian 的开发方没有参与，也未为其背书。

<!-- markdownlint-enable MD033 MD041 -->
