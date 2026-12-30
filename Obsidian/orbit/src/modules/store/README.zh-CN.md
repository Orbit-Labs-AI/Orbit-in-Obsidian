# 存储模块（store）

[English](README.md) | 简体中文

`store` 模块展示统一 `Orbit-Ob/` 存储的健康状态、容量预警、布局信息与记录集目录，并协调私密和共享记录的彻底抹除、撤销期后的排期抹除、本机副本清理与抹除进度查询。

首次升级时，Orbit 会把能识别的记录复制到 `Orbit-Ob/` 并核对内容。`Orbit/` 中的原件保留为备份，其他笔记不变。若目标位置已有不同内容，Orbit 会保留两份并提示你检查。在团队仓库或使用 Git 的仓库中，只有 Git 确认已忽略 `Orbit-Ob/private/` 和原有的 `Orbit/private/`，且索引和历史中都没有这两个目录的文件，Orbit 才会复制私密文件。若无法核实，请检查排除规则后在电脑上重新加载 Orbit。重试时不会覆盖已重新生成的说明笔记或任务页。每批通过核对的迁移会在 `Orbit-Ob/migration/orbit-ob/` 为已复制的共享条目、在 `Orbit-Ob/private/migration/orbit-ob/` 为已复制的私密条目（受私密目录排除核验限制）写入按内容寻址的回执。回执只记录各自范围内通过核对的已复制路径——共享回执绝不包含私密路径、冲突名或警告——因此多台设备离线并发迁移不会产生冲突，后续升级的设备仍会迁移自己尚未记入回执的记录，同时已复制后删除或压缩的日志不会从 `Orbit/` 恢复，重新生成的页面也不会被误报为冲突。

如果日志受损，Orbit 会提示并保留原件。日志中有通过核验的记录时，Orbit 会复制日志，只读取完整且通过核验的记录组。若没有记录通过核验，请恢复可读取的副本后重新加载 Orbit 重试。

## 操作

- `store.status`（`store.held-records`、`store.capacity-limits`）：报告暂不可读记录（`aside`）、等待前序记录的因果缺口（`missing`）、同步受阻文件（`held`）、75% 提前预警的活动日志容量状态（并始终允许结束决策与解决评论）以及未就绪记录集。绝不泄露私密文件名或内容，个人仓库中也绝不提及团队、成员或维护者。
- `store.stop-waiting`：只有确定那台设备再也无法同步时，才在受影响的条目上点**不再等待**并确认。所有设备都会跳过缺失的修改，显示后续修改。条目仍会标为不完整。
- `store.catalog`（`store.catalog`）：根据已声明的模块契约实时生成存储记录集目录。
- `store.layout`（`store.layout-status`、`store.collection-readiness`）：报告当前 `Orbit-Ob/` 统一存储布局、工作区模式、检测到的旧版目录以及各记录集就绪状态。
- `store.ensure-readme`（`store.readme`）：生成双语说明笔记 `Orbit-Ob/README.md`，且不会覆盖已有文件。
- `store.erase-preview`（`store.erase-dialog`）：列出待核对的私密或共享目标、来自 `store.erase-dependents` 的关联记录、独占附件、本机副本数量及适用于当前环境的外部限制（Obsidian Sync 历史、Git/GitHub 历史或在无法核实私密内容是否曾进入 Git 历史时明确提示 `git-unknown`、其他设备与外部备份）。
- `store.open-erase`（`store.erase-dialog`）：用同样的检查预览后，为“更多”菜单或对话行中的一条记录打开共用确认弹窗；本人按下“彻底抹除”前不写入任何内容，且只允许窗口中的本人调用。
- `store.erase`（`store.erase-private`）：仅允许本人在窗口中直接点击触发；将已核对版本的检查与提交抹除操作原子衔接（若提交前目标被编辑或同步改动则以 `stale` 拒绝并保留新修改），清理本机映像与请求回执，提交前把待清理的私密附件摘要持久化到 `kernel/erase-attachments.json` 以确保崩溃后下次启动继续清理，在清理设备回执时将损坏的 `kernel/device.*` 文件隔离至 `kernel/aside/device.*` 并只提示一次，同时继续完成其余完好设备文件、保存与过期映像清理，按组改写本机日志文件并原样保留未改动组的 Ed25519 签名，并运行 `store.erase-copies` 清理器。只保存在本机的日志在验证替换文件后立即移除原件。每台设备启动或唤醒时都会重试未完成的本机清理，包括关闭期间收到的抹除操作。
- `store.erase`（`store.erase-shared`）：只有作者或身份已核实的维护者可以彻底抹除共享任务、评论或讨论。每台设备验证抹除操作的签名，只改写自己写入的文件。Git 必须先送达带签名的抹除操作和替换文件，才能移除原文件。已有的 Git 历史保持不变。
- `store.schedule-erase` 与 `store.cancel-erase`（`store.erase-private`）：通过调度器与唤醒事件管理本机 `store.pending-erases` 排期；撤销软删除、修改目标记录或新增未经核对的关联记录都会取消对应排期。发现新的关联记录时，无论立即抹除还是定时抹除，都须重新预览。
- `store.erase-status`（`store.erase-status`）：报告已抹除记录数、等待同步确认后移除的本机旧日志文件、尚未改写文件的离线设备、检测到的还原旧备份以及待执行的排期抹除。

## 界面

- 在“维护”设置页提供 `store.state` 入口，并打开仅由设计系统组件构成的 `store.diagnostics` 对话框。
- 提供 `store.erase-menu`，放在每条可彻底抹除记录的“更多”菜单最后（“删除”除外），并放在对话行的“删除”之前；只有记录类型可彻底抹除且本人有权时才出现，绝不会提供给 Agent。
- 只要还有设备尚未跟上彻底抹除，存储页就会用一行 `store.erase-status` 说明设备、日志类型和起始时间。
