# 收件箱

[English](README.md) | 简体中文

收件箱在右侧边栏列出等使用者处理的事，处理后条目就会消失。这些事都不归它所有：每个模块通过扩展点 `inbox.waiting`（[契约](../../contracts/inbox.ts)）说明自己这里有什么在等；收件箱只保存哪些已读、已收起或已推迟，并在本机保留一份缓存视图用于打开时立即显示。

| 文件 | 作用 |
| --- | --- |
| `entries.ts` | 询问每个来源，叠加标记，按截止日期与等待时长排成单一列表，搜索，管理本机缓存与离开前落盘，并为下一个会改变列表的时刻设一个提醒 |
| `index.ts` | 操作 `inbox.list`、`inbox.count-waiting`、`inbox.count-panels`、`inbox.update`、`inbox.save-snapshot`、`inbox.ring` 和 `inbox.open`（附带命令、侧栏图标和 `inbox.link`） |
| `mentions.ts` | 在**更多**里筛选按笔记排列的提及和待决事项，团队还可排除通知所有人的条目。转换失败的原因保留在对应轮次上，直到手动忽略。打开提及不会标为已读 |
| `marks.ts` | 根据来源的私密性，把当前可见轮次的已读与收起标记写入相应日志 |
| `old.ts` | 在本人确认执行 `inbox.take-over` 后，将旧版快照和投递记录与当前提醒匹配 |
| `page.ts` | 单一列表视图：每行以一个词标明类型，支持行内设置截止日期、缓存先行渲染与离开前冲刷待保存写入 |
| [`task/waiting.ts`](../task/waiting.ts)、[`comment/waiting.ts`](../comment/waiting.ts) | 任务（含 `deadline` 与感知实质编辑的轮次）和讨论中有什么在等 |

进度动态来自 `inbox.progress`。收起一条动态后，它会出现在**已收起**中，该页签的计数也会增加。放回后，它会回到**进度**，不会改变待处理和未读计数。

`inbox.update` 会对照调用者可见的来源核对每条记录的 `entry` 和 `round`。私密条目和共享条目要分开调用。即使省略 `private` 或传入 `false`，私密标记也不会写入共享日志。批量修改已读状态时会跳过轮次已变化的条目；如果没有一条仍然匹配，请刷新列表。

导入时只用 `s:` 快照识别提醒，不据此判断是否已收起。只有仍然有效的 `a:` 或 `as:` 标记才表示提醒已收起。导入时调用 `inbox.update` 并传入 `ifUnmarked`，以免重试时覆盖新标记。共享和私密标记都写入成功后，才会返回导入结果。

要让一个模块加入，就给出一个 `WaitingSource`。`read` 返回完整的列表，不写入任何内容，每条都标明 `private`。`round` 说明条目因什么而重新开始等待：标记只对一轮有效，所以新的回复或任务标题、说明、截止日期的修改都会让它以未读状态再次出现，而仅调整排序不会。`next` 是仅因时间推移就会改变列表的时刻。`countForBoard` 与 `inbox.count-panels` 和看板共用同一套分类计数规则（`task`、`decision`、含 `revise` 的 `review`、`mentions`、`discussions`、`notices`）。

列表中的按键：方向键移动，Enter 打开，R 回复，D 设置或修改截止日期，E 收起或放回，U 切换已读和未读，S 推迟，/ 搜索。
