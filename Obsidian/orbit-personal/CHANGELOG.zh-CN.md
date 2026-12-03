# 更新日志

[English](./CHANGELOG.md) | 简体中文

Orbit in Obsidian 个人效率版的所有重要变更都记录在这里。版本规则见仓库的[发布流程](../../docs/releases.md)（英文）。

更早的版本：[0.0.1 至 0.0.8](CHANGELOG-0.0.zh-CN.md)。0.1.0 之前，本产品名为 Orbit Collab，其个人效率版名为 Orbit Personal。

## Unreleased

你的笔记有了评论和历史：你和你的 Agent 可以在任意段落上评论，每篇笔记都在评论栏中显示它的评论，并有一个按钮打开它的历史；历史页面列出 Git、Obsidian Sync 和文件恢复保存的每个版本。新库会打开一次简短的新手指南。

### 亮点

- **评论**：选中一段内容，或用结构模式选择整个段落、列表、代码块、表格、公式或图片，在旁边的评论栏中写下评论。在评论中回复、编辑、解决、重新打开和删除；评论侧栏列出一篇笔记的评论，并可筛选。
- **历史**：**查看这篇笔记的历史** 把 Git、Obsidian Sync 和文件恢复保存的版本排在一条时间线上，对比与 Orbit in Obsidian 团队协作版的修改记录一样详细。
- **Agent**：Agent 可以通过请求通道代你评论、回复、解决和重新打开；它们的评论带有 @Harness/Model 和 @Agent 标签，你的评论显示“你”。

### 新增

- **Orbit in Obsidian 个人效率版**：笔记评论，每次改动一个文件，保存在 `Orbit/data/comments/` 下，所以你的两台设备不会写同一个文件。在 Obsidian 中重命名或移动笔记时，评论会跟随笔记；删除笔记后，它的评论仍然保留。命令：**评论选中的文字**（Mod+Shift+M）、**评论一个结构**（Mod+Shift+K）、**评论当前文档**、**在侧栏中查看评论** 和 **展开或收起页边评论**。
- **Orbit in Obsidian 个人效率版**：每篇笔记都有评论栏，顶部有两个页面按钮：这篇笔记的评论和它的历史；窄窗格中评论栏收起为这两个按钮。
- **Orbit in Obsidian 个人效率版**：笔记的历史页面：Git 提交（重命名前后都算）和尚未提交的改动、Obsidian Sync 的版本、文件恢复的快照，排在一条时间线上，每个版本标出来源并可按来源筛选。没有任何版本的笔记会说明怎样才能有历史。可以从笔记菜单、文件列表菜单或命令列表打开。
- **Orbit in Obsidian 个人效率版**：Orbit in Obsidian 个人效率版第一次在库里启动时打开新手指南：已安装的插件和你的第一步。升级时不会打扰你；**打开新手指南** 命令和设置中的 **新手指南** 可以再次打开它。
- **Notify**：新增 **评论** 分页，列出 Agent 在你笔记上写的评论和回复，未读的在前，并显示所选内容及位置；**回复** 以你的身份回答，**解决** 解决评论，点击一行会打开笔记并选中那段内容。

### 变更

- **Orbit in Obsidian 个人效率版**：安装程序仍会拒绝装有 Orbit in Obsidian 团队协作版的 Orbit Comments 的库，尽管 Orbit in Obsidian 个人效率版现在有自己的评论。
- **面向开发者与 Agent**：新增请求 `comment.threads`、`comment.thread`、`comment.select`、`comment.post`、`comment.reply` 和 `comment.state`，参数、返回和错误代码与 Orbit in Obsidian 团队协作版相同；写入时要写明 Agent（`{"harness", "model"}`），改动要带上读到的 `expectedHeads`。评论记录使用 Orbit in Obsidian 团队协作版的统一格式（每条记录都有写作者、出处和范围）。
- **面向开发者与 Agent**：Orbit in Obsidian 个人效率版只为读取笔记的历史启动一个程序：`git`，且只用读取命令；构建时会拒绝其他任何模块或插件包提到 `child_process`。评论界面来自共享的 `orbit-core/comments`，并配有个人版适配器；插件包恰好包含 `docs/design.md` 列出的共享模块。
- **面向开发者与 Agent**：共享核心从 Orbit in Obsidian 团队协作版合并后的代码树同步。离线测试从 64 个增加到 103 个，`e2e/` 中的隐藏端到端场景覆盖历史页面、评论、新手指南、评论栏、评论线程和从 0.0.8 升级。

### 说明

- **从 0.0.8 升级**：用这个版本的 `install.mjs` 覆盖安装 0.0.8。你的任务、审阅、待办、Split View 状态和设置保持不变，存储布局不变，`Orbit/` 下的文件不会被改写。之后仍可退回 0.0.8，它会忽略 `Orbit/data/comments/`。
- 每篇笔记都可以评论，归档和私人文件夹中的笔记也可以；只有 `Orbit/` 下 Orbit 自己的文件不能评论。
- Obsidian Sync 的版本通过 Obsidian 自己的 Sync 插件读取，这个接口不是公开接口；它针对 Obsidian 1.15 检查过，没有用真实的 Sync 账号检查。
