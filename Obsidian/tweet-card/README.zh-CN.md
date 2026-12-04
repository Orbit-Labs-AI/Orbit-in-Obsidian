# Orbit Cards

[English](README.md) | 简体中文 · [功能全景手册](../../docs/human/zh-CN/orbit-collab/features.md) · [三栏导航与富内容指南](../../docs/human/zh-CN/orbit-collab/navigation-and-content.md) · [更新日志](CHANGELOG.zh-CN.md)

在桌面端 Obsidian（`1.5.0+`）阅读视图与实时预览中将 **X（Twitter）**、**GitHub** 与 **常规网页** 链接渲染为带本地缓存、可拖拽调宽的精致预览卡片，零界面套件 CSS 体积，可独立运行。

## 核心能力

- **三类智能链接卡片**：支持 X 推文（正文、媒体、引用、投票）、GitHub 仓库/议题/拉取请求（复用 **Orbit Projects** 本机凭据与缓存实时更新私有仓状态）以及通用网页 Open Graph 卡片（支持 `gzip`/`deflate`/`br` 流式解压与检测到 `</head>` 即刻早停）。
- **智能粘贴与拖拽调宽**：粘贴支持的链接自动生成卡片语法，支持 `|N` 宽度参数或直接拖拽卡片边缘调节宽度（双击恢复默认）。
- **本地缓存、离线开关与 SSRF 安全防护（`OC-09 A`）**：采用 O(1) Map LRU 串行写入 `cache.json` 并提供本机离线开关；通用网页抓取默认拒绝回环、内网私有、链路本地与保留网段（含 `198.18.0.0/15`），X 与 GitHub 通道不受影响。

## 构建、安装与测试

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/tweet-card/install.sh "/path/to/your vault"
node --test Obsidian/tweet-card/test/*.test.mjs
```

参见 [构建、安装与分发](../orbit-collab-core/README.zh-CN.md#构建安装与分发) 与 [三栏导航、图表与智能卡片](../../docs/human/zh-CN/orbit-collab/navigation-and-content.md)。
