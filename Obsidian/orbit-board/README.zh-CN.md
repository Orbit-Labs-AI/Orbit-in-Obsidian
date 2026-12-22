# Orbit Board

[English](README.md) | 简体中文 · [功能全景手册](../../docs/human/zh-CN/orbit-collab/features.md) · [协作工作流指南](../../docs/human/zh-CN/orbit-collab/collaboration-workflows.md) · [协议规范（英文）](../orbit-collab-core/CONTRACT.md) · [更新日志](CHANGELOG.zh-CN.md)

**Orbit in Obsidian 团队协作版**（`0.1.0-dev.20`）的多视图团队工作台，整合成员笔记中的任务、内嵌任务与决策详情面板、审阅队列、提及收口与团队留言板。

## 核心能力

- **六大页签与通知 1:1 对应（`OC-37 B`、`OC-38 B`）**：提供 **与我相关**、**任务**、**决策**、**审阅**、**提及** 与 **留言板** 六个页签，**与我相关** 分类计数与 Orbit Notify 严格相等。
- 如果同事已把提及转成任务，按 **Ctrl+Enter**（Mac 上按 **Cmd+Enter**）不会关闭草稿。点了**打开已创建的任务**后，十秒内可点**撤销**找回填写的内容。
- 在**项目**里输入已有的项目名，离开输入框就会选中它。输入新名称后，按 **Enter** 确认，或按 **Esc** 取消。未确认时，任务编辑器会保留输入的文字，等你选择后再保存。子任务标题、标签和自定义周期没按 **Enter** 也会随任务一起保存。
- 如果任务详情里的**历史记录**读取失败，点**重试**。错误详情只写入诊断，不会显示在任务里。
- **四种任务视图**：在 **列表**、**表格**（自定义可排序列）、**看板**（拖拽状态列）与 **白板**（二维自由排布 + 依赖连线 + 原生 `.canvas` 导出）间一键切换。拖动卡片或使用 **整理布局** 后，即使保存失败再重试，也会保留同事随后摆好的卡片位置。
- **任务存在成员笔记里，详情在看板内展开（`OC-39`）**：新任务是第一位负责人的任务笔记（`任务与待办.md`）中的一段，整篇文档任务和勾选待办留在原笔记里，不另存副本；从看板或 Orbit Notify 点击任务与决策时，直接在看板内展开嵌入式主从详情面板，不再跳转原始 `.md` 行号。
- **派发任务**：只要同事已有 Orbit 维护的任务笔记，文件夹规则就不会阻止你派任务或申请编辑。笔记刚同步过也不用等下一次扫描，Orbit Identity 会在保存时核对笔记内容。任务本身的权限限制仍然有效。
- **文档任务、依赖图与留言板**：支持显式文档任务（`orbit_kind: document-task`）、父子/前置阻塞/相关关系及实时防环校验、就地展开的多发送者/Agent 定向留言板，以及设备本地视图偏好（`orbit-board-view:<login>`）与维护者团队默认分离管理。
- **与团队动态共用一个标签页**：看板和 Orbit Notify 的团队动态共用一个标签页，工具栏最左侧的两个图标用于切换；打开其中任何一个都会复用这个标签页。

入门导览会指向功能区的看板按钮。看板通过 Orbit Identity 查询成员任务笔记所在的文件夹。

## 构建与安装

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/orbit-board/install.sh "/path/to/your vault"
```

完整说明见 [任务看板、页边批注、决策与通知](../../docs/human/zh-CN/orbit-collab/collaboration-workflows.md) 与 [CONTRACT.md](../orbit-collab-core/CONTRACT.md)。
