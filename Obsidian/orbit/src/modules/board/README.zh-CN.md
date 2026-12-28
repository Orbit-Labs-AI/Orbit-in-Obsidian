# 模块 `board`

[English](README.md) | 简体中文

把模块 [`task`](../../contracts/task.ts) 的任务显示为今天、列表和分列，并可就地修改。[契约](../../contracts/board.ts)包含视图的结构、各项操作，以及移动被拒绝时的每一句说明。

## 功能

- 今天显示等你处理的、逾期的、接着做的、可以开始的和在等待的任务。这里不能筛选；搜索或点按某个人会转到列表。
- 列表按项目分组，显示层级、任务所属的路径，以及它在等什么。
- 分列每列显示一种状态，列底说明下面还有多少项。列后的线用来调整列宽：拖动它，或在列名上按 Shift 加方向键；双击这条线，两侧的列又平分位置。把线拖过一列，那一列就收成窄条。列宽保存在这台设备上。
- 涉及子任务的确认，确认的正是当时显示的内容。其间有子任务被改过，确认框会保持打开，写明哪些有变化，并重新询问。
- 已完成、已取消和已归档的任务在最后一行计数，点按即可显示。已归档的任务要先取回才能移动。
- 两台设备把同一个字段改得不同时，会在该行标出，在任务的弹窗里选择。
- 视图可以按名称保存，从标题处切换、重命名、存入修改并支持撤销、恢复原样或删除，也能通过复制的 `obsidian://orbit` 链接打开。在团队中，个人视图只保存在这台设备上（`board.own-views`），团队共享视图通过 `board.views` 同步，并可将其中一个设为团队首选；独自使用时界面不出现共享相关文案。
- `board.list` 返回任意可见视图的分组、条目和数量，并按调用者可见范围裁剪；`importDev23Views` 逐条迁移旧版已保存视图，单条损坏不会影响其余记录。视图请求尚未提供的能力（如画布布局或泳道）时会安全回退并在底部说明。

## 文件位置

| 文件 | 内容 |
| --- | --- |
| `rows/` | 分组、排序、筛选、计数和拖放，都是纯函数 |
| `tasks.ts` | 每条记录对应的条目，以及视图各字段从中读取什么 |
| `today.ts`、`moves.ts`、`looks.ts` | 今天的各个部分；移动背后的操作；保存的视图中哪些内容可以读取 |
| `views.ts`、`list.ts` | 已保存视图（个人与共享）、旧版视图迁移、视图链接和 `board.list` |
| `view/` | 页面。所有绘制都来自 `src/ui`。 |

看板不判断权限：它询问 `stay.may` 并显示结果。

## 测试

```sh
node --test Obsidian/orbit/test/modules/board/board.test.ts Obsidian/orbit/test/modules/board/kernel.test.ts Obsidian/orbit/test/modules/board/views.test.ts
node --test Obsidian/orbit/test/modules/board/page.test.ts Obsidian/orbit/test/modules/board/views.page.test.ts
node Obsidian/orbit/test/modules/board/board.app.check.ts
node Obsidian/orbit/test/modules/board/views.app.check.ts
```

第二行需要 Chrome，第三行需要 Obsidian 桌面版。
