# 存储模块（store）

[English](README.md) | 简体中文

`store` 模块在不改动 `src/kernel/` 和 `src/platform/` 的前提下，展示统一 `Orbit-Ob/` 存储的健康状态、容量预警、布局信息与记录集目录。

首次升级时，Orbit 会把能识别的记录复制到 `Orbit-Ob/` 并核对内容。`Orbit/` 中的原件保留为备份，其他笔记不变。若目标位置已有不同内容，Orbit 会保留两份并提示你检查。在团队仓库或使用 Git 的仓库中，只有 Git 确认已忽略 `Orbit-Ob/private/` 和原有的 `Orbit/private/`，且索引和历史中都没有这两个目录的文件，Orbit 才会复制私密文件。若无法核实，请检查排除规则后在电脑上重新加载 Orbit。重试时不会覆盖已重新生成的说明笔记或任务页。

如果日志受损，Orbit 会提示并保留原件。日志中有通过核验的记录时，Orbit 会复制日志，只读取完整且通过核验的记录组。若没有记录通过核验，请恢复可读取的副本后重新加载 Orbit 重试。

## 操作

- `store.status`（`store.held-records`、`store.capacity-limits`）：报告暂不可读记录（`aside`）、等待前序记录的因果缺口（`missing`）、同步受阻文件（`held`）、75% 提前预警的活动日志容量状态（并始终允许结束决策与解决评论）以及未就绪记录集。绝不泄露私密文件名或内容，个人仓库中也绝不提及团队、成员或维护者。
- `store.catalog`（`store.catalog`）：根据已声明的模块契约实时生成存储记录集目录。
- `store.layout`（`store.layout-status`、`store.collection-readiness`）：报告当前 `Orbit-Ob/` 统一存储布局、工作区模式、检测到的旧版目录以及各记录集就绪状态。
- `store.ensure-readme`（`store.readme`）：生成双语说明笔记 `Orbit-Ob/README.md`，且不会覆盖已有文件。

## 界面

- 在“维护”设置页提供 `store.state` 入口，并打开仅由设计系统组件构成的 `store.diagnostics` 对话框。
