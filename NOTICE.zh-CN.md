---
added: 2026-12-29
updated: 2026-12-29
---

# 声明与归属

[English](NOTICE.md) | 简体中文

Orbit in Obsidian 的版权归 Orbit Labs（2026）所有，采用 [MIT 许可证](LICENSE) 发布。

## 内置语言数据

`Obsidian/orbit/src/shared/match/` 中的两份静态数据表整理自上游公开项目，不引入任何 npm 运行时依赖。完整许可文本见 [THIRD_PARTY_NOTICES.zh-CN.md](THIRD_PARTY_NOTICES.zh-CN.md) 与 `Obsidian/orbit/THIRD_PARTY_NOTICES.txt`。

- Unicode Character Database — Unihan (18.0.0)：用于 `Obsidian/orbit/src/shared/match/pinyin-data.ts`，采用 Unicode License v3（`Unicode-3.0`）。数据取自 `Unihan_OtherMappings.txt` 与 `Unihan_Readings.txt`（8,105 个通用规范汉字及其汉语拼音读音）。来源：`https://www.unicode.org/Public/18.0.0/ucd/Unihan.zip`。
- opencc-js / opencc-data — TSCharacters (1.4.2)：用于 `Obsidian/orbit/src/shared/match/t2s-data.ts`，采用 Apache License 2.0（`Apache-2.0`）。数据包含 2,974 组由 `opencc-data` TSCharacters 整理的繁体到简体单字映射。来源：`https://www.npmjs.com/package/opencc-js` 与 `https://github.com/nk2028/opencc-data`。

## 第三方软件

打包进插件的运行时依赖以及 `package-lock.json` 中解析的全部软件包，均列于 [THIRD_PARTY_NOTICES.zh-CN.md](THIRD_PARTY_NOTICES.zh-CN.md)。该文件由 `npm run notices` 生成，并由 `npm run check:notices` 校验。嵌入 `main.js` 顶部的运行时声明文件为 `Obsidian/orbit/THIRD_PARTY_NOTICES.txt`。

## 内置 Agent 代码来源

`Obsidian/orbit/` 中的内置 Agent（AlphainO）基于 `@earendil-works/pi-durable`（MIT）和 `@earendil-works/pi-ai`（MIT）重新编写，使用 Orbit 自身的存储、权限和界面组件。独立上游仓库 `Alphainfix/AlphainO` 采用 `AGPL-3.0-or-later` 协议并包含第三方 `beaver-zotero` 代码；Orbit in Obsidian 不复制、不打包、不加载其中的第三方代码、样式表或发布产物。自动来源校验见 `scripts/provenance-guard.mjs`。

针对三个不含第三方代码的独立辅助文件（zotero-bridge.js、edit-review.js 与 kept-selection.js），`@Alphainfix` 已在拉取请求 23（`#issuecomment-8173720791`，2026-12-29）留下书面 MIT 再许可同意。目前有两个源文件改编了其中的部分代码：`Obsidian/orbit/src/modules/alphaino/kept-passage.ts` 的高亮辅助函数来自 kept-selection.js，`Obsidian/orbit/src/shared/rewrite.ts` 判断大幅改写的阈值和逐行核对来自 edit-review.js。zotero-bridge.js 没有被采用。项目负责人已于 2026-12-30 确认这份来源清单。公开发布以前还要完成的事项，列在[项目治理](GOVERNANCE.zh-CN.md#公开前发布门槛)里。今后再改编其中的代码，须保留 `Co-authored-by` 署名并通过来源校验。

## 商标与非关联声明

Orbit、Orbit in Obsidian、Orbit Labs 与 AlphainO 的名称及标识规则见 [TRADEMARKS.zh-CN.md](TRADEMARKS.zh-CN.md)。Orbit in Obsidian 是独立项目，与 Dynalist Inc. 或 Obsidian 无关联，亦未获得其背书或赞助。
