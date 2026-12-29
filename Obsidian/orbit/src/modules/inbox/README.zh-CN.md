# 收件箱

[English](README.md) | 简体中文

收件箱在右侧边栏列出等使用者处理的事，处理后条目就会消失。这些事都不归它所有：每个模块通过扩展点 `inbox.waiting`（[契约](../../contracts/inbox.ts)）说明自己这里有什么在等；收件箱只保存哪些已读、已收起或已推迟。

| 文件 | 作用 |
| --- | --- |
| `entries.ts` | 询问每个来源，叠加标记，排序、搜索，并为下一个会改变列表的时刻设一个提醒 |
| `index.ts` | 操作 `inbox.list`、`inbox.count-waiting`、`inbox.update` 和 `inbox.open` |
| `page.ts` | 视图 |
| [`task/waiting.ts`](../task/waiting.ts)、[`comment/waiting.ts`](../comment/waiting.ts) | 任务和讨论中有什么在等 |

要让一个模块加入，就给出一个 `WaitingSource`。`read` 返回完整的列表，不写入任何内容。`round` 说明条目因什么而重新开始等待：标记只对一轮有效，所以即使条目已收起，新的回复也会让它以未读状态再次出现。`next` 是仅因时间推移就会改变列表的时刻。

列表中的按键：方向键移动，Enter 打开，R 回复，E 收起或放回，U 切换已读和未读，S 推迟，/ 搜索。
