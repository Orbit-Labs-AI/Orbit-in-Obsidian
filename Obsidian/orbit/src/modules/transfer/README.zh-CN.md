# 旧版插件接管（`transfer`）

[English](README.md) | 简体中文

`transfer` 模块负责检测旧版团队版（十个插件）与个人版（八个插件）安装，按带预写日志的安全顺序停用它们，在不删除任何旧文件的前提下承接设置、设备状态与快捷键，并支持随时完整切回。

## 契约

声明于 `Obsidian/orbit/src/contracts/transfer.ts`：

- `transferHost`（`transfer.host`）：宿主适配服务，连接 Obsidian 插件管理、原子文件写入、`localStorage`、SHA-256 摘要、同步交接闸门，以及命名记录迁移钩子 `migrateRecords`（`core-migration`）。
- `transferState`（`transfer.state`，本机集合）：镜像磁盘接管日志摘要（`phase`、`edition`、`storeStatus`、`takenPlugins`、`missingFields`、`updatedAt`）。
- `inspect`（`transfer.inspect`）：只读检测旧版插件、繁忙状态、快捷键预览、承接清单、`0.0.1` 预检与 `#3475` 目标字段就绪状态。
- `open`（`transfer.open`）：通过命令面板打开双语的 `transfer.dialog` 预览与操作窗口。
- `takeover`（`transfer.takeover`，仅限本人执行）：执行带预写日志的接管流程。
- `handback`（`transfer.handback`，仅限本人执行）：先停止新同步，按三方合并恢复旧快捷键与插件列表（保留接管后第三方插件的变动），先卸载 `orbit` 以释放共享视图类型，再按启动顺序重新启用旧版插件。
- `recover`（`transfer.recover`，仅限本人执行）：依据接管日志中的文件前后 SHA-256 摘要继续或安全回滚上次中断的接管。

## 行为与不变量

- **停用顺序**：先停用叶子与业务插件，必须在停用 `orbit-sync` 之前先停用 `orbit-identity`（与 `orbit-personal`），防止 `orbit-identity.bootstrapSync()` 重新拉起 `orbit-sync`；最后停用 `orbit-sync` 并在其卸载后保持对 `obsidian-git` 定时器的抑制。
- **同步零重叠**：新同步仅在确认 `orbit-sync` 卸载后开启；切回或回滚时，先关闭新同步再启动 `orbit-sync`。
- **切回前释放视图类型**：`orbit` 通过操作返回后的延迟卸载先退出自身，再启用旧版插件，避免 dev.23 `orbit-board` 注册 `orbit-board` 视图类型时发生冲突。
- **完整命令映射**：静态映射全部 113 条旧版命令（团队版 65 条、个人版 48 条，共 91 个完整 `<plugin>:<command>` 编号），保留被清空的默认快捷键（`[]`），显式报告合并/目标/键位冲突，并用中英双语说明无法直接转换的命令。
- **就绪闸门（#3475）**：在 `task.passages`、`task.repetition`、`project.folders`、`project.repositories` 与 `project.branches` 全部就绪前，接管保持预览模式，旧存储在仍有未映射字段时不会标为已完成。
