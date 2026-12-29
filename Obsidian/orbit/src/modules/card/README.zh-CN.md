# 链接卡片

[English](README.md) | 简体中文

链接卡片是普通 Markdown 链接的一种显示方式。笔记里保存显示选择和可选的宽度，不保存网页副本。例如，`[Field guide|440](https://example.org/guide "card")` 表示显示一张宽 440 像素的卡片。

## 设置、示例预览、缓存与排查

- `src/contracts/card.ts` 声明了全部 21 项链接卡片设置、`card.check`、`card.kept`、`card.look`，以及迁移转换函数 `invertOffline` 和 `readShowIn`。新建仓库的 `card.fetch-online` 默认为 `false`；旧版本迁移时若原有 `offline` 缺省或为 `false`，则写入明确的本机 `true`。
- `look.ts` 把监听到的设置映射为 `CardLook`（`cardLook` 与 `lookSettings`），供笔记视图和预览弹窗共用。
- `kept.ts` 在写作与导出 -> 高级下提供 `card.kept` 部件，实时显示本机缓存卡片数、调整卡片外观与预览、清除缓存（经 `Press.expect` 把当前版本传给 `card.delete-cache`）以及网站与 Cloudflare / 阿里公共 DNS 的隐私说明。
- `sample.ts` 实现 `card.look` 弹窗：用 `drawCard` 绘制零网络的实时示例卡片，并通过 `config.setting-rows` 渲染全部 7 项外观设置、8 项 X 帖子勾选、团队锁定状态以及恢复默认。
- `check.ts` 实现 `card.check`，统一经 `docmodel.moments` 读取笔记（共享 Agent 读私密笔记会得到 `no-note`），排查功能停用、只显示链接、离线、归档或排除笔记、链接未单独成行、受保护块、`nocard`、未开启带标题 X 链接、缺少 `card` 标题、非 HTTPS 地址以及网站拒绝或失败等原因。

## 检查

运行 `node Obsidian/orbit/scripts/check-settings.ts`、`node Obsidian/orbit/scripts/boundaries.ts`、`node Obsidian/orbit/scripts/registry.ts`、`node Obsidian/orbit/scripts/docs.ts --check`，以及 `node --test test/modules/card/check.test.ts test/modules/card/settings.test.ts test/modules/card/sample.test.ts test/modules/card/module.test.ts`。
