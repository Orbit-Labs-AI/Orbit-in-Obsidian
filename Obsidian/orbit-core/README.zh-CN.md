---
added: 2026-11-15
updated: 2026-12-23
---

# Orbit Core

[English](README.md) | 简体中文

> 已归档 — 由 [`Obsidian/orbit/`](../orbit/README.zh-CN.md)（0.1.0-dev.24）取代。
> 这个已退役的多插件包仅作为历史参考保留。现行文档：[Obsidian/orbit/README.md](../orbit/README.zh-CN.md)、文档 Wiki `docs/wiki/` 和[文档索引](../../docs/README.zh-CN.md)。

Orbit in Obsidian 两个版本共用的代码。它不是插件，也从不安装：构建时把插件需要的部分打包进插件的 `main.js`。

| 文件夹 | 里面是什么 |
| --- | --- |
| `locales` | 界面文字的英文和中文 |
| `styles` | 界面组件库的样式表 |
| `runtime` | 启动、调度、变更总线、插件互相提供的功能、诊断、语言 |
| `storage` | 安全地读写文件、路径、设备和账号各自保存的内容 |
| `node` | Git，以及供 Agent 使用的命令行 |
| `tasks` | 任务之间的依赖关系 |
| `markdown` | 笔记的正文，以及别人写的 Markdown |
| `ui` | 界面组件库 |
| `stats` | 统计及其视图 |
| `collab` | 团队的记录：协作日志、页面记录、成员、属性和规则，以及由它们画出的内容 |
| `comments` | 页边的评论 |
| `projects` | GitHub 仓库、拉取请求和议题 |
| `split-explorer` | 分栏的文件浏览器 |
| `build` | 打包工具和其他构建工具 |
| `test` | 测试 |

文件夹只能引用排在前面的，顺序见[代码结构](../orbit-collab-core/docs/development.zh-CN.md#代码结构)；任何文件夹都不引用 `orbit-collab-core` 或某个插件。

- [架构](../../docs/archive/legacy-dev23/agent-orbit-collab/architecture.zh-CN.md)：包、启动、变更总线和打包文件
- [界面组件库](../../docs/archive/legacy-dev23/agent-orbit-collab/ui-kit.zh-CN.md)：每个部件用来做什么
- [协作存储](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/store.zh-CN.md)：什么存在哪里
- [平台说明](../../docs/archive/legacy-dev23/agent-orbit-collab/platform-notes.zh-CN.md)：关于 Obsidian、Git 和 GitHub 的事实

## 检查改动

在仓库根目录运行，需要 Node.js 22.19 或更新版本：

```sh
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-core
node Obsidian/orbit-collab-core/build.mjs --check
node scripts/sync-orbit-core.mjs --check
```

第一条命令运行这个文件夹的测试，第二条检查构建出的插件是不是最新的。第三条在 `orbit-personal` 分支上运行，检查这个文件夹和 `Obsidian/orbit-testkit` 是否与 `orbit-collab` 上的相同。
