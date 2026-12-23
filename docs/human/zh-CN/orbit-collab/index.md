---
added: 2026-11-15
updated: 2026-12-23
---

# 开始使用 Orbit in Obsidian

[English](../../en-US/orbit-collab/index.md) | 简体中文 · [全部文档](../../../README.zh-CN.md)

> [!CAUTION]
> 本指南由 Agent 根据源码撰写，还没有人审阅过。

Orbit in Obsidian 团队协作版把一个 Obsidian 知识库变成团队共同工作的地方。每个人的电脑上都有一份完整的知识库，修改通过 Git 从一台电脑传到其他电脑，Orbit 不需要自己的服务器。笔记始终是普通的 Markdown 文件。Agent 也可以在同一个知识库里工作，它的权限和运行它的成员一样。

## 你需要什么

- 一台 macOS、Windows 或 Linux 电脑，装有 Obsidian 1.14 或更新的版本。
- Git 2.38 或更新的版本。Orbit Sync 用它共享知识库。
- 一个 GitHub 账号。Orbit 靠你在那里的登录名认出你，所以一个人使用时也需要。

## 加入团队

团队的知识库里已经有 Orbit 和它的设置，你不用安装任何东西。

1. 请维护者让你访问知识库在 GitHub 上的仓库，再把它克隆到你的电脑上。
2. 在知识库的文件夹里告诉 Git 你是谁。这个地址可以在 GitHub 的邮箱设置里看到：

```sh
git config user.email "<id>+<login>@users.noreply.github.com"
```

3. 在 Obsidian 里选择“打开本地仓库”，再选择“信任仓库作者并启用插件”。

