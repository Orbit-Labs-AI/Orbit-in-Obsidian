# 更新与迁移 Orbit in Obsidian

[English](update.md) | 简体中文

本页说明两件事：把现有的测试仓库更新到更新的测试包，以及从旧版多插件组合（原协作版 `orbit-collab` 或原个人版 `orbit-personal`）迁移时的预期与回退方式。

> 写入后不要降级：新版本向 `Orbit-Ob/` 写入记录后，不要再换回旧测试包继续写入。旧版本可能无法读取新版本写入的记录。

## 在测试包之间更新

替换三个插件文件不会改动 Markdown 笔记，也不会清除 `Orbit-Ob/` 文件夹中的记录。如需完整备份，请先复制一份测试仓库文件夹。

1. 完全退出 Obsidian。
2. 解压新压缩包，得到包含 `main.js`、`manifest.json` 和 `styles.css` 的 `orbit` 文件夹。
3. 用新文件替换 `<vault>/.obsidian/plugins/orbit/` 中的同名文件。macOS 访达按 <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>.</kbd> 显示 `.obsidian`；Windows 在文件资源管理器开启隐藏的项目；Linux 按 <kbd>Ctrl</kbd>+<kbd>H</kbd>。
4. 重新打开 Obsidian。如果弹出小窗口 Orbit 更新了（“Orbit was updated”），点开始使用（“Start”）应用新的外观选项，或按 <kbd>Esc</kbd> 保留当前外观。

重新打开仓库后，Orbit 会在这台设备上执行一次迁移，只把能识别的 Orbit 记录从 `Orbit/` 复制到 `Orbit-Ob/`。原件留在原处作为备份。Orbit 不会重命名 `Orbit/` 文件夹，也不会改动无关文件。如果新旧位置的同名文件内容不同，Orbit 会保留两个版本，并提示你对比。

如果 Orbit 提示私密文件仍在 `Orbit/private/`，请确认 Git 和共享同步都排除了新旧两个私密文件夹，然后在电脑上重新加载 Orbit 重试。

### 已验证的保留范围

- 在隔离的 Obsidian 环境中，从第四个测试包升级到第五个后，任务、评论、决策、审阅、收件箱条目、已保存的视图、未发送的草稿和已停用的功能设置都保留了下来。
- 从第五个测试包升级到下一版的全过程尚未在 Obsidian 中验证。更新前，请查看压缩包随附的发布说明，确认哪些升级路径已经过测试。

## 从旧版多插件迁移

Orbit in Obsidian 用单个插件（`orbit`）取代了原有的十插件协作组合和八插件个人组合，不再分为协作版和个人版两个版本。

### Orbit 识别的旧版插件

统一插件会识别以下旧插件 ID（见 `Obsidian/orbit/src/modules/transfer/plugins.ts`）：

| 原先组合 | 插件 ID |
| --- | --- |
| 原协作版组合（`orbit-collab`） | `orbit-identity`、`orbit-board`、`orbit-decisions`、`orbit-comments`、`orbit-notify`、`orbit-sync`、`orbit-projects`、`orbit-tweet-card`、`orbit-split-explorer`、`orbit-diagrams` |
| 原个人版组合（`orbit-personal`） | `orbit-personal`、`orbit-board`、`orbit-notify`、`orbit-split-explorer`、`orbit-diagrams`、`orbit-pdf`，以及可选的 `orbit-projects` 和 `orbit-tweet-card` |
| 已停用的更早 ID | `orbit-service`、`orbit-core-service` |

### 当前测试版的迁移限制

当前测试版的自动迁移尚未达到日常使用条件。只要 `.obsidian/community-plugins.json` 中启用了任意旧版 Orbit 插件，新版 `orbit` 就会在启动时主动保持休眠，不启动内核、视图、命令或写入器（见 `Obsidian/orbit/src/modules/transfer/README.md`），也不会在运行期间自行启停其他插件。

在正式公告已验证记录导入与同步切换之前，真实仓库请继续使用原有插件。

