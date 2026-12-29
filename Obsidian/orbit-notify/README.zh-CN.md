---
added: 2026-10-20
updated: 2026-12-23
---

# Orbit Notify

[English](README.md) | 简体中文

> 已归档 — 由 [`Obsidian/orbit/`](../orbit/README.zh-CN.md)（0.1.0-dev.24）取代。
> 这个已退役的多插件包仅作为历史参考保留。现行文档：[Obsidian/orbit/README.md](../orbit/README.zh-CN.md)、文档 Wiki `docs/wiki/` 和[文档索引](../../docs/README.zh-CN.md)。

Orbit Notify 告诉每位成员什么事在等他处理，有什么和他有关的新消息：任务、投票、审阅、提及、评论、修改和通知，都在右侧栏的收件箱里，并弹出系统横幅。它的**团队动态**标签页显示整个团队做了什么，并附有统计。所有内容都来自成员自己电脑上的记录和 Git 历史，没有服务器。

它是 Orbit in Obsidian 团队版的 10 个插件之一，只在电脑上运行。它需要 Orbit Identity。任务、投票和通知在 Orbit Board 里打开，讨论在 Orbit Comments 里打开；冲突来自 Orbit Sync，拉取请求来自 Orbit Projects。

## 相关文档

- 成员指南：[通知收件箱](../../docs/archive/legacy-dev23/human-orbit-collab/zh-CN/orbit-collab/notifications.md)说明收件箱、横幅和通知，[团队动态与统计](../../docs/archive/legacy-dev23/human-orbit-collab/zh-CN/orbit-collab/activity.md)说明动态清单和统计。
- 契约：[通知收件箱](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/notifications.zh-CN.md)规定记录、提醒、标记、横幅和版本发布，[团队动态与统计](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/activity.zh-CN.md)规定从 Git 读取什么、怎样统计。
- [更新日志](CHANGELOG.zh-CN.md)。

插件的源码在 `src/`。`notifications.js` 决定什么时候弹横幅、哪些动态合成一张卡片，`notices.js` 规定通知可以包含什么；两者都在 [Orbit Core](../orbit-core/README.zh-CN.md) 的 `collab/` 里。提醒由 [Orbit Collab Core](../orbit-collab-core/README.zh-CN.md) 的 `reminders.js` 算出。

## 构建、测试、安装

在仓库根目录运行：

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-notify
bash Obsidian/orbit-notify/install.sh "/path/to/your vault"
```

安装脚本会复制 `main.js`、`manifest.json` 和 `styles.css`。之后请在 Obsidian 里启用这个插件。
