---
added: 2026-10-09
updated: 2026-12-23
---

# Orbit Cards

[English](README.md) | 简体中文

> 已归档 — 由 [`Obsidian/orbit/`](../orbit/README.zh-CN.md)（0.1.0-dev.24）取代。
> 这个已退役的多插件包仅作为历史参考保留。现行文档：[Obsidian/orbit/README.md](../orbit/README.zh-CN.md)、文档 Wiki `docs/wiki/` 和[文档索引](../../docs/README.zh-CN.md)。

一个 Obsidian 插件，把单独成行的链接显示为卡片：X 帖子，GitHub 的议题、拉取请求、仓库和提交，以及其他网页。它可以在任何知识库里单独使用，需要 Obsidian 1.5.0 或更新版本。

与 Orbit in Obsidian 团队版的其他插件一起使用时，功能更多：Orbit Projects 能显示私有仓库的内容，Orbit Identity 决定语言和谁能编辑笔记，Orbit Sync 共享设置。

- [指南](../../docs/archive/legacy-dev23/human-orbit-collab/zh-CN/orbit-collab/cards-and-diagrams.md)：生成卡片、调整大小、命令和设置
- [契约页](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/cards-and-diagrams.zh-CN.md)：卡片向网络请求什么，什么留在设备上，笔记何时会被改动
- [更新日志](CHANGELOG.zh-CN.md)

## 构建、安装和测试

在仓库根目录运行，需要 Node.js 22.19 或更新版本：

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/tweet-card/install.sh "/path/to/vault"
node Obsidian/orbit-collab-core/test/run-suites.mjs tweet-card
```

第一条命令用 `src/` 构建 `main.js`。第二条把插件复制到知识库，不改动它的设置和缓存；之后在 Obsidian 里启用插件。第三条运行测试。另见[构建和安装整个套件](../orbit-collab-core/README.zh-CN.md#构建安装与分发)。
