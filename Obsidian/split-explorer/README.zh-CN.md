# Orbit Split View

[English](README.md) | 简体中文 · [功能全景手册](../../docs/human/zh-CN/orbit-collab/features.md) · [三栏导航与富内容指南](../../docs/human/zh-CN/orbit-collab/navigation-and-content.md) · [更新日志](CHANGELOG.zh-CN.md)

面向桌面端 Obsidian（`1.14.0+`）的三栏文件资源管理器，基于双端共享内核 [`Obsidian/orbit-core/split-explorer/`](../orbit-core/README.zh-CN.md) 构建。将常驻参考区、业务切换栏与底部 Agent 区清晰分层，也可在任意普通笔记库中独立使用。

## 核心能力

- **上中下三栏与统一视图**：上栏固定高频参考目录，中栏顶部以 26 px 横向可滚动图标栏快速切换业务板块，下栏独立收纳 Agent 文档与工具目录；支持一键切换统一单树视图。窗格的收起按钮平时不占位置，指针靠近窗格头部左边缘时才展开。
- **更改分区**：团队库只改规则，不改笔记。指定完整路径的规则优先于旧笔记中的 `workspace` 属性。成员给页面或文件夹改名，或在同一分区内移动它时，维护者的设备会在同步时更新规则，除非这次拉取也改了 `.split-explorer`。没有维护者的库仍使用属性。**待审阅**列出本栏文件夹里所有等你审阅的页面，包括智能体区的页面和已隐藏的文件类型。
- **分类规则、快捷筛选与隐藏文件**：支持插件设置与 `.split-explorer` 规则分类，内置 **待审阅**、**`日志/`** 与 **`Agent 文档/`** 快捷显隐开关，并支持按需查看点开头隐藏文件。
- **安全拖拽、批量归档与历史撤销**：拖拽移动严格走 Obsidian 内部重命名链路自动修复双链与相对路径，移入归档自动触发影响检查，支持多选批处理及按设备记录的 JSONL 历史撤销。
- **套件与生态联动**：联动 Orbit Identity 目录编辑锁护、提供 O(1) 增量更新的待审阅角标、集成 Orbit Projects 仓库绑定入口，并兼容 Iconic 与 Git 状态插件。

## 通过 Git 共享

仓库内的 `.split-explorer` 分类规则与团队插件设置由 Orbit Sync 在成员设备间同步；各台设备的栏高、折叠状态与本机变更历史仅保存在本地。

无论采用哪种布局，其他插件都能查询分栏是否启用，以及笔记不指定 **workspace** 时会归入哪个分区。

## 构建与安装

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/split-explorer/install.sh "/path/to/your vault"
```

完整说明见 [三栏导航、图表与智能卡片](../../docs/human/zh-CN/orbit-collab/navigation-and-content.md)。
