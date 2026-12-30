# 开始使用 Orbit

[English](start.md) | 简体中文

Orbit 运行在 Obsidian 里，把任务、评论、决策、导出和设置收进同一个插件。在电脑上新建一个空的测试仓库来安装它，然后从下面五个入门页面里挑一个开始体验。

## 开始之前

> 请只在新建的空测试仓库里使用这个版本，不要放进有真实笔记的仓库。如果要在已有旧版 Orbit 的测试仓库中演练切换，请先阅读[从旧版本换过来](earlier.zh-CN.md)，让新版在旧插件旁保持休眠，直到你完成切换。

请使用电脑版 Obsidian 1.15.0 或更新版本（macOS、Windows 或 Linux）。可以从发布包里的离线安装程序安装，也可以用只有插件的 ZIP，或从源码构建。

## 安装 Orbit

请在电脑上完成安装。

1. 在 Obsidian 左下角打开仓库菜单，选“管理仓库”。在“创建新仓库”旁点“创建”，取个名字（例如 `Orbit Test`），选一个在其他仓库之外的普通文件夹，然后点“创建”。先打开一次这个仓库，再完全退出 Obsidian。使用发布包时，在[发布页面](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases)找到 `orbit-installer.zip`，并与同一版本的 `SHA256SUMS` 条目核对。
2. 把整个安装包解压到仓库之外的新文件夹，并让其中的文件保持在一起；不要打开里面的插件 ZIP。macOS 双击 `Install-Orbit.command`；Windows 双击 `Install-Orbit.cmd`；Linux 在解压后的文件夹里运行 `bash ./install.sh`。
3. 核对 Obsidian 已知仓库列表中的完整路径。只有一个仓库时，在 `Install into this vault? [Y/n]` 处按 Enter 接受，或输入 `n` 停止。有多个仓库时，输入 `Orbit Test` 旁边的编号。如果提示退出 Obsidian，请退出并按 Enter，或输入 `q` 停止。安装程序会按内置校验值和发布信息核对安装包，并且只启用插件 `orbit`。
4. 看到 `Installed Orbit in Obsidian` 后，重新打开测试仓库。如有提示，在“设置 → 第三方插件”中允许这个测试仓库使用第三方插件，并确认 Orbit in Obsidian 已开启。

使用只有插件的 ZIP 时，先核对那个文件在发布版 `SHA256SUMS` 中的条目，再按[手动安装](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/next/docs/install.zh-CN.md#%E6%89%8B%E5%8A%A8%E5%AE%89%E8%A3%85)把其中的 `orbit` 文件夹复制到 `.obsidian/plugins/`。从源码构建会生成同样的三个文件到 `Obsidian/orbit/dist/`；命令见[包说明](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/next/Obsidian/orbit/README.zh-CN.md#%E4%BB%8E%E6%BA%90%E7%A0%81%E6%9E%84%E5%BB%BA)。如果被 Gatekeeper 或 SmartScreen 拦截，请保持系统保护开启，并重新核对下载来源和校验值。

关掉设置后，Orbit 立即就能使用，不会修改你当前的主题。

## 第一个窗口

安装或更新后，Orbit 会直接启动，保留你原来的 Obsidian 主题。新仓库首次启动且尚未启用 Orbit 外观时，角落里只会弹出一条自动消失的轻提示，提供**试试看**（试用后提供**撤销**）让你体验 Orbit 自己的外观，之后不会再出现。平时随时可以在 Obsidian 设置的 Orbit in Obsidian 或命令面板里切换外观（见[语言、外观和正文宽度](settings.zh-CN.md#语言外观和正文宽度)）。

在一台设备上第一次启动时，会弹出一次**Orbit 可以用了**，告诉你在这台设备上从哪里打开 Orbit。点**看看第一步怎么走**打开指南，或者点**开始使用**自己先看看；按 Esc 或点叉号也能关掉，之后不会再出现。如果这里用过早先的 Orbit，就不会弹出这个窗口；旧插件还开着时，会先请你完成切换（见[从旧版本换过来](earlier.zh-CN.md)）。

以后只有某项设置没有合适的默认值、确实需要你决定时，它才会再次弹出，标题是**Orbit 可以用了**，更新带来新选项时是**Orbit 更新了**，只列出新增的部分。平时随时可以在命令面板运行**打开指南**。

## 上手步骤和界面导览

指南首页的上方有一份简短的清单：写下一项任务、评论一篇笔记、找到一项设置、熟悉界面。下一步会说明它的用处，并带有一个直接打开对应位置的按钮；旁边的**查看做法**会打开讲解它的页面。真正做完后，这一步会自动标为完成。写过任务和评论后，清单会收成一行，点这一行可以再次展开。

**熟悉界面**会开始导览，依次介绍看板、收件箱、评论和决策。卡片开着的时候，你可以直接试用它介绍的位置。随时可以关掉卡片，之后在指南里从停下的地方继续，重启后也一样。已停用的功能不会出现在导览里。

在这台设备上第一次打开某个模块时，还会有一个浮动卡片逐步指出它的主要操作。随时可以关掉；指南里可以重看每个模块的引导，也可以重置，让它们在下次打开时再次出现。

## 先试这五件事

下面每篇指南各自完整讲解一件事，点开就能跟着做：

- [写下一项任务](tasks.zh-CN.md#写下一项任务)，看看看板怎么安排接下来要做的事。
- [给笔记写评论](comment.zh-CN.md#写评论)，在文字旁边记想法而不修改正文。
- [写下要决定的问题](decide.zh-CN.md#写下问题)，以后还能查到当初为什么那样选。
- [选择导出格式](export.zh-CN.md#选择格式)，把笔记导出为 PDF 或 Word 文档。
- [说出问题，或者查找设置](settings.zh-CN.md#说出问题或者查找设置)，用自己的话直接找到对应选项。

## 更新 Orbit

更新会保留测试仓库里的任务、评论、决策、已解决的讨论、设置和已停用的功能。更新前建议在同步范围外备份测试仓库并保留旧版 zip，万一新版本无法启动可以恢复。

1. 完全退出 Obsidian。
2. 重新运行新版 `orbit-installer.zip` 里的离线安装程序，或解压仅含插件的 ZIP（`orbit-<version>.zip`），仅用其中的 `main.js`、`manifest.json` 和 `styles.css` 替换测试仓库 `.obsidian/plugins/orbit/` 中的同名文件（保留 `data.json`，不要替换整个文件夹）。macOS 在访达里按 Cmd+Shift+. 显示以点开头的文件夹；Windows 在文件资源管理器里开启显示隐藏项目；Linux 在文件管理器里按 Ctrl+H。
3. 重新打开 Obsidian。

## 暂停或移除

在“第三方插件”里关掉 Orbit in Obsidian 即可暂停使用，笔记不会受影响。Orbit 的记录放在测试仓库的 `Orbit-Ob/` 文件夹里，请不要手动修改里面的文件。重新开启插件后，任务、评论和决策都会回来。

如果只删除 `main.js`、`manifest.json` 和 `styles.css`（并关闭 `orbit`），`data.json`、笔记和 `Orbit-Ob/` 都会保留。要彻底删除这个测试仓库里的一切，关闭它并删掉它的文件夹即可。你的其他仓库不受影响，Obsidian 只在这台电脑上为该测试仓库保留一小份本地副本。
