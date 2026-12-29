---
added: 2026-10-17
updated: 2026-12-23
---

# Orbit Split View

[English](README.md) | 简体中文

> 已归档 — 由 [`Obsidian/orbit/`](../orbit/README.zh-CN.md)（0.1.0-dev.24）取代。
> 这个已退役的多插件包仅作为历史参考保留。现行文档：[Obsidian/orbit/README.md](../orbit/README.zh-CN.md)、文档 Wiki `docs/wiki/` 和[文档索引](../../docs/README.zh-CN.md)。

Orbit Split View 把 Obsidian 的文件列表分成几栏：上面是给人用的文件，下面是给 Agent 和插件用的文件。它移动和归档文件时会一并处理链接，更改任何内容之前都会核对权限，并保存一份历史，整个团队都能用它撤销更改。

它是 Orbit in Obsidian 团队版的 10 个插件之一。在非团队知识库里，也可以单独使用。

## 相关文档

- [成员指南](../../docs/archive/legacy-dev23/human-orbit-collab/zh-CN/orbit-collab/files.md)：查找、移动、撤销、归档、找回。
- [契约](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/split-view.zh-CN.md)：分区、移动、权限、共享历史和撤销。
- [更新日志](CHANGELOG.zh-CN.md)。

只属于团队版的部分在 `src/` 里，例如维护者、权限和待审阅的页面。列表、规则、移动和历史在 [Orbit Core](../orbit-core/README.zh-CN.md) 的 `split-explorer/` 里，个人版也使用这一部分。

## 通过 Git 共享

规则写在 `.split-explorer` 里，历史也保存在知识库里，两者都由 Git 带给所有人。标有**团队**的设置由维护者决定，经 Orbit Sync 同步。各栏的高度和显示的文件夹只留在本设备。

## 构建、测试、安装

在仓库根目录运行：

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/test/run-suites.mjs split-explorer
bash Obsidian/split-explorer/install.sh "/path/to/your vault"
```

安装前请关闭 Obsidian。安装脚本会复制 `main.js`、`manifest.json` 和 `styles.css`。之后请在 Obsidian 里启用这个插件。
