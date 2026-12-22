# Orbit in Obsidian

[English](README.md) | 简体中文

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Obsidian](https://img.shields.io/badge/Obsidian-desktop-7C3AED?logo=obsidian&logoColor=white)](https://obsidian.md/)
[![Documentation](https://img.shields.io/badge/docs-English%20%7C%20Simplified%20Chinese-blue)](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/README.md)

**把 Obsidian 笔记库变成工作空间的插件，团队和个人都能用。**

Orbit in Obsidian 是 [Orbit Labs](https://github.com/Orbit-Labs-AI) 的产品，分为共用同一核心的两个版本：

| 版本 | 适用于 | 内容 |
| --- | --- | --- |
| **团队协作版**（Team） | 通过 Git 共享一个笔记库的团队 | 两个共享核心和十个插件：身份与权限、任务与看板、评论、决策、通知与团队动态、Git 同步、分栏文件浏览、图表、链接卡片和 GitHub 项目。内部名称和分支：`orbit-collab`。 |
| **个人效率版**（Personal） | 一个人的笔记库 | 六个离线核心插件（个人记录与任务/审阅/批注/三源历史/选择记录/文档生命周期、看板、通知与统计、三栏文件浏览、图表、独立 Orbit PDF）外加两个可选联网插件（Orbit Projects、Orbit Cards），全部收口在单一 `Orbit/` 目录。不涉及成员与协作，不需要 Git。内部名称和分支：`orbit-personal`。 |

一个笔记库只运行其中一个版本，不能同时使用两个。更新时每个插件都保留插件 ID、设置和记录。团队的各台设备通常可以先后更新；某个版本需要所有设备都先更新才能使用时，它的更新日志会首先说明，0.1.0-dev.18 就是如此。

## 团队协作版

| 插件 | 作用 | 指南 |
| --- | --- | --- |
| Orbit Identity | 你在库中的身份、成员及其文件夹、文件夹负责人与权限、署名、提醒和新手指南 | [English](Obsidian/orbit-identity/README.md) · [简体中文](Obsidian/orbit-identity/README.zh-CN.md) |
| Orbit Board | 带关系的任务，提供列表、表格、看板和白板布局，以及提及、审阅、决策、讨论和留言板 | [English](Obsidian/orbit-board/README.md) · [简体中文](Obsidian/orbit-board/README.zh-CN.md) |
| Orbit Decisions | 笔记中的投票与决策 | [English](Obsidian/orbit-decisions/README.md) · [简体中文](Obsidian/orbit-decisions/README.zh-CN.md) |
| Orbit Comments | 针对文字和整个结构的评论，显示在页边和侧栏中，支持讨论、表情回应、解决、Agent 的评论，以及每个页面的修改记录 | [English](Obsidian/orbit-comments/README.md) · [简体中文](Obsidian/orbit-comments/README.zh-CN.md) |
| Orbit Notify | 系统横幅、与看板对应的待办和动态、通知、团队动态及其统计 | [English](Obsidian/orbit-notify/README.md) · [简体中文](Obsidian/orbit-notify/README.zh-CN.md) |
| Orbit Sync | 通过 Git 提交、合并和推送笔记库，并共享团队设置 | [English](Obsidian/orbit-sync/README.md) · [简体中文](Obsidian/orbit-sync/README.zh-CN.md) |
| Orbit Split View | 分为三栏的文件浏览器，日志和 Agent 文档有各自的视图 | [English](Obsidian/split-explorer/README.md) · [简体中文](Obsidian/split-explorer/README.zh-CN.md) |
| Diagrams | 采用主题配色的 Mermaid 图表、热力图和文件夹图 | [English](Obsidian/diagrams/README.md) · [简体中文](Obsidian/diagrams/README.zh-CN.md) |
| Orbit Cards | 把 X 帖子、GitHub 条目和网页显示为卡片 | [English](Obsidian/tweet-card/README.md) · [简体中文](Obsidian/tweet-card/README.zh-CN.md) |
| Orbit Projects | 把项目文件夹智能绑定到 GitHub 仓库，提供升级版议题与拉取请求详情审阅和定稿发布 | [English](Obsidian/orbit-projects/README.md) · [简体中文](Obsidian/orbit-projects/README.zh-CN.md) |

它们共同建立在两个版本共享的基础层 [`Obsidian/orbit-core`](Obsidian/orbit-core/README.zh-CN.md)，以及协作协议、构建工具和 Agent 桥接所在的 [`Obsidian/orbit-collab-core`](Obsidian/orbit-collab-core/README.zh-CN.md) 之上。界面默认中文，可切换为英文。

## 个人效率版

`orbit-personal` 分支上的[个人效率版指南](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/README.zh-CN.md)（[English](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/README.md)）介绍各插件、它们在库中保存的内容（只有一个文件夹 `Orbit/`）、设置和限制；它的[设计](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/docs/design.md)（英文）记录了产品规则。

## 安装

Orbit in Obsidian 运行在 macOS、Windows 和 Linux 上的 Obsidian 桌面版中，没有上架 Obsidian 的社区插件市场。

- **一步安装。** 在[发布页面](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases)下载所需版本的 `orbit-installer-macos-linux.zip`（macOS 和 Linux）或 `orbit-installer-windows.zip`（Windows），解压后运行安装程序：macOS 上双击 `Install-Orbit.command`，Windows 上双击 `Install-Orbit.cmd`，Linux 上运行 `sh install.sh`。它会找到电脑上的笔记库并请你选择一个，用发布附带的校验和检查每个下载文件（能发现损坏的下载，但无法发现被替换的发布），安装并启用插件，不改动你的其他插件和各插件的设置。再次运行即可更新；`--uninstall` 移除插件（保留其设置），`--dry-run` 只显示将要做的改动；团队库需要加 `--team-vault`，因为团队的构建由 Orbit Sync 送达。仓库目前是私有的，安装程序会使用 `GITHUB_TOKEN` 或 `GH_TOKEN` 中的令牌，或通过 GitHub CLI 登录。
- **从源码安装。** 构建团队协作版并安装到你有权修改的笔记库：

  ```sh
  node Obsidian/orbit-collab-core/build.mjs
  node Obsidian/orbit-collab-core/install.mjs "/path/to/your vault" --enable
  ```

  个人效率版在 `orbit-personal` 分支上：

  ```sh
  cd Obsidian/orbit-personal
  node build.mjs
  node install.mjs "/path/to/your vault" --enable
  ```

首次安装后，Obsidian 中会打开新手指南。

## 文档

- [功能全景手册](docs/human/zh-CN/orbit-collab/features.md)（[English](docs/human/en-US/orbit-collab/features.md)）：面向日常用户的中英文完整功能说明，覆盖团队协作版与个人效率版全部能力。
- [文档库](docs/README.md)：面向人的中英文产品指南，以及面向 Agent 和开发者的规范。
- 团队协作版的[更新日志](Obsidian/orbit-collab-core/CHANGELOG.zh-CN.md)（[English](Obsidian/orbit-collab-core/CHANGELOG.md)），个人效率版的更新日志在 `orbit-personal` 分支上。
- [协议](Obsidian/orbit-collab-core/CONTRACT.md)（英文）：团队协作版的记录、格式和 Agent 操作。

## 开发

| 路径 | 职责 |
| --- | --- |
| `Obsidian/orbit-core/` | 两个版本共享：运行时、UI 组件、样式、存储、Markdown AST、统计、打包工具 |
| `Obsidian/orbit-collab-core/` | 团队协作版：套件清单、协议、构建、安装、Agent 桥接和测试 |
| `Obsidian/orbit-identity/` … `orbit-projects/`、`split-explorer/`、`diagrams/`、`tweet-card/` | 团队协作版的十个插件 |
| `Obsidian/orbit-personal/` | 个人效率版（在 `orbit-personal` 分支开发）：个人核心与模块化插件 |
| `scripts/` | 发布规则，以及两条开发线之间共享核心的同步 |
| `docs/` | 文档库和发布流程 |

需要 Node.js 22.19 或更高版本，无需安装 npm 依赖。检查团队协作版：

```sh
node Obsidian/orbit-collab-core/build.mjs --check
node Obsidian/orbit-collab-core/test/run-suites.mjs
node --test scripts/release-policy.test.mjs
```

检查个人效率版：在 `Obsidian/orbit-personal` 中运行 `npm run check` 和 `npm test`。Obsidian 内的行为只在隔离的端到端测试环境中检查（[测试指南](Obsidian/orbit-collab-core/docs/testing.md)，英文），从不在真实的笔记库中检查。[开发约定](Obsidian/orbit-collab-core/docs/development.md)（英文）说明一轮工作如何从需求走到发布。

## 分支与发布

`main` 只保存已发布的版本。团队协作版在 `orbit-collab` 上开发，个人效率版在 `orbit-personal` 上开发，两者通过 `scripts/sync-orbit-core.mjs` 共享 `Obsidian/orbit-core`。一个版本通过合并提交的版本发布拉取请求进入 `main`，打上 `orbit-collab-v<version>` 或 `orbit-personal-v<version>` 标签，并附中英文说明发布；开发版可以作为预发布版本发布。见[发布流程](docs/releases.zh-CN.md)。

本仓库延续了始于 [Orbit-Labs-AI/Orbit-Tools](https://github.com/Orbit-Labs-AI/Orbit-Tools) 的开发：历史、提交哈希和标签都保持不变，引用它们的既有记录依然有效（[旧版本](docs/releases.zh-CN.md#旧版本)）。

## 参与贡献

提交议题或拉取请求之前，请阅读 [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md)；AI 编程 Agent 还需遵循 [AGENTS.zh-CN.md](AGENTS.zh-CN.md)。

## 许可证

[MIT](LICENSE) © 2026 Orbit Labs。
