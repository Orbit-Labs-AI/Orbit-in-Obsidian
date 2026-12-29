# 开始使用 Orbit

[English](start.md) | 简体中文

Orbit 运行在 Obsidian 里，把任务、评论、决策、导出和设置收进同一个插件。在电脑上新建一个空的测试仓库来安装它，然后从下面五个入门页面里挑一个开始体验。

## 开始之前

> 请只在新建的空测试仓库里使用这个版本，不要放进有真实笔记的仓库，也不要和旧版 Orbit 插件同时启用。如果要在已有 Orbit 的测试仓库中演练切换，请先阅读[从旧版本换过来](earlier.zh-CN.md)。

你需要电脑版 Obsidian 1.15 或更新版本（macOS、Windows 或 Linux），以及已校验的插件 zip 安装包（一键离线安装包尚未发布）。解压后会得到一个 `orbit` 文件夹，包含 `main.js`、`manifest.json` 和 `styles.css`。

## 安装 Orbit

请在电脑上完成安装。

1. 在 Obsidian 左下角打开仓库菜单，选“管理仓库”。在“创建新仓库”旁点“创建”，取个名字（例如 `Orbit test`），选一个在其他仓库之外的普通文件夹，然后点“创建”。
2. 打开 Obsidian 设置（左下角齿轮），进入“第三方插件”，点“已安装插件”旁的文件夹图标找到 `.obsidian/plugins/`，然后完全退出 Obsidian。
3. 把 `orbit` 文件夹复制到 `.obsidian/plugins/` 中，让 `main.js`、`manifest.json` 和 `styles.css` 直接位于 `.obsidian/plugins/orbit/` 下（macOS 在访达里按 Cmd+Shift+. 显示隐藏文件夹；Windows 在文件资源管理器里开启显示隐藏项目；Linux 按 Ctrl+H）。
4. 重新打开测试仓库，进入“第三方插件”，如有提示则关闭安全模式，点“已安装插件”旁的刷新图标，开启 Orbit in Obsidian。

关掉设置后，Orbit 立即就能使用，不会改动你当前的主题。

## 第一个窗口

安装或更新后，Orbit 会直接启动，保留你原来的 Obsidian 主题。新仓库首次启动且尚未启用 Orbit 外观时，角落里只会弹出一条自动消失的轻提示，提供**试试看**（试用后提供**撤销**）让你体验 Orbit 自己的外观，之后不会再出现。平时随时可以在 Obsidian 设置的 Orbit in Obsidian 或命令面板里切换外观（见[语言、外观和正文宽度](settings.zh-CN.md#语言外观和正文宽度)）。

只有某项设置没有合适的默认值、确实需要你决定时，才会弹出**Orbit 可以用了**（更新带来新选项时为**Orbit 更新了**），只列出新增的部分。点**开始使用**或关闭窗口即可完成；如果没关掉就退出了 Obsidian，下次打开时会再出现一次。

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
2. 解压新的 zip 安装包，仅用里面的 `main.js`、`manifest.json` 和 `styles.css` 替换测试仓库 `.obsidian/plugins/orbit/` 中的同名文件（保留 `data.json`，不要替换整个文件夹）。macOS 在访达里按 Cmd+Shift+. 显示以点开头的文件夹；Windows 在文件资源管理器里开启显示隐藏项目；Linux 在文件管理器里按 Ctrl+H。
3. 重新打开 Obsidian。

## 暂停或移除

在“第三方插件”里关掉 Orbit in Obsidian 即可暂停使用，笔记不会受影响。Orbit 的记录放在测试仓库的 `Orbit-Ob/` 文件夹里，请不要手动修改里面的文件。重新开启插件后，任务、评论和决策都会回来。

如果只删除 `main.js`、`manifest.json` 和 `styles.css`（并关闭 `orbit`），`data.json`、笔记和 `Orbit-Ob/` 都会保留。要彻底删除这个测试仓库里的一切，关闭它并删掉它的文件夹即可。你的其他仓库不受影响，Obsidian 只在这台电脑上为该测试仓库保留一小份本地副本。
