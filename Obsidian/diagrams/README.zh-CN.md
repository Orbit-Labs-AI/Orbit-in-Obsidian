# Diagrams

[English](README.md) | 简体中文 · [功能全景手册](../../docs/human/zh-CN/orbit-collab/features.md) · [三栏导航与富内容指南](../../docs/human/zh-CN/orbit-collab/navigation-and-content.md) · [更新日志](CHANGELOG.zh-CN.md)

零网络依赖的自适应图表配色、可缩放全尺寸视图、热力图与目录树渲染插件，面向桌面端 Obsidian（`1.14.0+`），零界面套件 CSS 体积，可在任意笔记库独立运行。

## 核心能力

- **双引擎无感适配（保留 `OC-17` 兼容）**：全面适配 Obsidian `1.15+` Pele 引擎并保留轻量化按需加载的 Obsidian `1.14` Mermaid 回退，仅在笔记含图表代码块时加载渲染资源。
- **自适应主题、缓存、图片复制与全屏视图**：自动跟随明暗主题与正文列宽（含 Orbit Identity 行宽滑块），内置 4 MB 内容哈希 SVG LRU 缓存加速二次打开，全屏视图支持滚轮缩放平移并保留原始非零 `viewBox`；悬停工具栏和全屏视图均支持将 Mermaid / 热力图一键复制为 2× 高清 PNG，同时修复 Obsidian 右键复制非 PNG/JPEG 嵌入图片（SVG、WebP、GIF、AVIF、BMP、TIFF）失败的问题，离屏栅格化为合法 PNG 后写入剪贴板。
- **知识库原生扩展块**：内置 `heatmap` 活动热力图与 `orbit-folders` 动态目录树代码块（自动排除 `私有/`、`Archive/` 与点开头隐藏目录）。

## 图表语法校验

对外暴露 `plugin.api.check(pathOrText)`（及 `window.orbitDiagramsCheck`），供人工与 Agent 在提交前确定性排查图表语法错误并返回引擎、行号与列号。

## 开发与测试

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/diagrams/install.sh "/path/to/your vault"
node --test Obsidian/diagrams/test/*.test.mjs
```

参见 [构建、安装与分发](../orbit-collab-core/README.zh-CN.md#构建安装与分发) 与 [三栏导航、图表与智能卡片](../../docs/human/zh-CN/orbit-collab/navigation-and-content.md)。
