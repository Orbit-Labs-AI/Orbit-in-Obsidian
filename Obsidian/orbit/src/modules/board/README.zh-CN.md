# 模块 `board`

[English](README.md) | 简体中文

把模块 [`task`](../../contracts/task.ts) 的任务显示为今天、列表和分列，并可就地修改。[契约](../../contracts/board.ts)包含视图的结构、各项操作，以及移动被拒绝时的每一句说明。

## 功能

- 今天显示等你处理的、逾期的、接着做的、可以开始的和在等待的任务。这里不能筛选；搜索或点按某个人会转到列表。
- 列表按项目分组，显示层级、任务所属的路径，以及它在等什么。
- 分列每列显示一种状态，列底说明下面还有多少项。列后的线用来调整列宽：拖动它，或在列名上按 Shift 加方向键；双击这条线，两侧的列又平分位置。把线拖过一列，那一列就收成窄条。列宽保存在这台设备上。
- 涉及子任务的确认，确认的正是当时显示的内容。其间有子任务被改过，确认框会保持打开，写明哪些有变化，并重新询问。
- 已完成、已取消和已归档的任务在最后一行计数，点按即可显示。已归档的任务要先取回才能移动。
- “删除”排在菜单最后，与其他操作分开。确认时写明哪些未完成的子任务会一起删除、哪些子任务留下、什么在等它，以及写过的内容留在历史里。提示中可以撤销。
- 点按最后一行的已删除数量就能打开回收站：最近删除的在先，写明日期，团队里还写明是谁删除的。“恢复”会把同一次删除的子任务一起带回来。
- 上级任务已删除的任务归到剩下的最近一级，并写明原因。已删除的任务由 `task.deleted-places` 提供，看板自己不计算。
- 两台设备把同一个字段改得不同时，会在该行标出，在任务的弹窗里选择。

## 文件位置

| 文件 | 内容 |
| --- | --- |
| `rows/` | 分组、排序、筛选、计数和拖放，都是纯函数 |
| `tasks.ts` | 每条记录对应的条目，以及视图各字段从中读取什么 |
| `today.ts`、`moves.ts`、`looks.ts` | 今天的各个部分；移动背后的操作；保存的视图中哪些内容可以读取 |
| `view/` | 页面，其中 `trash.ts` 是回收站。所有绘制都来自 `src/ui`。 |

看板不判断权限：它询问 `stay.may` 并显示结果。

## 测试

```sh
node --test Obsidian/orbit/test/modules/board/board.test.ts Obsidian/orbit/test/modules/board/kernel.test.ts
node --test Obsidian/orbit/test/modules/board/page.test.ts
node Obsidian/orbit/test/modules/board/board.app.check.ts
node Obsidian/orbit/test/modules/board/trash.app.check.ts <存放截图的文件夹> [zh]
```

第二行需要 Chrome，最后两行需要 Obsidian 桌面版。