如果状态栏这时显示 **Orbit · 设置身份**，请看[你的名字](pages.md#你的名字)，那里说明还缺什么。[Orbit 的新版本](updates.md)和团队设置的改动，会随同步一起到来。

## 在自己的知识库里安装 Orbit

1. 只有知识库是 Git 仓库时，Orbit 才能认出你。在知识库的文件夹里打开终端，如果它还不是仓库，先运行 `git init`，再用[上面](#加入团队)的命令告诉 Git 你是谁。
2. 用 Obsidian 打开一次这个知识库，安装程序才能找到它。然后退出 Obsidian。
3. 在[发布页面](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases)上打开最新的、名为“Orbit in Obsidian Team”的一项。下载 `orbit-installer-macos-linux.zip`，Windows 则下载 `orbit-installer-windows.zip`，然后解压。
4. 启动安装程序，选择你的知识库。怎样启动要看那一项是什么：开发版在 GitHub 上标为“Pre-release”。

| 系统 | 正式版 | 标为“Pre-release” |
| --- | --- | --- |
| macOS | 双击 `Install-Orbit.command` | 运行 `bash install.sh --pre` |
| Windows | 双击 `Install-Orbit.cmd` | 运行 `.\Install-Orbit.cmd -Pre` |
| Linux | 运行 `bash install.sh` | 运行 `bash install.sh --pre` |

“运行”是指在解压后的文件夹里打开终端，输入这条命令。在 Linux 上，安装程序需要 `curl` 和 `python3`。

5. 用 Obsidian 打开知识库。如果它询问，选择“信任仓库作者并启用插件”。如果没有询问，到 Obsidian 的设置里看看“第三方插件”是否已经启用。

- 如果安装程序说没有可用的版本，是因为启动时没有加 `--pre`。这时它只找正式版。
- 它会用这次发布的校验和核对每个下载的文件。你的设置和其他插件保持不变。任何一步失败，它都会把一切恢复原样。
- 要更新，再运行一次。要移除插件，运行时加上 `--uninstall`。插件的设置和你的笔记都会保留。
- 如果仓库是私有的，先用 `gh auth login` 登录，或者把令牌放进 `GITHUB_TOKEN`。
- 它不会安装到团队的知识库里，因为那里的插件由 Orbit Sync 带来；也不会安装到正在使用个人效率版的知识库里。

想和别人共享这个知识库，请接着看[建立团队知识库](maintainers.md#建立团队知识库)。

### 安装程序的选项

| macOS 和 Linux | Windows | 作用 |
| --- | --- | --- |
| `--vault <folder>` | `-Vault <folder>` | 直接使用这个知识库，不再询问 |
| `--pre` | `-Pre` | 也考虑开发版 |
| `--version <version>` | `-Version <version>` | 只安装指定的版本 |
| `--dry-run` | `-DryRun` | 核对下载的文件，显示会改动什么，但不做任何改动 |
| `--downgrade` | `-Downgrade` | 允许安装比现有版本更旧的版本 |
| `--offline <folder>` | `-Offline <folder>` | 从这个文件夹里取发布的文件，不从 GitHub 下载 |
| `--yes` | `-Yes` | 什么都不问。如果你有多个知识库，还要用 `--vault` 指定一个 |
| `--uninstall` | `-Uninstall` | 移除插件 |
| `--team-vault` | `-TeamVault` | 仅供[维护者](maintainers.md#发布插件)使用：替换整个团队的插件 |

## 第一天

你刚开始使用时，**新手指南**会在启动后不久自动打开；在团队里，它会等到第一次同步完成。它列出最初的几个步骤，做完一步就打一个勾。**带我看看**会带你认识窗口的各个部分。如果暂时不想共享自己的知识库，选择**先一个人使用**。

Orbit 的界面默认是中文。想用英文，就打开 Orbit Identity 的设置，修改**语言**（在英文界面里叫 Language）。

| 位置 | 那里有什么 |
| --- | --- |
| 左侧边栏 | 文件，分成几栏：给人用的在上面，Agent 和插件的在下面 |
| 最左边的功能区 | 看板、通知、评论和 GitHub 的按钮 |
| 右侧边栏 | 通知收件箱，以及当前页面的评论。Obsidian 自带的标签页，例如“反向链接”和“大纲”，一开始是关闭的。打开一个并点击它的内容，它就会留下 |
| 页面开头 | 谁写了它，由谁负责，谁来审阅 |
| 页面右边缘 | 这个页面的评论和修改记录 |
| 底部的状态栏 | 你的名字、有多少事在等你，以及知识库上次同步的时间 |

可以先试试这些：

| 试一试 | 详细说明 |
| --- | --- |
| 在页面里写点什么。几秒后其他人就能看到，不需要保存，也不需要发送 | [你的名字和你的页面](pages.md)、[同步](sync.md) |
| 点击铃铛，看看什么事在等你 | [通知收件箱](notifications.md) |
| 选中一段文字，写一条评论 | [评论与修改记录](comments.md) |
| 打开看板，点击**新建任务** | [任务与看板](tasks.md) |
| 团队需要做决定时，在页面里输入 `/vote` | [决策与页面审阅](decisions.md) |

最好先知道：

- 有这个知识库的人，都能读到里面的一切。只给自己看的内容，放进知识库顶层的 `私有` 文件夹。它从不离开你的电脑。
- 如果你不能编辑某个页面，正文上方会有一栏写明由谁负责，见[不能编辑页面时](pages.md#不能编辑页面时)。
- 你自己要在知识库里使用 Git 时，先[暂停同步](sync.md#暂停)。
- 如果已经读过的内容又显示为未读，请检查电脑的日期和时间。时钟调准后，已读标记就会恢复。

## 每个插件做什么

| 插件 | 作用 | 指南 |
| --- | --- | --- |
| **Orbit Identity** | 知道你是谁。记下谁写了页面、由谁负责，并告诉你能不能编辑它 | [你的名字和你的页面](pages.md) |
| **Orbit Sync** | 把你的修改发给其他人，也取回他们的修改。两个人改同一个页面时，把两边合在一起 | [同步](sync.md) |
| **Orbit Split View** | 把文件列表分成几栏。移动、归档和找回文件 | [文件与文件夹](files.md) |
| **Orbit Board** | 把所有笔记里的任务显示为列表、表格、看板或白板 | [任务与看板](tasks.md) |
| **Orbit Comments** | 在正文旁边讨论，并显示谁改过页面 | [评论与修改记录](comments.md) |
| **Orbit Decisions** | 让团队在页面里投票 | [决策与页面审阅](decisions.md) |
| **Orbit Notify** | 告诉你什么事在等你、有什么新消息，并显示整个团队做了什么 | [通知收件箱](notifications.md)、[团队动态与统计](activity.md) |
| **Orbit Projects** | 把 GitHub 的议题和拉取请求显示在笔记旁边，也能把页面发布到那里 | [项目与 GitHub](projects.md) |
| **Orbit Cards** | 把链接显示为卡片：X 帖子、GitHub 条目、网页 | [卡片和图表](cards-and-diagrams.md) |
| **Diagrams** | 让图表使用你的主题配色，还能绘制热力图和文件夹地图 | [卡片和图表](cards-and-diagrams.md#图表) |

Orbit Board、Orbit Comments、Orbit Decisions 和 Orbit Notify 需要 Orbit Identity。其余 5 个插件在不属于团队的知识库里也可以单独使用。

## 接下来看什么

- 你负责维护团队的知识库：[维护者指南](maintainers.md)。
- 有 Agent 和你一起工作：[桥接参考](../../../agent/orbit-collab/agent-bridge-reference.zh-CN.md)列出它能请 Orbit 做的事。
- 你一个人使用，不想要 Git，也不想要账号：[个人效率版](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/README.zh-CN.md)。
- 你在找别的内容：[全部文档](../../../README.zh-CN.md)。
