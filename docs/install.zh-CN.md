# 安装 Orbit in Obsidian

[English](install.md) | 简体中文

这是内部开发版，仅供隔离测试。如果你只有插件压缩包，或是自己从源码构建了插件，请按[手动安装](#手动安装)操作。只有拿到对应版本的 `orbit-installer.zip` 时，才使用下面的离线安装步骤。

> [!CAUTION]
> 请新建一个空测试仓库，不要使用存有真实笔记的仓库。如果测试仓库里已经装了旧版 Orbit 插件，请先阅读[更新与迁移](update.zh-CN.md)，让新版 Orbit 保持休眠直到安全切换。

## 环境要求

请使用 Obsidian `1.15.0` 或更新版本。在“管理仓库”中，选一个位于其他仓库之外的位置，新建 `Orbit Test`，打开一次后完全退出 Obsidian。离线安装无需 Node.js。Linux 上需有 Bash 和 Python 3。

如果有发布包，请从[项目发布页](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases)下载 `orbit-installer.zip`。解压前，把下面命令的结果与同一版本发布的 `SHA256SUMS` 中 `orbit-installer.zip` 对应的校验值比对。找不到校验值或两者不一致时，请停止安装。压缩包内的校验文件不能用来验证外层压缩包本身。

| 系统 | 在下载目录中运行 |
| --- | --- |
| macOS | `shasum -a 256 orbit-installer.zip` |
| Windows (PowerShell) | `Get-FileHash -LiteralPath .\orbit-installer.zip -Algorithm SHA256` |
| Linux | `sha256sum orbit-installer.zip` |

## 在电脑上离线安装

1. 将安装包完整解压到仓库外的新文件夹。两个启动文件、`install.sh`、`install.ps1`、`SHA256SUMS`、`release.json` 和 `THIRD_PARTY_NOTICES.txt` 要放在一起。里面的插件压缩包不要解压，安装程序会用随附的 `SHA256SUMS` 校验它，再根据 `release.json` 核对构建内容。
2. macOS 上双击 `Install-Orbit.command`；Windows 上双击 `Install-Orbit.cmd`；Linux 上在解压后的目录中打开终端，运行 `bash ./install.sh`。
3. 安装程序会列出 Obsidian 识别的仓库，请核对完整路径。只有一个仓库时，看到 `Install into this vault? [Y/n]` 后按回车确认，或输入 `n` 停止。有多个仓库时，在 `Number of the vault to install into` 后输入 `Orbit Test` 旁的编号，之后不会再次确认。如果提示退出 Obsidian，请退出后按回车，或输入 `q` 停止。
4. 看到 `Installed Orbit in Obsidian` 后，重新打开测试仓库。如有提示，请在“设置 → 第三方插件”中允许这个测试仓库使用第三方插件。安装程序已将 Orbit 加入启用列表，请确认 Orbit in Obsidian 已启用。

如果 Gatekeeper 或 SmartScreen 拦截了启动文件，请保留系统防护，重新核对下载来源和校验值。无法验证安装包时请停止。如果本机策略只允许手动安装，请按下文使用已校验的插件文件。

### 预览修改或指定路径

如果列表里没有目标仓库，请在 Obsidian 中打开一次后退出，或直接指定已有的仓库目录。在解压后的目录中，将示例路径换成实际路径，运行对应系统的命令。指定路径后会跳过仓库选择。预演会检查安装包并列出修改，不会写入仓库。核对路径后再去掉预演参数。

```sh
bash ./install.sh --vault "/path/to/Orbit Test" --dry-run
```

```powershell
.\install.ps1 -Vault "C:\Vaults\Orbit Test" -DryRun
```

安装包内的脚本默认在解压后的目录中查找插件压缩包、校验文件和发布信息。要改用其他目录，请用 `--offline` 或 `-Offline` 指定。所有文件都要来自同一版本。`--yes` 和 `-Yes` 会关闭交互提示；有多个仓库时，仍须用 `--vault` 或 `-Vault` 指定仓库。这些参数不会跳过[旧版插件和团队仓库检查](update.zh-CN.md#从旧版多插件迁移)。

## 手动安装

如果下载的是单独的插件压缩包，请把上面命令中的文件名换成实际文件名，再核对同一版本 `SHA256SUMS` 中这个文件的校验值。不要拿安装包的校验值来比对。校验值缺失或不符时，请停止安装。如果[从源码构建](../README.zh-CN.md#安装)，请使用 `Obsidian/orbit/dist/` 中的文件。

1. 在测试仓库中打开“设置 → 第三方插件”，点“已安装插件”旁的文件夹图标找到 `.obsidian/plugins/`，然后退出 Obsidian。要显示隐藏文件夹，可在访达里按 `Cmd+Shift+.`，在文件资源管理器中选择“查看 → 显示 → 隐藏的项目”，或在 Linux 上按 `Ctrl+H`。
2. 解压已校验的插件压缩包，将其中的 `orbit` 文件夹复制到 `.obsidian/plugins/`。如果从源码构建，请自行新建该文件夹。确保 `main.js`、`manifest.json` 和 `styles.css` 直接位于 `.obsidian/plugins/orbit/` 下，不要多套一层目录。
3. 重新打开测试仓库，允许使用第三方插件，刷新“已安装插件”列表，启用 Orbit in Obsidian。

## 从源码构建

源码构建产出的三个程序文件与发布包相同。电脑上的 Obsidian 需为 `1.15.0` 及以上，Node.js 需为 22.19 及以上（`package.json`；持续集成运行 Node.js 26），并且只为测试仓库构建。

```sh
git clone --branch next --single-branch https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian.git
cd Orbit-in-Obsidian
npm ci --ignore-scripts
npm run build
```

`npm run build` 把 `main.js`、`manifest.json` 和 `styles.css` 写入 `Obsidian/orbit/dist/`，该目录不纳入 Git（第三方许可说明会从 `Obsidian/orbit/THIRD_PARTY_NOTICES.txt` 嵌入 `main.js`）。按[手动安装](#手动安装)把这三个文件复制到 `Orbit Test/.obsidian/plugins/orbit/`，然后刷新插件列表并启用 Orbit in Obsidian。源码上要跑的检查见[参与贡献](../CONTRIBUTING.zh-CN.md)。

## 首次启动

重新打开测试仓库并关闭设置。Orbit 会立即启动，不修改你当前的主题。第一次启动时会弹出一个窗口，告诉你从哪里打开 Orbit：点 **看看第一步怎么走** 打开指南，点 **开始使用** 关掉窗口；它只出现这一次。角落里的轻提示会提供 Orbit 自己的外观，点击 **试试看** 即可试用（试用后可点击 **撤销**），之后不再出现。以后要打开指南，可在命令面板运行 **打开指南**。

<!-- markdownlint-disable MD033 -->
<!-- picture: first-window -->
<p align="center">
  <img src="./assets/readme/plate-first-window-zh.png" alt="Orbit 的第一个窗口，左边是电脑，右边是手机：说明 Orbit 可以用了、从哪里打开，并提供“看看第一步怎么走”和“开始使用”两个按钮。" width="100%"><br>
  <em>在一台设备上第一次启动时，这个窗口会出现一次。</em>
</p>
<!-- markdownlint-enable MD033 -->

在 macOS 上按 `Cmd+P`，在 Windows 和 Linux 上按 `Ctrl+P` 打开命令面板，运行 **打开看板**。新建一个测试任务，重启 Obsidian 后检查任务是否还在。Orbit 把记录存放在仓库根目录的 `Orbit-Ob/` 中，笔记仍是 Markdown 文件。

在 Orbit 的各个位置中，**上手步骤** 列出这个工作空间里可以先做的事，并根据记录把每一项标为已完成，不需要手动勾选。其中 **熟悉界面** 一项会开始导览，逐一介绍 Orbit 的主要位置。每一处都可以试一试，导览会从上次停下的地方继续。

## 在 iPhone 与 iPad 上安装

请先在电脑上准备一个可丢弃的个人测试仓库。桌面端启动文件不能在移动设备上运行，请选择以下一种方式传送插件。

- Obsidian Sync：在电脑上连接一个单独的测试用远程仓库。在手机或平板上新建本地仓库 `Orbit Test`，连接同一个远程仓库。两端都在“设置 → Sync”中启用“已安装的第三方插件”和“已启用的第三方插件”，并启用“同步所有其他文件类型”以同步 Orbit 记录，等待同步完成。Obsidian Sync 仅供个人仓库使用，团队空间必须使用 Git。
- iCloud 云盘：在手机或平板的 Obsidian 中将 `Orbit Test` 建在 iCloud 云盘里。如果“文件”应用隐藏了 `.obsidian`，请在 Mac 访达中按 `Cmd+Shift+.`，将已校验的插件文件夹复制到 `iCloud Drive/Obsidian/Orbit Test/.obsidian/plugins/orbit/`，等三个文件全部同步完成。

在设备上打开仓库，进入“设置 → 第三方插件”，允许使用第三方插件，刷新列表并启用 Orbit in Obsidian。

## 各平台验证状态

请查看[测试构建](release-notes/0.1.0-dev.24.zh-CN.md#验证状态)，核对实际测试的安装包、系统和 Obsidian 版本。较早的下载包也可能标有相同的版本号，请用文件名和校验值区分。

## 回退与卸载

要暂时停用 Orbit，请在“设置 → 第三方插件”中将其关闭。要预览卸载时的修改，请在上面的预演命令后加上 `--uninstall` 或 `-Uninstall`。移除文件前请先阅读[回退或卸载](update.zh-CN.md#回退或卸载)。

## 相关页面

- [开始使用 Orbit](guide/start.zh-CN.md) — 安装后的前五项操作。
- [更新与迁移](update.zh-CN.md) — 从旧测试包更新，以及从旧版多插件迁移的说明。
- [隐私与数据](privacy.zh-CN.md) — 数据保存位置、使用数据说明以及发送给模型服务商的内容。
- [故障排查](troubleshooting.zh-CN.md) — 按可见症状查找解决方法。
