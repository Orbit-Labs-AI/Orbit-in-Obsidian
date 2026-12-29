---
added: 2026-10-20
updated: 2026-12-23
---

# Orbit Decisions

[English](README.md) | 简体中文

> 已归档 — 由 [`Obsidian/orbit/`](../orbit/README.zh-CN.md)（0.1.0-dev.24）取代。
> 这个已退役的多插件包仅作为历史参考保留。现行文档：[Obsidian/orbit/README.md](../orbit/README.zh-CN.md)、文档 Wiki `docs/wiki/` 和[文档索引](../../docs/README.zh-CN.md)。

Orbit Decisions 让团队直接在页面里投票。问题和选项以卡片的形式放在讨论它们的页面里，每个人都能看到谁选了什么。每台设备都根据同样的共享记录算出结果，不需要有人计票，也不需要服务器。页面审阅背后的投票，也在这里打开。

它是 Orbit in Obsidian 团队版的 10 个插件之一。它需要 Orbit Identity；要讨论一个投票，还需要 Orbit Comments。

## 相关文档

- [成员指南](../../docs/archive/legacy-dev23/human-orbit-collab/zh-CN/orbit-collab/decisions.md)：投票、发起和结束投票、审阅页面。
- [决策契约](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/decisions.zh-CN.md)：记录、哪些票算数、投票何时结束、平票、页面里的投票块。
- [页面审阅契约](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/reviews.zh-CN.md)：状态、步骤，以及审阅属于哪个页面。
- [更新日志](CHANGELOG.zh-CN.md)。

插件的源码在 `src/`。计票和给状态命名的 `decisions-tally.js` 和 `vote-status.js` 在 [Orbit Core](../orbit-core/README.zh-CN.md) 的 `collab/` 里，因为看板和 Orbit Notify 也要用。页面审阅的各个步骤在 [Orbit Collab Core](../orbit-collab-core/README.zh-CN.md) 的 `review.js` 里。

## 构建、测试、安装

在仓库根目录运行：

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-decisions
bash Obsidian/orbit-decisions/install.sh "/path/to/your vault"
```

安装脚本会复制 `main.js`、`manifest.json` 和 `styles.css`。之后请在 Obsidian 里启用这个插件。
