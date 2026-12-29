---
added: 2026-10-20
updated: 2026-12-23
---

# Orbit Collab Core

[English](README.md) | 简体中文

> 已归档 — 由 [`Obsidian/orbit/`](../orbit/README.zh-CN.md)（0.1.0-dev.24）取代。
> 这个已退役的多插件包仅作为历史参考保留。现行文档：[Obsidian/orbit/README.md](../orbit/README.zh-CN.md)、文档 Wiki `docs/wiki/` 和[文档索引](../../docs/README.zh-CN.md)。

这个包用于构建和测试 Orbit in Obsidian 团队版的 10 个插件。它本身不是 Obsidian 插件。安装时只装插件，不要复制这个文件夹。

Orbit Identity 使用这里的工作区（`workspace.js`）、页面审阅（`review.js`）和提醒（`reminders.js`）服务。两个版本共用的代码放在 [Orbit Core](../orbit-core/README.zh-CN.md)。

## 构建、安装与分发

使用 Node.js 22.19 或更新版本，在仓库根目录运行：

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/build.mjs --check
node Obsidian/orbit-collab-core/test/run-suites.mjs
node --test scripts/release-policy.test.mjs
```

`plugins.mjs` 列出插件 ID 对应的源码文件夹。`suite.json` 记录套件和各插件的版本。请改源码再重新构建，不要编辑 `main.js`。按[开发规范](docs/development.zh-CN.md)设置构建标识，再用 `install.mjs` [安装检查过的构建版本](docs/development.zh-CN.md#安装构建版本)。

## 相关文档

- [测试指南](docs/testing.zh-CN.md)：筛选离线测试、复现问题和运行隔离的 Obsidian 实例。
- [测试工具包](../orbit-testkit/README.zh-CN.md)：时钟、磁盘、Git 和插件宿主的可运行示例。
- [更新日志](CHANGELOG.zh-CN.md)和[发布流程](../../docs/releases.zh-CN.md)。
