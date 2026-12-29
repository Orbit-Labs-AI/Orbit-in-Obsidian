---
added: 2026-10-20
updated: 2026-12-23
---

# Orbit Board

[English](README.md) | 简体中文

> 已归档 — 由 [`Obsidian/orbit/`](../orbit/README.zh-CN.md)（0.1.0-dev.24）取代。
> 这个已退役的多插件包仅作为历史参考保留。现行文档：[Obsidian/orbit/README.md](../orbit/README.zh-CN.md)、文档 Wiki `docs/wiki/` 和[文档索引](../../docs/README.zh-CN.md)。

Orbit Board 列出知识库笔记里的任务，并在原处修改它们；可以用列表、表格、分栏的看板或白板来看。除了任务，它还显示团队的提及、页面审阅、投票、讨论和通知。它自己不保存任务。

它是 Orbit in Obsidian 团队版的 10 个插件之一。它需要 Orbit Identity 来读写笔记。投票由 Orbit Decisions 打开，讨论由 Orbit Comments 显示，通知来自 Orbit Notify。

## 相关文档

- [成员指南](../../docs/archive/legacy-dev23/human-orbit-collab/zh-CN/orbit-collab/tasks.md)：查找、新建和修改任务，白板，写在自己页面里的任务。
- [契约](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/tasks.zh-CN.md)：读取什么、任务页、权限、任务关系、白板的文件。
- [更新日志](CHANGELOG.zh-CN.md)。

插件的源码在 `src/`。修改任务一律经过 `task-write.js`；读写笔记的部分在 [Orbit Collab Core](../orbit-collab-core/README.zh-CN.md) 的 `workspace.js` 里，任务页的格式在 [Orbit Core](../orbit-core/README.zh-CN.md) 的 `collab/` 里。

## 构建、测试、安装

在仓库根目录运行：

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-board
bash Obsidian/orbit-board/install.sh "/path/to/your vault"
```

安装脚本会复制 `main.js`、`manifest.json` 和 `styles.css`。之后请在 Obsidian 里启用这个插件。
