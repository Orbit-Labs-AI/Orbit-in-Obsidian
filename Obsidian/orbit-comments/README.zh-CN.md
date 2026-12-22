# Orbit Comments

[English](README.md) | 简体中文 · [功能全景手册](../../docs/human/zh-CN/orbit-collab/features.md) · [协作工作流指南](../../docs/human/zh-CN/orbit-collab/collaboration-workflows.md) · [协议规范（英文）](../orbit-collab-core/CONTRACT.md) · [更新日志](CHANGELOG.zh-CN.md)

**Orbit in Obsidian 团队协作版**（`0.1.0-dev.20`）的页边评论与批注插件，为纯文本 Markdown 提供划词批注、多块结构选择、跨版本历史锚点追踪与文档修改记录，绝不在笔记正文插入注释标记或 HTML 标签。

## 核心能力

- **划词与多块结构选择（`Mod+Shift+K`）**：支持任意文本划词批注，或通过结构选择模式精准批注十五类完整 Markdown 语义块（标题、段落、列表项、引用、代码/图表块、表格、Callout、公式、嵌入、卡片），支持 Shift 连选并在实时预览与阅读视图精准对齐。
- **页边便签轨道、右侧评论侧栏与长引用折叠**：宽屏时紧贴正文展示页边卡片，随时可通过左侧功能区气泡按钮打开右侧评论侧栏集中浏览；长引用安全渲染当前原文并支持就地折叠展开。
- **限制编辑的页面也能讨论**：身份已确认的团队成员可以在看得见的页面上评论、回复和表态。只有作者能改写自己的评论，讨论发起人或管理员可以解决或重开讨论。要移动评论，必须有权编辑目标页面。
- **跟踪原文**：段落改写、移动或笔记改名后，Orbit 会根据选中的文字、上下文和笔记的 Git 历史定位评论。两处同样吻合时，卡片会保留上次确认的原文。用**重新选择范围**指定正确的位置即可。重启后仍会保留已确认的位置。恢复笔记后，无需重启就能继续讨论。解决讨论再重开，也会保留你重选的范围。评论和预览只显示外部图片的说明文字，不会加载图片。
- **修改记录**：**自上次查看**包括你看过笔记后才同步过来的离线修改，即使当时笔记还用旧文件名。列表读满 300 次提交时会提示你。任一版本超过 1 MiB 时，Orbit 会提示大小超限，不显示差异。本机会按账号和笔记分别记住你看过的版本，从评论或简报打开修改记录也一样。
- **审阅联动、表情回应与 Agent 三标签**：与 Agent 文稿审阅流程打通，支持表情回应、可撤销删除回执、分账号草稿自动保存，以及 Agent 来源三标签标识。
- **选中与复制评论**：拖选评论中的一段文字，按 macOS 的 Cmd+C 或 Windows、Linux 的 Ctrl+C 即可复制选中的部分。要复制整条评论或回复，在页边卡片、讨论串或通知中点「复制评论」。原始 Markdown 中的链接、换行和预览未显示的文字都会保留。

## 构建、安装与检查

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/orbit-comments/install.sh "/path/to/your vault"
```

```sh
node --test Obsidian/orbit-comments/test/*.test.*
```

完整说明见 [任务看板、页边批注、决策与通知](../../docs/human/zh-CN/orbit-collab/collaboration-workflows.md) 与 [CONTRACT.md](../orbit-collab-core/CONTRACT.md)。
