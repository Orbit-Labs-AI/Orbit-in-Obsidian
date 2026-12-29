# 常见问题

[English](faq.md) | 简体中文

## 以前的协作版和个人版去哪里了？

两者已合并为单个插件 Orbit in Obsidian（`orbit`）。独自使用时界面不显示团队功能；打开包含团队记录的仓库时，同一个插件会启用团队能力。旧插件 ID 的处理方式见[更新与迁移](update.zh-CN.md)。

## 笔记会被锁定在私有格式里吗？

不会。笔记始终是仓库里的普通 Markdown 文件。Orbit 把任务、评论、决策、审阅和设置等结构化记录存放在仓库内的 `Orbit/` 文件夹中，与笔记正文分开。

## 现在能把当前测试包装进主力仓库吗？

不能。当前测试包（`b845c33c1`，版本见 `Obsidian/orbit/manifest.json`）尚未完成，也暂不会导入旧版插件记录，只能装进新建的空测试仓库。详见[安装 Orbit in Obsidian](install.zh-CN.md)。

## Orbit 是否开源、如何收费？

Orbit in Obsidian 使用 [MIT 许可证](../LICENSE)，插件本身不收费。如果启用 AlphainO，模型请求会使用你自己的 API 密钥，直接由 Anthropic、OpenAI 或 Google 按用量计费。

## 能否使用 Claude、ChatGPT 或 Google AI Ultra 订阅登录 AlphainO？

目前不能（见 `Obsidian/orbit/src/modules/auth/providers.ts`）：Anthropic 不允许第三方应用使用 Claude 订阅登录，Orbit 也尚未在 OpenAI 和 Google 登记订阅 OAuth 登录。请改用 API 密钥。

## Orbit 支持离线使用吗？

支持。网络请求与外部进程默认关闭（`host.offline-default`）。任务、评论、决策、示意图以及 PDF/Word 导出均可在离线状态下本地使用，直到你主动开启联网功能。

## 应该选 Obsidian Sync 还是 Git？

如果需要在电脑和手机之间同步，选择 Obsidian Sync（并在每台设备上开启同步其他所有类型）。Git 同步与备份仅支持桌面端，可以关闭，也可以在对应版本中与 Obsidian Sync 配合使用。注意：测试包 `b845c33c1` 暂不包含 Git 同步与 GitHub 页面。

## 目前支持哪些平台？

macOS 桌面端（`1.16.2`）已完整走查主要流程，Windows 桌面端（`1.16.2`）已走查核心路径；Linux 目前只有自动化测试。iPhone、iPad 和 Android 真机尚未走查，Android 仅在模拟器中检查过并存在已知遮挡缺陷。详见[各平台验证状态](install.zh-CN.md#各平台验证状态)。

## Orbit 会发送使用数据吗？

社区构建（`npm run build`，默认）不包含任何使用数据代码、设置项或上传地址。使用 `--usage` 编译的直发构建只会在接收服务器开放后发送分档统计，绝不包含笔记内容或密钥；截至 2026-12-29，该服务器尚未对外开放。字段清单与关闭方法见[隐私与数据](privacy.zh-CN.md#使用数据)。

## 在哪里找旧版插件的指南？

旧插件代码仍在仓库期间，旧版成员指南保留在 `docs/human/`，已失效的早期设计文档放在 `docs/archive/`。统一插件的现行个人指南索引见 [docs/README.zh-CN.md](README.zh-CN.md)。

## 如何彻底卸载 Orbit？

先在设置 → Orbit in Obsidian → Agent 中移除已连接的 API 密钥，使其从钥匙串删除；再到设置 → 第三方插件关闭 Orbit in Obsidian，退出 Obsidian 并删除 `<vault>/.obsidian/plugins/orbit/`。如果是可丢弃的测试仓库，直接删除整个测试仓库文件夹即可。你的其他仓库不会被改动。
