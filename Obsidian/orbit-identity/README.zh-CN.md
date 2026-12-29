---
added: 2026-10-20
updated: 2026-12-23
---

# Orbit Identity

[English](README.md) | 简体中文

> 已归档 — 由 [`Obsidian/orbit/`](../orbit/README.zh-CN.md)（0.1.0-dev.24）取代。
> 这个已退役的多插件包仅作为历史参考保留。现行文档：[Obsidian/orbit/README.md](../orbit/README.zh-CN.md)、文档 Wiki `docs/wiki/` 和[文档索引](../../docs/README.zh-CN.md)。

Orbit Identity 告诉知识库成员是谁：它从知识库的 Git 设置里读取 GitHub 登录名，不用登录，也不联网。它管理成员的名片和文件夹，在每个页面开头记下谁写过它、由谁负责，并知道谁可以编辑。团队的共享记录也由它读写：协作日志、笔记里的任务、页面审阅，以及归档页面时一起带走的内容。

它是 Orbit in Obsidian 团队版的 10 个插件之一。没有它，看板、Orbit Comments、Orbit Decisions 和 Orbit Notify 都无法使用。

## 相关文档

- [成员指南](../../docs/archive/legacy-dev23/human-orbit-collab/zh-CN/orbit-collab/pages.md)：你的名字、页面的属性、由谁负责、限制谁能编辑、正文宽度、命令和设置。
- [成员和页面的契约](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/people-and-pages.zh-CN.md)：成员、属性、页面的共享记录，以及给其他插件用的 API。
- 由这个插件负责的[协作存储](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/store.zh-CN.md)和[协作日志](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/journal.zh-CN.md)的契约。
- [更新日志](CHANGELOG.zh-CN.md)。

插件的源码在 `src/`。成员、任务、审阅和归档的部分在 [Orbit Collab Core](../orbit-collab-core/README.zh-CN.md) 里；属性和记录的规则不涉及界面，在 [Orbit Core](../orbit-core/README.zh-CN.md) 的 `collab/` 里。

## 构建、测试、安装

在仓库根目录运行：

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-identity
bash Obsidian/orbit-identity/install.sh "/path/to/your vault"
```

安装脚本会复制 `main.js`、`manifest.json` 和 `styles.css`。之后请在 Obsidian 里启用这个插件。
