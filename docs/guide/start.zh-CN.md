# 开始使用 Orbit

[English](start.md) | 简体中文

Orbit 把任务、评论、决策和导出放进同一个 Obsidian 插件。如果已经装好，可以直接[试用这些功能](#先试这五件事)。

## 开始之前

> 请只在新建的空测试仓库里使用这个版本，切勿放入真实笔记。要在旧版测试仓库里演练升级，请先[核对切换条件](earlier.zh-CN.md)。

离线安装程序适用于 macOS、Windows 和 Linux，需要 Obsidian 1.15.0 或更新版本。[在 iPhone 与 iPad 上安装](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/next/docs/install.zh-CN.md#在-iphone-与-ipad-上安装)时，请从电脑传入插件。

## 安装 Orbit

1. 在 Obsidian 左下角打开仓库菜单，选“管理仓库”。点“创建新仓库”旁的“创建”，取名为 `Orbit Test`，位置选在其他仓库以外的文件夹。
2. 打开一次新仓库，然后完全退出 Obsidian。
3. 找到随这个版本提供的 `orbit-installer.zip`。如果版本[已经发布](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases)，请连同 `SHA256SUMS` 一起下载，用其中对应的条目核对 ZIP 的校验值。
4. 把整个安装包解压到仓库以外的新文件夹。文件放在一起，不要解压里面的 ZIP。
5. 启动安装程序。macOS 双击 `Install-Orbit.command`，Windows 双击 `Install-Orbit.cmd`，Linux 在解压后的文件夹中运行 `bash ./install.sh`。
6. 核对窗口中仓库的完整路径。只有一个仓库时，在 `Install into this vault? [Y/n]` 处按 Enter 确认，或输入 `n` 停止。有多个仓库时，输入 `Orbit Test` 旁的编号。如果提示退出 Obsidian，请退出后按 Enter，或输入 `q` 停止。
7. 看到 `Installed Orbit in Obsidian` 后，重新打开测试仓库。进入“设置 → 第三方插件”，按提示允许使用第三方插件，确认 Orbit in Obsidian 已开启。

安装程序会先核对安装包，再复制文件，并且只启用 Orbit。如果 Gatekeeper 或 SmartScreen 拦截了它，请保持系统保护开启，重新核对来源和校验值。

如果 ZIP 里只有插件，请核对它在 `SHA256SUMS` 中的条目，再按[手动安装说明](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/next/docs/install.zh-CN.md#手动安装)把 `orbit` 文件夹复制到 `.obsidian/plugins/`。[从源码构建](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/next/Obsidian/orbit/README.zh-CN.md#从源码构建)会在 `Obsidian/orbit/dist/` 生成同样的三个文件。

## 第一个窗口

首次在这台设备上打开时，**Orbit 可以用了**窗口会介绍从哪里打开各项功能。点**看看第一步怎么走**打开指南，或点**开始使用**打开功能区里的第一项 Orbit 功能。按 Esc 或点关闭按钮即可关掉窗口。它只出现一次；如果窗口还开着就退出了 Obsidian，可能会再出现一次。

在这台设备上用过旧版 Orbit，就不会看到欢迎窗口。包含使用数据功能的版本首次运行时，还会列出[使用数据设置](settings.zh-CN.md#发送哪些使用数据)，它默认关闭，由你决定是否打开。更新以后，只有出现新的设置时，窗口才会以**Orbit 更新了**为标题再次打开，点**继续**即可关闭。随时可以在命令面板运行**打开指南**。

安装和更新都不会更换主题。如果新仓库没有使用 Orbit 外观，会出现一次提示：点**试试看**换用，不喜欢就点**撤销**。以后仍可[切换主题](settings.zh-CN.md#语言外观和正文宽度)。

## 上手步骤和界面导览

指南首页列出四步：写下一项任务、评论一篇笔记、找到一项设置、熟悉界面。可以点按钮直接试用，也可以点**查看做法**读说明。实际做完一步，Orbit 就会自动打勾。写过任务和评论后，清单会收成一行，点一下即可展开。

点**熟悉界面**，依次了解看板、收件箱、评论和决策。已停用的功能会自动跳过。导览卡片开着时就能试用各项操作。随时可以关闭卡片，重启后也能从指南里接着看。

首次在这台设备上打开模块时，卡片会逐步介绍主要操作。可以随时关闭，在指南里重看，也可以重置引导，让卡片再次出现。

想知道当前页面怎么用，点标题栏里的问号**怎么用**；页面较窄时，它在**更多**里。弹窗和设置分组标题旁也有这个问号。点它会打开指南中对应的章节。

## 先试这五件事

- [写下一项任务](tasks.zh-CN.md#写下一项任务)，看看看板怎么安排接下来要做的事。
- [给笔记写评论](comment.zh-CN.md#写评论)，在文字旁边记想法而不修改正文。
- [写下要决定的问题](decide.zh-CN.md#写下问题)，以后还能查到当初为什么那样选。
- [选择导出格式](export.zh-CN.md#选择格式)，把笔记导出为 PDF 或 Word 文档。
- [说出问题，或者查找设置](settings.zh-CN.md#说出问题或者查找设置)，用自己的话直接找到对应选项。

## 更新 Orbit

在同步范围外备份测试仓库，并保留旧版 ZIP。更新会保留任务、评论、已解决的讨论、决策、设置以及各功能的停用状态。

1. 完全退出 Obsidian。运行新版离线安装程序，或解压仅含插件的 ZIP（已发布的版本名为 `orbit-<version>.zip`）。
2. 手动更新时，只替换 `.obsidian/plugins/orbit/` 下的 `main.js`、`manifest.json` 和 `styles.css`，保留 `data.json` 和原文件夹。要显示隐藏文件夹，macOS 在访达中按 Cmd+Shift+.，Windows 在文件资源管理器中显示隐藏项目，Linux 按 Ctrl+H。
3. 重新打开 Obsidian。如果新版连续两次启动失败，Orbit 可以提示你恢复这台电脑上最近一个正常运行过的版本。恢复只替换插件，不替换笔记。必要时，可用旧版 ZIP 再按上述步骤手动安装。

## 暂停或移除

在“第三方插件”中关闭 Orbit 即可暂停使用。重新开启后，仍能看到任务、评论和决策。请勿手动修改 `Orbit-Ob/` 中的记录。

在个人测试仓库中，运行安装程序的卸载命令（`bash ./install.sh --uninstall`，PowerShell 用 `-Uninstall`）会停用 `orbit`，删除三个程序文件，保留 `data.json`、笔记和记录。如果仓库由他人管理，安装程序可能会拒绝卸载。

要删除测试仓库本身，先关闭它，再删除它的文件夹。其他仓库不受影响。Orbit 存放在仓库之外的草稿、缓存和副本会留在这台设备上。
