# 模块 `board`

[English](README.md) | 简体中文

把模块 [`task`](../../contracts/task.ts) 的任务显示为今天、列表、表格和分列，并可就地修改。[契约](../../contracts/board.ts)包含视图的结构、各项操作，以及移动被拒绝时的每一句说明。

## 功能

- 今天显示等你处理的、逾期的、接着做的、可以开始的和在等待的任务。这里不能筛选；搜索或点按某个人会转到列表。
- 列表按项目分组，显示层级、任务所属的路径，以及它在等什么。
- 表格以等高行显示，每个选中的字段为一列。拖动表头之间的分隔线或按 Shift 加方向键可调列宽，双击自适应内容，拖动表头或按 Alt 加方向键可调列序，点击表头排序。标题始终固定在左侧，聚焦时显示完整标题；宽度低于 510 px 时自动切换为列表。
- “显示”面板选择字段及顺序、分组、排序、子任务缩进以及是否显示已完成、已取消和已归档任务，同时作用于列表、表格和分列。
- 分列每列显示一个分组（默认按状态），列底说明下面还有多少项。列后的线用来调整列宽：拖动它，或在列名上按 Shift 加方向键；双击这条线，两侧的列又平分位置。把线拖过一列，那一列就收成窄条。列宽保存在这台设备上。
- 涉及子任务的确认，确认的正是当时显示的内容。其间有子任务被改过，确认框会保持打开，写明哪些有变化，并重新询问。
- 已完成、已取消和已归档的任务在最后一行计数，点按即可显示。已归档的任务要先取回才能移动。
- “删除”排在菜单最后，与其他操作分开。确认时写明哪些未完成的子任务会一起删除、哪些子任务留下、什么在等它，以及写过的内容留在历史里。留下的子任务下面，什么都不会删除。每个步骤的确认都以打开时显示的内容为准：期间有变化时，会写明变化并重新询问。提示中可以撤销。
- 点按最后一行的已删除数量就能打开回收站：最近删除的在先，写明日期，团队里还写明是谁删除的。“恢复”会把和它一起删除的子任务一起带回来，中间子任务仍保留时也不例外；不能一起恢复的会在恢复前和提示里写明。先显示最近的 200 项，可以继续显示更早的，最多 5,000 项；一起删除的上下级任务不会分开。
- 上级任务已删除的任务归到剩下的最近一级，并写明原因。已删除的任务由 `task.deleted-places` 提供，看板自己不计算。
- 两台设备把同一个字段改得不同时，会在该行标出，在任务的弹窗里选择。
- 视图可以按名称保存，从标题处切换、重命名、存入修改并支持撤销、恢复原样或删除，也能通过复制的 `obsidian://orbit` 链接打开。在团队中，个人视图只保存在这台设备上（`board.own-views`），团队共享视图通过 `board.views` 同步，并可将其中一个设为团队首选；独自使用时界面不出现共享相关文案。
- `board.list` 返回任意可见视图的分组、条目和数量，并按调用者可见范围裁剪；`importDev23Views` 逐条迁移旧版已保存视图，单条损坏不会影响其余记录。视图请求尚未提供的能力（如画布布局或泳道）时会安全回退并在底部说明。

## 文件位置

| 文件 | 内容 |
| --- | --- |
| `rows/` | 分组、排序、筛选、计数和拖放，都是纯函数 |
| `tasks.ts` | 每条记录对应的条目，以及视图各字段从中读取什么 |
| `today.ts`、`moves.ts`、`looks.ts` | 今天的各个部分；移动背后的操作；保存的视图中哪些内容可以读取 |
| `views.ts`、`list.ts` | 已保存视图（个人与共享）和 `board.list` |
| `view/` | 页面，其中 `views` 是已保存视图，`table` 和 `display` 是表格及其字段，`trash` 是回收站。所有绘制都来自 `src/ui`。 |

看板不判断权限：它询问 `stay.may` 并显示结果。

## 测试

```sh
node --test Obsidian/orbit/test/modules/board/board.test.ts Obsidian/orbit/test/modules/board/kernel.test.ts Obsidian/orbit/test/modules/board/views.test.ts
node --test Obsidian/orbit/test/modules/board/page.test.ts Obsidian/orbit/test/modules/board/views.page.test.ts
node Obsidian/orbit/test/modules/board/board.app.check.ts
node Obsidian/orbit/test/modules/board/views.app.check.ts
node Obsidian/orbit/test/modules/board/trash.app.check.ts <folder for pictures> [zh]
```

第二行需要 Chrome，最后三行需要 Obsidian 桌面版。
