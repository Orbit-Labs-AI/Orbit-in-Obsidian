---
added: 2026-10-27
updated: 2026-12-23
---

# Diagrams

[English](README.md) | 简体中文

> 已归档 — 由 [`Obsidian/orbit/`](../orbit/README.zh-CN.md)（0.1.0-dev.24）取代。
> 这个已退役的多插件包仅作为历史参考保留。现行文档：[Obsidian/orbit/README.md](../orbit/README.zh-CN.md)、文档 Wiki `docs/wiki/` 和[文档索引](../../docs/README.zh-CN.md)。

一个 Obsidian 插件，让笔记里的图表使用你的主题配色，可以在大窗口中打开图表，也可以把图表复制为图片。它还能绘制热力图和文件夹地图。它可以在任何知识库里单独使用，需要 Obsidian 1.14.0 或更新版本，不使用网络。

与 Orbit in Obsidian 团队版的其他插件一起使用时，功能更多：Orbit Split View 让文件夹地图按栏分组，Orbit Identity 决定语言，Orbit Sync 共享设置。

- [指南](../../docs/archive/legacy-dev23/human-orbit-collab/zh-CN/orbit-collab/cards-and-diagrams.md#图表)：图表、热力图、文件夹地图、命令和设置
- [契约页](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/cards-and-diagrams.zh-CN.md#图表由谁绘制)：插件改变了 Obsidian 的哪些地方，2 种代码块的每一行写法，以及用来检查一篇笔记里图表的 `api.check`
- [更新日志](CHANGELOG.zh-CN.md)

## 构建、安装和测试

在仓库根目录运行，需要 Node.js 22.19 或更新版本：

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/diagrams/install.sh "/path/to/vault"
node Obsidian/orbit-collab-core/test/run-suites.mjs diagrams
```

第一条命令用 `src/` 构建 `main.js`。第二条把插件复制到知识库，不改动它的设置；之后在 Obsidian 里启用插件。第三条运行测试。另见[构建和安装整个套件](../orbit-collab-core/README.zh-CN.md#构建安装与分发)。
