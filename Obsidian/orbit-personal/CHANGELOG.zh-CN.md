# 更新日志

Orbit Personal 的所有重要变更都记录在这里。版本规则见仓库的[发布流程](../../docs/releases.md)（英文）。

## Unreleased

## 0.0.2 — 2026-11-13

Orbit Personal 的每个部分都改成只给一个人用：任何地方都不出现人名，在库里保存的内容都在 `Orbit/` 这一个文件夹里。

### 亮点

- **任何地方都没有“人”。** 任务没有负责人、所有者和创建者；审阅没有审阅人名单；通知没有发送者；动态视图没有名单。“与我相关”筛选、`@` 处理和其他多人共用的痕迹，都从界面、插件写入的文件和 Agent 请求里去掉了。
- **只有一个文件夹：`Orbit/`。** 你的任务清单是 `Orbit/任务.md`；只给插件读的数据在 `Orbit/data/`。不再使用 `Collaboration/` 和 `<名字> (@me)/` 文件夹。
- **自己的源码。** Orbit Personal 不再用补丁从 Orbit Collab 的快照构建。它有自己的 `core/` 和 `plugins/`，规则写在 `docs/design.md` 里。

### 变更

- 记录服务的插件 ID 改为 `orbit-personal`（原来是 `orbit-identity`）。四个插件都使用 Orbit Personal 的版本号。
- 存储：`Orbit/store.json` 标明存储位置；`Orbit/data/` 保存扫描范围、任务改动记录（`history/<YYYY-MM>/<设备>.jsonl`）、Split View 的历史（`explorer/`）和按设备保存的状态文件（`state/<名称>--<设备>.json`）。每台设备只写带有自己设备 ID 的文件。诊断只留在本设备，放在记录服务的插件文件夹里。
- 任务：一个任务有标题、描述、状态、优先级、截止日期、标签、项目、周期、父任务、相关任务、前置任务和关联文档，除此之外没有别的字段。任务清单按属性 `orbit_kind: tasks` 查找。任务改动记录只记改了什么，不记是谁改的。
- Board：只有「任务」和「审阅」两个标签页。原来按人筛选的一排按钮换成一个开关：**笔记中的复选框**。没有负责人、所有者和权限的字段、列、分组和筛选；没有关联决策、讨论和共享视图。
- 审阅：页面属性里有 `status: review` 时等待审阅；`orbit_review` 表示进行到哪一步（`pending`、`changes-requested`、`revised`、`approved`），`orbit_reviewed` 记录通过的日期。每一步只改这几个属性。不再需要 `orbit_reviewers` 和 `origin` 属性。
- Notify：面板有「待办」和「通知」两个标签页。动态视图直接读取改动日志，显示「我」和「外部」两种来源，没有名单。保存的状态里没有账号。
- Split View：没有维护者、访问规则和成员文件夹；审阅列表里有「批准」和「需修改」按钮。
- Agent 请求：新增 `review.get`、`review.approve`、`review.changes`、`scope.get` 和 `scope.set`；`task.link` 和 `task.unlink` 的参数是任务和文档路径。与人、决策、评论和共享设置有关的请求都已去掉。
- 扫描时跳过 `Orbit/`、隐藏文件夹和在 Obsidian 里排除的文件。不再按名称跳过名为 `archive` 或 `private` 的文件夹，也不再跳过固定的那几个顶层文件夹。
- `install.mjs`：去掉 `--tasks`（任务清单是 `Orbit/任务.md`）；`--exclude` 写入扫描范围；库里有不是 Orbit 创建的 `Orbit` 文件夹时拒绝安装。
- 界面文字里出现禁用词（team、member、assignee、owner、author、mention、permission、decision、vote、comment 及其中文说法）时，`build.mjs` 拒绝构建。

### 从 0.0.1 升级

- 安装脚本用 `orbit-personal` 替换插件文件夹 `orbit-identity`，并带上语言、提醒、正文宽度设置和已排除的文件夹。
- 插件第一次启动时，把任务移到 `Orbit/任务.md` 和季度页（不带记录人名的字段），把 Split View 的历史移到 `Orbit/data/explorer/`。`Collaboration/` 和旧任务文件夹里由 Orbit 创建的文件进入 Obsidian 的回收站；你自己放进去的文件留在原处。
- 0.0.1 的已读标记和稍后提醒不会带过来。

### 移除

- 文件和界面里的固定账号 `me`、对 `@` 的解析、选人控件和头像。
- 决策、评论、讨论、帖子、团队设置、设备就绪状态、文件夹负责人、成员文件夹、版本更新提示，以及所有读取 Git 的代码。
- `upstream/`、`upstream.json`、`patches.mjs`、`edition.mjs` 和 `vendor.mjs`。

### 说明

- 在 macOS 上隔离的 Obsidian 1.15.0 里，用先运行过 0.0.1 的合成库检查过一次；Windows、Linux 和移动端未检查。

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
