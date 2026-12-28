# 提及

[English](README.md) | 简体中文

把 @ 变成 Agent 或笔记，并把请求交给 `agent` 模块。类型和每种拒绝的说明都在[契约](../../contracts/mention.ts)中。

**名字本身从不发出请求。** 只有从列表中选用、并且仍在文中的条目才会被请求，而且只在发送时。发送按钮上方的那一行与发送本身使用同一个 `recipients()`，两者不会不一致。

| 文件 | 作用 |
| --- | --- |
| `list.ts`、`notes.ts` | 输入 @ 时打开的列表：先是我的 Agent，再是笔记及其标题。笔记名保存在内存中，随仓库更新 |
| `strip.ts` | 发送按钮上方的那一行：会请求谁、用哪个模型，谁只是被提到，哪个名字已失效 |
| `names.ts` | 读取和写出文中的名字 |
| `ask.ts`、`sendings.ts`、`intent.ts` | 整个插件唯一的请求入口、它在本机保存的内容，以及何时需要确认 |
| `question.ts` | 别人的 Agent 收到内容之前的确认 |
| `index.ts`、`module.ts` | 把以上部分与窗口、Agent 和文件连接起来 |

## 从其他输入框发出请求

从 `mention.asking` 取得请求入口并调用 `send()`。`leave()` 写入文字，`source` 是这段文字将得到的编号，`press` 是本人的点击或按键。请传入 `signal`，这样窗口关闭后就会释放这次发送。评论窗口的做法见 [sending.ts](../comment/window/sending.ts)。

`agent.drivers` 上恰好有一个对应的驱动时，才能请求这个 Agent。在此之前可以写下它的名字，发送就只是发送。
