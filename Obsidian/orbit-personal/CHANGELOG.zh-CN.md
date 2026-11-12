# 更新日志

Orbit Personal 的所有重要变更都记录在这里。版本规则见仓库的[发布流程](../../docs/releases.md)（英文）。

## Unreleased

## 0.0.1 — 2026-11-13

首个版本：给个人 Obsidian 库用的 Orbit 套件，基于 Orbit Collab 0.1.0-dev.6 构建。

### 亮点

- **给一个人用的四个插件。** Orbit Board（任务和审阅）、Orbit Notify（待办、到期横幅、Agent 通知）、Orbit Split View（文件列表分成 Human 和 Agent 两部分），以及它们背后的记录服务，显示为 Orbit Personal。
- **没有身份系统，也不用 Git。** 一个固定的本地账号 `me`。库不必是仓库，任何插件都无法启动进程。
- **个人动态。** 动态视图列出自上次查看以来库内的改动，数据来自保存在本机的改动日志：你自己的修改显示为「我」，其余（Agent、同步、Obsidian 关闭期间的修改）显示为「外部」。

### 新增

- `build.mjs` 用未经改动的上游源码快照（`upstream/`，记录在 `upstream.json`）和 `patches.mjs` 里的精确文本补丁构建四个插件；补丁不再匹配、某个包含有 `child_process`、或某条用词替换不再对应上游文本时，构建停止。
- `vendor.mjs` 从 `orbit-collab` 分支的一个提交复制上游快照，并用 SHA-256 验证。
- `install.mjs` 把插件安装到库里，保留所有 `data.json`，在没有记录库的库里把记录库标记在 `Collaboration/`，并可通过选项指定任务文件夹、项目文件夹和排除的文件夹。
- Orbit Notify 的改动日志（`src/local-history.js`）：Obsidian 运行时看到的改动，以及启动时把库和上次记录的状态比较得出的改动，按设备分文件夹保留 120 天，不含文字。Obsidian 退出时会写入尚未落盘的批次。
- 库设置了 Obsidian Sync 时，记录服务在一台设备首次启动时先等 Sync 没有待下载的文件，再登记账号并创建任务文件夹。
- Agent 请求桥 `agent.mjs` 原样随构建提供。

### 相对 Orbit Collab 的变更

- 扫描笔记时只读取复选框任务：`@名字` 不是提及，`#decision` 标签不是决策请求。
- 笔记不会被添加作者属性；文档优先级和权限控件、文件夹负责人、提及选择器和入门指南都不包含。
- 看板只有「任务」和「审阅」标签页。任务对话框不显示讨论、关联决策和编辑权限。
- 对个人任务清单里即将到期和已逾期的任务，即使没有负责人，Notify 也会生成待办；没有截止日期的任务不生成待办。收件箱只列出任务、审阅和通知。
- 新库从首次启动起就把记录保存在 `Collaboration/`（记录库结构 2）；任务文件夹默认创建在 `Orbit/` 下。
- Split View 的每个窗格一开始显示它的全部文件夹，改动历史保留 24 个月，没有「负责人与权限」菜单项。

### 修复

- 在 Obsidian 1.15 上，Split View 能删除清空后的旧历史文件夹；这个版本的 Obsidian 拒绝非递归地删除文件夹（上游构建会在每次启动时记录一条错误）。

### 说明

- 一个库要么运行 Orbit Personal，要么运行 Orbit Collab：插件 ID 相同，库里有 Orbit Sync、Orbit Decisions、Orbit Comments 或 Orbit Projects 时安装脚本会拒绝安装。
- 在 macOS 上隔离的 Obsidian 1.15.0 里用合成库检查过一次；Windows、Linux 和移动端未检查。
