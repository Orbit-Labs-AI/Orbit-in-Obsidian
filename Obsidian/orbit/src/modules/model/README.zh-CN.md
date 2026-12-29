# 模块 `model`

[English](README.md) | 简体中文

规定这台设备上由哪个模型回答、用哪个账号、限额是多少，也是请求到达模型的唯一途径。契约见 [model.ts](../../contracts/model.ts) 和 [door.ts](../../contracts/door.ts)。

## 条件

`model.status` 算出条件：模型、思考档位、账号、地址、价格和限额；不能发送时给出原因。`seal` 代表全部条件。本人的同意（`model.create-consent`）只属于一个账号、`revision`、模型、地址、价格和所读说明的原文。只有其中一项变了，或者执行 `model.delete-consent`，同意才会结束；结束之后，没有什么能让它恢复。

这样做的依据，是向接入点 `model.supplies` 提供账号的一方作出的承诺：一个账号和它的 `revision` 合在一起，永远只代表一个密钥。因此，账号列表一时为空不算移除：这时什么也不发送，同意仍然保留。

## 发送入口

扩展点 `model.door` 把 `ModelDoor` 交给其他模块。它不是操作，所以任何工具都不能调用。

```ts
const terms = await door.terms({ model, level }, signal);
const answer = await door.open({ request, model, level, seal: terms.seal, signal, reply: message => worker.post(message) });
worker.post({ kind: "submit", route: answer.route, … });
answer.take(event, last);
await answer.close();
```

- `take` 接收工作线程关于各次交换的消息：`send`、`read`、`used` 和 `abort`。工作线程从不指定地址、账号或密钥。
- 每次发送前都会核对条件，同时记下这次请求最多可能花多少，并在发出前的最后一刻再核对一次。密钥在这一刻才从 `auth.key-users` 取得。收回同意或更改账号会中断正在接收的回答。
- `send` 必须带有 `last` 才能发出。发送入口取得密钥、完成两次写入之后，才向 `last` 要正文。得到的是一个函数，`net.open` 只在有空余名额、不再需要等待任何事情时才调用它。
- 最后的决定就在这一刻作出，只看存储此刻的内容，从不依据通知，因为通知可能来得太晚。同意、密钥与确认时一致的账号、已封存的条件和每月上限必须仍然成立，其中不计这次请求为自己预留的部分。然后由这个函数给出正文。返回 `null` 表示内容刚刚有变化，发送入口会再向 `last` 要一次，最多 20 次。如果 `last` 或这个函数抛出错误，正文的字节数超过预留费用时所依据的 `event.bytes`，或者它是另一种请求，就不发送任何内容，并退回预留。回答绝不会长于为它预留的长度。发送入口从不知道正文依据了什么。
- 只有 [transport.ts](transport.ts) 列出的请求种类和组成部分可以发出。不跟随重定向。
- 工作线程里未读的内容最多 64 KiB。
- 拒绝以 `no` 表示，原因取自 `HostRefusalReason`，从不转述服务商写的内容。

这个版本能不能向某个模型发送，只由 `selection` 根据 `SUPPORTED_WORKER_ROUTES` 判断。所以 `model.status`、`model.list` 和发送入口都会给出 `unsupported-provider`，而且在请人选择账号或同意之前就给出。增加一家服务商，需要在那里和 `formats` 里各加一项。

在 Google，思考的预算会减到这次回答剩余的长度以内，并为正文留出 1,024 个 Token。开着思考时，低于 1,536 个 Token 的上限在发送之前就会被拒绝。

## 用量

每次请求在 `model.exchanges` 里占一行，只存在这台设备上。预留时按最高价格和最大长度写入并带上本次会话的 `pending` 标记，在要正文之前清除该标记，之后按服务商的计数更正。收到 Orbit 的 `leaving` 通知时，发送入口不再发出新请求，等待进行中的写入完成，并在 `leaving` 时限内把未发出的预留归零。启动或重新开启模块时，仍带有其他会话 `pending` 标记的行立即不计入本月用量并由清理任务归零；没有 `pending` 标记的行（已标记即将发出、已发出或旧版本写入的行）保持预留，直到收到完整计数。请求没有发出或被拒绝时记为零。发出后中断或停下的回答，以及没有完整计数的回答，保持最高值。每月上限和一次回答的上限都是对这些行求和，所以重启不会丢失。预留要逐个进行，因为两个同时进行时会看到同样的余额。

## 测试

`test/modules/model/door.test.ts` 用真实的 `auth` 模块测试发送入口，其中一项还使用真实的工作线程。服务商由 `test/kit/accounts.ts` 里的 `StandInProviders` 扮演：`await providers.next()` 给出等待中的请求，`say`、`think`、`call`、`end` 和 `cut` 演出它的回答。`serve()` 在本机地址上打开同一个服务商，供隔离的 Obsidian 走查使用。
