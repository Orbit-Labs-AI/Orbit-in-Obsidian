# Orbit in Obsidian

[English](README.md) | 简体中文

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Obsidian](https://img.shields.io/badge/Obsidian-desktop-7C3AED?logo=obsidian&logoColor=white)](https://obsidian.md/)
[![Documentation](https://img.shields.io/badge/docs-English%20%7C%20Simplified%20Chinese-blue)](docs/README.zh-CN.md)

把 Obsidian 笔记中的一条提及转成任务，在原文旁讨论，交接前再审阅页面。Orbit 把这些工作留在知识库里。笔记仍是你电脑上的普通 Markdown 文件。Agent 与其他参与者遵守相同的权限规则。

**我该用哪个版本？** 已在使用的知识库请按下方对应版本的指南安装。我们正在 `next` 分支把两个版本整合为同一个插件。请勿用这个开发分支升级日常使用的库。你可以查看[开发里程碑](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1)，也可以[参与贡献](CONTRIBUTING.zh-CN.md)。

## 可用版本

| | 团队协作版（Team） | 个人效率版（Personal） |
| --- | --- | --- |
| 适合 | 通过 Git 共享一个知识库的团队 | 一个人的知识库，不需要 Git，也不需要账号 |
| 包含什么 | 10 个插件：成员与权限、同步、分栏的文件列表、任务、评论、投票与页面审阅、通知与统计、GitHub 项目、链接卡片、图表 | 6 个不联网的插件：任务、评论、每篇笔记的历史、选择记录、通知、分栏的文件列表、图表、导出 PDF。另有 2 个可以选装：GitHub 项目和链接卡片 |
| 分支 | `orbit-collab` | `orbit-personal` |
| 从这里开始 | [指南](docs/human/zh-CN/orbit-collab/index.md) | [指南](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/README.zh-CN.md) |

- 一个知识库只用一个版本，不能两个同时用。安装程序会拒绝混装。
- 界面默认是中文，可以在设置里改成英文。
- 更新会保留你的设置和记录。团队里的电脑可以先后更新。如果某个版本需要所有电脑都先更新，它的更新日志会在开头说明。

## 安装

Orbit 在 Obsidian 桌面版里运行，需要 1.14 或更新的版本，支持 macOS、Windows 和 Linux。团队协作版还需要 Git 2.38 或更新的版本，以及一个 GitHub 账号。Obsidian 自己的第三方插件列表里没有 Orbit。

| 你想要 | 怎么做 |
| --- | --- |
| 加入一个使用 Orbit 的团队 | 什么都不用安装：团队的知识库里已经带有 Orbit。见[加入团队](docs/human/zh-CN/orbit-collab/index.md#加入团队) |
| 在自己的知识库里使用团队协作版 | 从[发布页面](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases)下载安装程序并启动它。见[在自己的知识库里安装 Orbit](docs/human/zh-CN/orbit-collab/index.md#在自己的知识库里安装-orbit) |
| 使用个人效率版 | 按[它的指南](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-personal/Obsidian/orbit-personal/README.zh-CN.md#安装)操作 |

也可以从源码安装团队协作版，需要 Node.js 22.19 或更高版本。先关闭知识库，然后在 `orbit-collab` 分支的克隆里运行下面的命令。要更新以前安装的版本，加上 `--replace`：

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/install.mjs "/path/to/your vault" --enable
```

## 去哪里看

| 你想 | 看这里 |
| --- | --- |
| 使用装有 Orbit 的知识库 | [成员指南](docs/human/zh-CN/orbit-collab/index.md) |
| 维护团队的知识库 | [维护者指南](docs/human/zh-CN/orbit-collab/maintainers.md) |
| 让 Agent 使用 Orbit | [桥接参考](docs/agent/orbit-collab/agent-bridge-reference.zh-CN.md) |
| 报告问题或修改代码 | [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md)；编程 Agent 还要看 [AGENTS.zh-CN.md](AGENTS.zh-CN.md) |
| 报告安全问题 | [私密报告说明](.github/SECURITY.md) |
| 参与讨论 | [协作行为准则](.github/CODE_OF_CONDUCT.md) |
| 了解有什么新内容 | [团队协作版的更新日志](Obsidian/orbit-collab-core/CHANGELOG.zh-CN.md) |
| 找别的内容 | [全部文档](docs/README.zh-CN.md) |

## 许可证

[MIT](LICENSE) © 2026 Orbit Labs。
