# 存储模块（store）

[English](README.md) | 简体中文

`store` 模块在不改动 `src/kernel/` 和 `src/platform/` 的前提下，展示统一 `Orbit/` 存储的健康状态、容量预警、布局信息与记录集目录。

## 操作

- `store.status`（`store.held-records`、`store.capacity-limits`）：报告暂不可读记录（`aside`）、等待前序记录的因果缺口（`missing`）、同步受阻文件（`held`）、75% 提前预警的活动日志容量状态（并始终允许结束决策与解决评论）以及未就绪记录集。绝不泄露私密文件名或内容，个人仓库中也绝不提及团队、成员或维护者。
- `store.catalog`（`store.catalog`）：根据已声明的模块契约实时生成存储记录集目录。
- `store.layout`（`store.layout-status`、`store.collection-readiness`）：报告当前 `Orbit/` 统一存储布局、工作区模式、检测到的旧版目录以及各记录集就绪状态。
- `store.ensure-readme`（`store.readme`）：在 `Orbit/` 中生成双语说明笔记 `Orbit/README.md`，且不会覆盖已有文件。

## 界面

- 在“维护”设置页提供 `store.state` 入口，并打开仅由设计系统组件构成的 `store.diagnostics` 对话框。
