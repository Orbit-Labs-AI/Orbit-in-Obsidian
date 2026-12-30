---
added: 2026-10-22
updated: 2026-12-23
---

# Orbit Sync

[English](README.md) | 简体中文

> 已归档 — 由 [`Obsidian/orbit/`](../orbit/README.zh-CN.md)（0.1.0-dev.24）取代。
> 这个已退役的多插件包仅作为历史参考保留。现行文档：[Obsidian/orbit/README.md](../orbit/README.zh-CN.md)、文档 Wiki `docs/wiki/` 和[文档索引](../../docs/README.zh-CN.md)。

Orbit Sync 通过 Git 让几台电脑上的知识库保持一致。它每隔几秒提交、获取、合并和推送一次，把两个人写在同一篇笔记里的内容合到一起，决定不了时才来询问。在团队知识库里，它还把维护者的设置、插件和侧边栏带到每台设备，并留住成员无权做的修改。

它是 Orbit in Obsidian 团队版的 10 个插件之一。在非团队知识库里，也可以单独使用。它需要电脑和 2.38 或更高版本的 Git。

## 相关文档

- [成员指南](../../docs/archive/legacy-dev23/human-orbit-collab/zh-CN/orbit-collab/sync.md)：同步状态、冲突、不同步的文件、暂停、命令和设置。
- [维护者指南](../../docs/archive/legacy-dev23/human-orbit-collab/zh-CN/orbit-collab/maintainers.md)：共享设置、受保护的文件、发布插件、签名。
- 契约：[同步](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/sync.zh-CN.md)和[团队文件](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/team-files.zh-CN.md)。
- [更新日志](CHANGELOG.zh-CN.md)。

插件的源码在 `src/`：`engine.js` 负责一轮同步，`merge.js` 合并一个文件的两个版本，`open-notes.js` 照看打开的笔记和画布，`config-sync.js` 照看团队文件。

## 构建、测试、安装

在仓库根目录运行：

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-sync
bash Obsidian/orbit-sync/install.sh "/path/to/your vault"
```

安装脚本会复制 `main.js`、`manifest.json` 和 `styles.css`。之后请在 Obsidian 里启用这个插件。
