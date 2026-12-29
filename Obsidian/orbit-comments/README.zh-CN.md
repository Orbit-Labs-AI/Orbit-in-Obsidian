---
added: 2026-10-20
updated: 2026-12-23
---

# Orbit Comments

[English](README.md) | 简体中文

> 已归档 — 由 [`Obsidian/orbit/`](../orbit/README.zh-CN.md)（0.1.0-dev.24）取代。
> 这个已退役的多插件包仅作为历史参考保留。现行文档：[Obsidian/orbit/README.md](../orbit/README.zh-CN.md)、文档 Wiki `docs/wiki/` 和[文档索引](../../docs/README.zh-CN.md)。

有了 Orbit Comments，团队可以在正文旁边讨论页面。成员可以评论一段文字、一个结构或整个页面；文字被编辑或移动，或者页面改了名称，评论都会跟着走。这个插件还会显示页面的修改记录。

它是 Orbit in Obsidian 团队版的 10 个插件之一，必须与 Orbit Identity 一起使用，评论由后者保存。页面里不会写入任何内容。

## 相关文档

- [成员指南](../../docs/archive/legacy-dev23/human-orbit-collab/zh-CN/orbit-collab/comments.md)：评论、阅读和回复、页面改动之后会怎样、修改记录。
- [契约](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/comments.zh-CN.md)：记录、评论怎样跟着文字走、草稿，以及供其他插件和两个版本使用的接口。
- [更新日志](CHANGELOG.zh-CN.md)。

插件的源码在 `src/`。成员看到的界面在 [Orbit Core](../orbit-core/README.zh-CN.md) 的 `comments/` 里，个人版也用它。评论服务是 [Orbit Collab Core](../orbit-collab-core/README.zh-CN.md) 里的 `comments.js`。

## 构建、测试、安装

在仓库根目录运行：

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-comments
bash Obsidian/orbit-comments/install.sh "/path/to/your vault"
```

安装脚本会复制 `main.js`、`manifest.json` 和 `styles.css`。之后请在 Obsidian 里启用这个插件。
