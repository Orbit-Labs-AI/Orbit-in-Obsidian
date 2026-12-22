# Orbit Decisions

[English](README.md) | 简体中文 · [功能全景手册](../../docs/human/zh-CN/orbit-collab/features.md) · [协作工作流指南](../../docs/human/zh-CN/orbit-collab/collaboration-workflows.md) · [协议规范（英文）](../orbit-collab-core/CONTRACT.md) · [更新日志](CHANGELOG.zh-CN.md)

**Orbit in Obsidian 团队协作版**（`0.1.0-dev.20`）的去中心化团队投票与决策插件，支持在笔记内嵌投票卡片及看板内嵌决策详情视图中完成单选、多选、修订复核与平局裁决。

## 核心能力

- **行内零摩擦发起投票**：在任意笔记输入 `/投票` 快速发起，或选中已有列表右键 **将列表转为投票**，直接在正文插入实时互动投票卡片。
- **确定性格式二计票规则**：基于纯追加事件日志离线收敛计票，支持法定人数、截止时间、计票宽限期、自动延期、就地修订选项并触发重新复核，以及指定平局裁决人（`team.json`）显式拍板。
- **看板内嵌详情视图（`OC-39`）**：通过 `api.mountDecisionDetail` 接入 Orbit Board 主从详栏，从看板或 Orbit Notify 点击决策直接展开完整背景、各选项理由、修订与投票轨迹、关联任务与内嵌讨论串。
- **从看板提出决策**：`api.proposeFromTask(id)` 成功时返回已保存的决策记录，取消时返回 `null`。如果在保存过程中关闭对话框，会等写入结束后再返回结果。
- **投票内容有变时**：如果选票保存前收到了对问题或选项的修改，请看过新内容后再投票。尚未提交的多选会保留，确认后点**重新保存**。
- **还没保存的文字**：在投票或新建决策里写的内容只属于当前账号；换窗口、Orbit Identity 暂时不可用时都会保留，关闭时可以**撤销**；保存写入的是点下按钮那一刻的内容。
- **关联页面**：编辑决策时，只有读完最新的移动记录、确认页面只有一个去处，才会更新链接。
- **决策溯源与归档**：支持关联前置/替代决策、只读归档已定案投票，并暴露 12 项 `decision.*` Agent 桥接操作。

## 构建与安装

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/orbit-decisions/install.sh "/path/to/your vault"
```

完整说明见 [任务看板、页边批注、决策与通知](../../docs/human/zh-CN/orbit-collab/collaboration-workflows.md) 与 [CONTRACT.md](../orbit-collab-core/CONTRACT.md)。
