# 模块 `model`

[English](README.md) | 简体中文

规定这台设备上由哪个模型回答、用哪个账号、限额是多少，也是请求到达模型的唯一途径。契约见 [model.ts](../../contracts/model.ts) 和 [door.ts](../../contracts/door.ts)。

## 条件

`model.status` 算出条件：模型、思考档位、账号、地址、价格和限额；不能发送时给出原因。`seal` 代表全部条件。本人的同意（`model.create-consent`）只对一个接收方、账号、密钥、模型和价格有效。

## 发送入口

扩展点 `model.door` 把 `ModelDoor` 交给其他模块。它不是操作，所以任何工具都不能调用。

```ts
const terms = await door.terms({ model, level }, signal);
const answer = await door.open({ request, model, level, seal: terms.seal, signal, reply: message => worker.post(message) });
worker.post({ kind: "submit", route: answer.route, … });
answer.take(event);
await answer.close();
```

- `take` 接收工作线程关于各次交换的消息：`send`、`read`、`used` 和 `abort`。工作线程从不指定地址、账号或密钥。
- 每次发送前都会重新核对条件，同时记下这次请求最多可能花多少。密钥在这一刻才从 `auth.key-users` 取得。收回同意或更改账号会中断正在接收的回答。
- 只有 [transport.ts](transport.ts) 列出的请求种类和组成部分可以发出。不跟随重定向。
- 工作线程里未读的内容最多 64 KiB。
- 拒绝以 `no` 表示，原因取自 `HostRefusalReason`，从不转述服务商写的内容。

工作线程还不支持的服务商会以 `unsupported-provider` 拒绝，`terms` 也是如此。目前只有 Google 的 API 密钥可用。增加一家服务商，需要在 `SUPPORTED_WORKER_ROUTES` 和 `formats` 里各加一项。

## 用量

每次请求在 `model.exchanges` 里占一行，只存在这台设备上。预留时按最高价格和最大长度写入并带上本次会话的 `pending` 标记，在 `net.open` 发送前一刻清除该标记，之后按服务商的计数更正。收到 Orbit 的 `leaving` 通知时，发送入口不再发出新请求，等待进行中的写入完成，并在 `leaving` 时限内把未发出的预留归零。启动或重新开启模块时，仍带有其他会话 `pending` 标记的行立即不计入本月用量并由清理任务归零；没有 `pending` 标记的行（已标记即将发出、已发出或旧版本写入的行）保持预留，直到收到完整计数。请求没有发出或被拒绝时记为零。发出后中断或停下的回答，以及没有完整计数的回答，保持最高值。每月上限和一次回答的上限都是对这些行求和，所以重启不会丢失。预留要逐个进行，因为两个同时进行时会看到同样的余额。

## 测试

`test/modules/model/door.test.ts` 用真实的 `auth` 模块测试发送入口，其中一项还使用真实的工作线程。服务商由 `test/kit/accounts.ts` 里的 `StandInProviders` 扮演：`await providers.next()` 给出等待中的请求，`say`、`think`、`call`、`end` 和 `cut` 演出它的回答。`serve()` 在本机地址上打开同一个服务商，供隔离的 Obsidian 走查使用。
