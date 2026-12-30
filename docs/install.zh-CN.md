# 安装 Orbit in Obsidian

[English](install.md) | 简体中文

Orbit 要在电脑上安装。安装程序把插件复制到你选的仓库里，并把它启用。安装过程不联网，在 macOS 和 Windows 上不需要别的软件，在 Linux 上要用到 Bash 和 Python 3。[iPhone 和 iPad](#在-iphone-与-ipad-上安装) 上的插件从电脑传过去。

> [!CAUTION]
> 这是开发版。请新建一个空的测试仓库，不要装进存有真实笔记的仓库。仓库里如果已经有早期的 Orbit 插件，请先读[更新与迁移](update.zh-CN.md#从旧版多插件迁移)。

## 环境要求

1. Obsidian `1.15.0` 或更新版本，以及一个测试仓库。在“管理仓库”里新建 `Orbit Test`，位置放在其他仓库之外，打开一次，再完全退出 Obsidian。
2. [发布页](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases)上同一个版本的 `orbit-installer.zip` 和 `SHA256SUMS`。手里只有插件压缩包时，请看[手动安装](#手动安装)；发布页上没有你要的版本时，可以[从源码构建](#从源码构建)。

### 核对下载的文件

解压安装包之前，在下载文件夹里打开终端，运行对应系统的命令，把结果和 `SHA256SUMS` 里 `orbit-installer.zip` 那一行比较。两者相同，说明文件和发布时一样。找不到这一行，或者两者不同，就不要安装。压缩包里面的校验文件不能证明压缩包本身没有问题。

| 系统 | 命令 |
| --- | --- |
| macOS | `shasum -a 256 orbit-installer.zip` |
| Windows (PowerShell) | `Get-FileHash -LiteralPath .\orbit-installer.zip -Algorithm SHA256` |
| Linux | `sha256sum orbit-installer.zip` |

## 在电脑上安装

1. 把安装包完整解压到仓库以外的新文件夹，里面的文件放在一起不要动。其中的插件压缩包不用解压，安装程序会先核对它，再复制文件。
2. macOS 上双击 `Install-Orbit.command`，Windows 上双击 `Install-Orbit.cmd`，Linux 上在解压出来的文件夹里打开终端，运行 `bash ./install.sh`。
3. 核对窗口里显示的仓库完整路径，再回答安装程序的问题，回答方法见下表。
4. 出现 `Installed Orbit in Obsidian` 以后，重新打开测试仓库。Obsidian 询问时允许使用第三方插件，再到“设置 → 第三方插件”里确认 Orbit in Obsidian 已经启用。

| 安装程序显示 | 怎样回答 |
| --- | --- |
| `Install into this vault? [Y/n]`，Obsidian 只有一个仓库时出现 | 按回车安装，输入 `n` 则停止 |
| `Number of the vault to install into`，有几个仓库时出现 | 输入 `Orbit Test` 的编号。普通仓库随后不会再问一次 |
| 要求退出 Obsidian | 退出后按回车，输入 `q` 则停止 |
| `Install anyway? [y/N]`，认出这是团队的仓库时出现 | [只有维护者才应该同意](update.zh-CN.md#从旧版多插件迁移) |

如果 Gatekeeper 或 SmartScreen 拦住了启动文件，不要关掉系统防护。再核对一次下载来源和校验值，然后按[手动安装](#手动安装)把插件复制进去。

### 预览修改或指定路径

预演会检查安装包，列出将要修改的内容，但不写入仓库。列表里找不到仓库时也可以用它，因为仓库的文件夹由你自己写明。在解压出来的文件夹里运行对应系统的命令，把路径换成你的仓库：

```sh
bash ./install.sh --vault "/path/to/Orbit Test" --dry-run
```

```powershell
.\install.ps1 -Vault "C:\Vaults\Orbit Test" -DryRun
```

路径没有问题，就去掉 `--dry-run` 或 `-DryRun` 再运行一次。

`--offline` 或 `-Offline` 指定另一个存放发布文件的文件夹。`--yes` 或 `-Yes` 关闭所有询问；这时如果 Obsidian 有几个仓库，必须用 `--vault` 或 `-Vault` 写明装进哪一个。这些参数都不会跳过[对早期插件和团队仓库的检查](update.zh-CN.md#从旧版多插件迁移)。

## 首次启动

在新仓库里，会先出现一个窗口，告诉你从哪里打开 Orbit。点**看看第一步怎么走**打开指南；点**开始使用**打开 Orbit 的第一个位置，通常是和 AlphainO 的对话。你的主题保持不变。角落里的小通知会推荐 Orbit 自己的外观：点**试试看**换上，点**撤销**换回来。如果仓库里还有早期的 Orbit 插件，这个窗口不会出现。

<!-- markdownlint-disable MD033 -->
<!-- picture: first-window -->
<p align="center">
  <img src="./assets/readme/plate-first-window-zh.png" alt="Orbit 的第一个窗口，左边是电脑，右边是手机：说明 Orbit 可以用了、从哪里打开，并提供“看看第一步怎么走”和“开始使用”两个按钮。" width="100%"><br>
  <em>在新仓库里第一次启动时，这个窗口告诉你从哪里打开 Orbit。</em>
</p>
<!-- markdownlint-enable MD033 -->

想确认一切正常，可以在 macOS 上按 `Cmd+P`，在 Windows 和 Linux 上按 `Ctrl+P`，打开命令面板，运行**打开看板**。新建一个任务，重启 Obsidian，看看它还在不在。接下来的导览和五件可以先试的事，见[开始使用 Orbit](guide/start.zh-CN.md)。

## 在 iPhone 与 iPad 上安装

这个版本还没有人在真正的 iPhone 或 iPad 上试过。请先在电脑上把 Orbit 装进一个个人测试仓库，再手动把插件复制过去；如果你的 Obsidian Sync 套餐允许这么大的文件，也可以让它传送。团队空间需要 Git，不能这样使用。

### 手动复制插件

1. 在 iPhone 或 iPad 的 Obsidian 里新建 `Orbit Test`，选择存放在 iCloud。
2. 在登录了同一个 iCloud 账号的 Mac 上，用访达打开 `iCloud Drive/Obsidian/Orbit Test/`，按 `Cmd+Shift+.` 显示隐藏文件夹。把电脑上那个仓库里的 `.obsidian/plugins/orbit/` 文件夹复制到这里的同一位置。
3. 等 `main.js`、`manifest.json` 和 `styles.css` 都传到设备上。

### 让 Obsidian Sync 传送插件

`main.js` 将近 9 MB。Obsidian Sync 的标准套餐（Standard）不传送超过 5 MB 的文件，所以插件传不过去；Plus 套餐可以传送 200 MB 以内的文件（[Obsidian 的套餐说明](https://help.obsidian.md/sync/plans)）。

1. 把电脑上的仓库连接到一个单独的测试用远程仓库，再在 iPhone 或 iPad 上新建本地仓库，连接同一个远程仓库。
2. 在两台设备的“设置 → 同步”里打开“第三方插件启用情况”“已安装的第三方插件”和“同步所有其他类型文件”。最后一项传送 Orbit 的任务和评论，任何套餐都能用；如果插件是手动复制的，而笔记由 Obsidian Sync 传送，也要打开它。
3. 等同步完成。

### 启用插件

在设备上打开仓库，在“设置 → 第三方插件”里允许使用第三方插件，刷新列表，启用 Orbit in Obsidian。

## 手动安装

1. 用[核对下载的文件](#核对下载的文件)里的命令核对插件压缩包，文件名换成它自己的，再和 `SHA256SUMS` 里它自己的那一行比较。[自己构建](#从源码构建)的文件不用核对。
2. 在测试仓库里打开“设置 → 第三方插件”，点“已安装插件”旁边的文件夹图标，就会打开 `.obsidian/plugins/`，然后退出 Obsidian。如果要自己找这个文件夹，先显示隐藏文件：访达里按 `Cmd+Shift+.`，文件资源管理器里选“查看 → 显示 → 隐藏的项目”，Linux 上按 `Ctrl+H`。
3. 解压插件压缩包，把里面的 `orbit` 文件夹复制到 `.obsidian/plugins/`。最后 `main.js`、`manifest.json` 和 `styles.css` 要直接放在 `.obsidian/plugins/orbit/` 里，中间不能多一层文件夹。
4. 重新打开仓库，允许使用第三方插件，刷新“已安装插件”，启用 Orbit in Obsidian。随后会看到什么，见[首次启动](#首次启动)。

## 从源码构建

需要 Git 和 Node.js `22.19.0` 或更新版本。构建得到的三个文件和发布包里的相同。

```sh
git clone --branch next --single-branch https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian.git
cd Orbit-in-Obsidian
npm ci --ignore-scripts
npm run build
```

文件生成在 `Obsidian/orbit/dist/`。在测试仓库里新建文件夹 `.obsidian/plugins/orbit/`，把它们复制进去，再做[手动安装](#手动安装)的最后一步。想修改代码，请先读[贡献指南](../CONTRIBUTING.zh-CN.md)。

## 装好以后

想暂停 Orbit，在“设置 → 第三方插件”里把它关掉就行。更新、退回旧版本和卸载见[更新与迁移](update.zh-CN.md)，遇到问题见[故障排查](troubleshooting.zh-CN.md)。这个版本在哪些系统上试过，写在[发布说明](release-notes/0.1.0-dev.24.zh-CN.md#验证状态)里。
