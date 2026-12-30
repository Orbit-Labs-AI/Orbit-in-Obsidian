# 模块 `graph`

[English](README.md) | 简体中文

为所有视图和 Agent 提供同一份任务关联、可开始状态、决定性链路与矛盾读数，并在看板中提供单目标依赖图布局。[契约](../../contracts/graph.ts)定义了读取操作、看板布局贡献（`graph.map`）、命令（`graph.open`）、矛盾说明、推荐理由和技能指引。

## 功能

- `graph.old` 读取团队版和个人版的白板文件。每张卡片以各设备上最后一次移动的位置为准。原文件保留在原处。

- `graph.map` 与 `graph.open` 在看板上一次展示通向一个终点的路，左侧为现在可做的任务，右侧为终点：通向同一终点的线并成一条，只在源头分开，两列之间最多三条车道，指向一条线会抬起它的整条路径；折叠的步骤写明藏着多少步并说出前两项的名字，按下即可展开；终点卡片上方的“终点”标题按截止日期优先列出其他终点；支持进入父任务与返回，按 `entries.place` 在本机记住当前终点、返回路径与选中项；选中卡片后在旁栏或底部展开说明（等待项、源头、直接等待/立刻放开/最终影响三项计数、父任务自身与子任务的独立等待项、终点与父任务日期对比、矛盾与一键解除动作）；支持键盘沿因果移动，并在窄宽下自动切换为 `stepRows` 逐行步骤。
- `graph.explain` 说明某项任务是否可开始、处于第几步、在等什么以及根源在哪、直接等它的任务（`dependents`）、完成后立即放开的任务（`frees`）、最终影响的未完成任务数（`affects`）、通向哪些终点、是否位于决定性链上，以及它涉及的矛盾。
- `graph.list-next` 列出“现在”这一列的任务（进行中、待验收与可开始，且没有未完成子任务或等待项），按紧迫程度、决定性链路、放开数量与推进状态排序，并附理由和放开数量。待验收任务只能由人验收。
- `graph.list-steps` 给出通向某终点（或整个项目、工作区）的最长未完成链；每一步都有预计用时则按工作日计数，否则按步数计数。当较晚的开始日期决定完成时间时，由 `held` 指明。当链路跨进没有节假日表的年份（2028 年起）时，只按周一至周五估算，`lacks` 包含 `holidays`，且不把任何日历日期说成确定。
- `graph.check` 报告互相等待的循环、日期前后颠倒、缺失/已删除/已取消的前置、缺失父任务、已结束但仍有未完成子任务的父任务、重复记录和损坏记录，并在去掉某条关系即可解决时给出确定性的 `cut` 关系。
- 所有操作都遵守可见性边界：调用者看不到的任务或项目绝不出现，连编号也不出现，并在适用处标记 `partial`。个人工作区中不提及他人。

## 文件位置

| 文件 | 职责 |
| --- | --- |
| `index.ts` | 模块入口，基于共享 `taskReading` 实现 `graph.explain`、`graph.list-next`、`graph.list-steps`、`graph.check` 与 `graph.map` 看板布局 |
| `answers.ts` | 基于 `Read`（`TaskIndex`）的纯查询函数，供操作与视图共用 |
| `says.ts` | 将读数中的 `Issue` 转为契约 `Fault`、确定性循环切口与双语句子 |
| `ties.ts` | 关联校验、循环拒绝说明与 `task.update` / `task.move` 写入动作 |
| `seat.ts` | 依赖图布局共用的 `Read` 与看板 `LayoutSeat` 类型 |
| `map/prepare.ts` | 按 `GraphRead` 缓存的结构索引、路径收集、关键链构建与工作日计算 |
| `map/place.ts` | 纯网格行排布与交叉最小化求解器（`placeRows`） |
| `map/arrange.ts` | 基于 `Prepared` 与 `placeRows` 的纯排布函数 `goalsOf`、`arrangeMap` 与 `faultsOf` |
| `map/open.ts` | 本机持久化的终点、父任务路径、选中项状态与无关联任务计数 |
| `map/sentence.ts` | 无关联任务或仅有循环时的空状态说明 |
| `map/explain.ts` | 选中任务的纯查询 `describeTask` 与说明组件 `TaskExplanation` |
| `map/view.ts` | `mountMap` 将 `arrangeMap`、`dependencyGraph`、`stepRows` 与 `TaskExplanation` 接入看板 |

## 测试

```sh
node --test Obsidian/orbit/test/modules/graph/answers.test.ts Obsidian/orbit/test/modules/graph/arrange.test.ts Obsidian/orbit/test/modules/graph/ties.test.ts Obsidian/orbit/test/modules/graph/view.test.ts
node Obsidian/orbit/test/modules/graph/graph.app.check.ts
```