### 切换设计会读取与保留哪些内容

`Obsidian/orbit/src/modules/transfer/places.ts` 列出了旧版文件与记录的去向，每一类都有对应读取模块或原样保留，避免静默丢失：

| 类别 | 旧版位置（示例） | 计划处理方式 |
| --- | --- | --- |
| 任务与项目 | `Collaboration/records/tasks/`、`Orbit/data/tasks/`、`Tools/obsidian/projects.json`、`Orbit/projects.json` | 读取到统一记录（`task.old`、`project.old`） |
| 评论、原文位置与回应 | 事件日志条目、`Orbit/data/comments/`、`Collaboration/state/anchors/`、`Collaboration/log/purged/` | 读取到统一记录（`comment.old-comments`、`anchor.old-passages`） |
| 决策、投票与审阅 | 事件日志条目、`Collaboration/log/flags/`、`Orbit/data/choices/` | 读取到统一记录（`decision.old`、`review.old`） |
| 视图与白板卡片位置 | `orbit-board-view`、`Collaboration/state/boards/`、`Orbit/data/state/whiteboard--*` | 读取到统一视图（`board.old-views`、`graph.old`） |
| 成员、设备与编辑规则 | `Collaboration/team/`、`Collaboration/state/devices/`、`Tools/obsidian/access.json`、`protection.json`、`sync.json`、`allowed_signers` | 由身份、保护、权限与迁移模块读取 |
| 消息、收件箱标记与历史 | `Collaboration/records/notice*/`、`Collaboration/state/accounts/`、`Collaboration/log/history/`、`Orbit/data/history/` | 由收件箱、动态与统计模块读取 |
| 归档、发布与冲突记录 | `Collaboration/log/lifecycle/`、`Collaboration/records/publications/`、`Collaboration/state/conflicts/` | 由生命周期、GitHub 与同步模块读取 |
| 设置、草稿与 GitHub 登录 | 各插件 `data.json`、`Tools/obsidian/sync.json`、`localStorage` 草稿、密钥存储中的 GitHub 令牌 | 首次唤醒时读取，不修改旧文件 |
| 导出的白板、Agent 报告与决策笔记 | `Collaboration/records/canvases/`、`Collaboration/reports/`、`Collaboration/records/decisions/` | 原样保留，作为普通 Markdown 或白板文件照常打开 |
| 旧插件本体、缓存与诊断日志 | `orbit-*/main.js`、`orbit-*/cache`、`Collaboration/log/diagnostics/`、`*.unreadable-*` | 原样保留，便于随时切回并留存损坏副本 |
| 旧版同步搁置的版本 | `.git/orbit-sync/kept/` | 原样保留，旧同步不再清理 |

### 切回旧版插件

迁移弹窗生效后（仅支持桌面端），切换前会把当前的插件选择保存到本配置文件的本地数据库，替换启用列表并重新加载 Obsidian，同时保留旧插件文件。

如需切回旧插件：

1. 打开设置 → 第三方插件。如果 Orbit 已被停用，请先临时重新打开以调出切换命令。
2. 选择切回旧版插件（“Switch back to legacy plugins”）。Orbit 会恢复之前保存的插件列表（保留期间对无关插件的修改），只撤回未被改动的快捷键新增项，并重新加载 Obsidian。
3. 在 Obsidian 保存完插件列表前，不要快速连续点选多个旧插件开关，以免旧同步提前启动。

如果同步过来的 `community-plugins.json` 不包含 `orbit`，下次重载后只会启动旧插件；Orbit 已写入的记录仍留在磁盘上，但旧插件无法显示它们。

## 相关页面

- [安装 Orbit in Obsidian](install.zh-CN.md) — 新建测试仓库安装步骤与校验值。
- [故障排查](troubleshooting.zh-CN.md) — Orbit 在旧插件旁保持休眠时的处理方法。
- [旧版多插件指南（归档参考）](human/zh-CN/orbit-collab/index.md) — 旧插件代码仍在仓库期间保留的历史参考。
