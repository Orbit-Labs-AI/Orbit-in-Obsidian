# 常见问题

[English](faq.md) | 简体中文

## 以前的协作版和个人版去哪里了？

两者已合并为单个插件 Orbit in Obsidian（`orbit`）。独自使用时界面不显示团队功能；打开包含团队记录的仓库时，同一个插件会启用团队能力。旧插件 ID 的处理方式见[更新与迁移](update.zh-CN.md)。

## 笔记会被锁定在私有格式里吗？

不会。笔记始终是仓库里的普通 Markdown 文件。Orbit 把任务、评论、决策、审阅和设置等结构化记录存放在仓库内的 `Orbit-Ob/` 文件夹中，与笔记正文分开。

## 现在能把当前测试包装进主力仓库吗？

不能。请只在新建的空测试仓库中[安装 Orbit](install.zh-CN.md)。要试用旧记录导入功能，请用虚构数据制作可丢弃的测试副本，先查看[迁移限制](release-notes/0.1.0-dev.24.zh-CN.md#已知问题与尚未完成的内容)。

## Orbit 是否开源、如何收费？

Orbit in Obsidian 按 [MIT 许可证](../LICENSE)免费提供。模型服务商可能会对请求收费，请在同意发送前核对付费账号。

## 能否使用 Claude、ChatGPT 或 Google AI Ultra 订阅登录 AlphainO？

不能。AlphainO 可以使用 API 密钥，也可以在电脑上连接兼容 OpenAI 接口的本地或自托管模型服务。如果该服务不要求密钥，可以不填。发送内容前仍需你同意。在电脑上，你还可以单独为 `@Pi` [连接 Pi 订阅账号](guide/models.zh-CN.md)，可选 ChatGPT（Codex）、GitHub Copilot 或 Google AI Ultra。登录 Pi 不会同时登录 AlphainO。

## Orbit 支持离线使用吗？

支持。网络请求与外部进程默认关闭（`host.offline-default`）。任务、评论、决策、示意图以及 PDF/Word 导出均可在离线状态下本地使用，直到你主动开启联网功能。

## 应该选 Obsidian Sync 还是 Git？

团队空间必须在电脑上使用 Git。[个人仓库](guide/devices.zh-CN.md)可以用 Git 或 Obsidian Sync，也可以不同步。如果已经用 Obsidian Sync 同步修改，Git 就只用来查看历史和备份，不要同时开启两种双向同步。

## 目前支持哪些平台？

请查看[测试构建](release-notes/0.1.0-dev.24.zh-CN.md#验证状态)，确认这个安装包在哪些系统和 Obsidian 版本上试过。提供某个平台的安装程序，不代表插件已经在该平台上通过测试。

## Orbit 会发送使用数据吗？

社区版不含发送模块。用 `--usage` 构建的直发版含有该模块，但默认关闭。只有首次设置页面向你展示说明，并且你主动开启**发送使用数据**，Orbit 才会开始统计。详见[汇总内容和停用方法](privacy.zh-CN.md#使用数据)。

## 在哪里找旧版插件的指南？

早期多插件版本已取代的文档（包括成员指南与设计文档）归档在 `docs/archive/legacy-dev23/` 与 `docs/archive/`。统一插件的现行指南见 `docs/guide/` 与 [docs/README.zh-CN.md](README.zh-CN.md)。

## 如何彻底卸载 Orbit？

先在设置 → Orbit in Obsidian → Agent 中移除已连接的 API 密钥，使其从钥匙串删除；再到设置 → 第三方插件关闭 Orbit in Obsidian，退出 Obsidian 并删除 `<vault>/.obsidian/plugins/orbit/`。如果是可丢弃的测试仓库，直接删除整个测试仓库文件夹即可。你的其他仓库不会被改动。
