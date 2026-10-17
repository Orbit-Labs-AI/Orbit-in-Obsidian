# 更新日志

[English](CHANGELOG.md) | 简体中文

Split Explorer 的所有重要变化，最新的在前。常规发布只递增最后一位版本号，详见[设计与迭代准则](../../CONTRIBUTING.md#design-and-iteration-guidelines)（英文）。

## 0.0.1 — 2026-10-17

第一个版本。

### 新增

- **两个分区，不新建文件夹。** 文件列表成为 Human 区，下方另有一个 Agent 区（也可以在设置中放到上方）。两个区都显示仓库里真实的文件夹，各自只列出属于本区的文件，以及通往这些文件的文件夹。
- **笔记按属性归类。** 带有 `workspace: agent` 或 `workspace: human` 的笔记进入对应的区。Agent 写笔记时可以自己设置这个属性。
- **文件夹和其他文件按规则归类。** 设置中的 Agent 规则使用 `.gitignore` 写法；`AGENTS.md`、`CLAUDE.md` 和 `GEMINI.md` 默认在 Agent 区。没有属性或规则的项目跟随所在文件夹，其余都在 Human 区。
- **在两个区之间移动。** 把文件、文件夹或多选项目从一个列表拖到另一个列表，右键选择“移到 Agent 区”或“移到 Human 区”，把项目拖到分区标签上，或使用命令。磁盘上的文件不会移动。从某个区新建的笔记和文件夹会留在该区。
- **兼容 Iconic。** Iconic 插件设置的文件和文件夹图标同样显示在 Agent 区。
