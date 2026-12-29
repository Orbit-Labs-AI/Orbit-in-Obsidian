# 消息板

[English](README.md) | 简体中文

消息板保存你和你的 Agent 在笔记或条目之外写给对方的话，以及 Orbit 自己发布的工作区提醒（[契约](../../contracts/message.ts)）。消息只供阅读和回复，消息板上的任何操作都不会启动 Agent。已读和收起标记与收件箱共用 `inbox.marks`（通过 `markOf` 和 `readMarkState`），因此多台设备上的状态保持一致。

| 文件 | 作用 |
| --- | --- |
| `index.ts` | 注册模块操作（`message.create`、`message.create-from-orbit`、`message.withdraw`、`message.open`）、视图（`message.board`）和详情条目（`message.item`） |
| `write.ts` | 校验收件人、私密范围与关联条目，处理跨设备幂等发送（`sending`）、Orbit 事件去重（`matter`）以及撤回 |
| `board.ts` | 消息板视图：按天分组、默认折叠的“我写的”和“已收起”分组、筛选弹层、搜索（含已不在消息板上显示的历史消息）及键盘操作 |
| `item.ts` | 对接 `detail.items`，在通用详情弹窗中打开消息，展示完整 Markdown 正文、关联的笔记/任务/决策以及快捷操作 |
| `words.ts` | 双语文本、按天分组、Orbit 设备署名以及旧版记录 `asWritten` 的原样展示 |

列表中的按键：方向键移动，Enter 打开（并标为已读），E 收起或放回，U 切换已读和未读，/ 聚焦搜索。
