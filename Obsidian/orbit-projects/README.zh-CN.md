---
added: 2026-11-11
updated: 2026-12-23
---

# Orbit Projects

[English](README.md) | 简体中文

> 已归档 — 由 [`Obsidian/orbit/`](../orbit/README.zh-CN.md)（0.1.0-dev.24）取代。
> 这个已退役的多插件包仅作为历史参考保留。现行文档：[Obsidian/orbit/README.md](../orbit/README.zh-CN.md)、文档 Wiki `docs/wiki/` 和[文档索引](../../docs/README.zh-CN.md)。

Orbit Projects 把知识库里的项目文件夹绑定到 GitHub 仓库。成员可以在笔记旁边阅读议题和拉取请求，用自己的 GitHub 账号回复、审阅和合并，并把定稿的页面发布为拉取请求。

它是 Orbit in Obsidian 团队版的 10 个插件之一。在非团队知识库里，也可以单独使用。

## 相关文档

- [成员指南](../../docs/archive/legacy-dev23/human-orbit-collab/zh-CN/orbit-collab/projects.md)：连接账号、阅读、审阅、发布、绑定文件夹。
- [契约](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/projects.zh-CN.md)：记录、账号、对 GitHub 的请求、操作和发布。
- [更新日志](CHANGELOG.zh-CN.md)。

插件的源码在 `src/`。读取 GitHub、在设备上保存回答、控制请求次数的部分，在 [Orbit Core](../orbit-core/README.zh-CN.md) 的 `projects/` 里。

## 构建、测试、安装

在仓库根目录运行：

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-projects
bash Obsidian/orbit-projects/install.sh "/path/to/your vault"
```

安装脚本会复制 `main.js`、`manifest.json` 和 `styles.css`。之后请在 Obsidian 里启用这个插件。
