# 异地请求

[English](README.md) | 简体中文

> [!CAUTION]
> 这份开发指南由 Agent 编写，尚待人工审阅。

[异地请求模块](../../contracts/delivery.ts)沿用仓库现有的同步方式。指定的设备休眠时，别的设备不会接手。设备密钥只属于一个仓库。两台设备必须先在[身份模块](../../contracts/identity.ts)中相互确认。个人工作区的两台设备都必须是你的。

- 先预览 `delivery.send({ ask, until, to: { device, key } })`，本人点击时带上预览过的方案。只有与共享评论相符的请求才能发出。签名请求用编号和摘要指明评论，不附带评论或笔记的文字。接收方从共享记录还原问题。
- 在接收设备上，`delivery.allow({ key, agent, allow })` 决定是否允许这台可信设备请求 Agent 回答共享评论。加上 `request` 只决定这一次。未做决定时，请求会等到最晚开始时间。拒绝、撤回或许可失效会阻止运行或让它停止。[本地运行程序](../agent/README.zh-CN.md)以主人的 Agent 身份把回答写在原评论下方。
- `delivery.status({ request })` 返回每件事的设备和时间，以及拒绝的原因。已发出但没有回执的请求显示为 `unheard`。还没有收到开始或结束回执时，发送方或同一个人已确认的另一台设备可以调用 `delivery.stop({ request, to: { device, key } })`。撤回只是请求，不能证明从未运行。

设备在本地保留决定和已核对或批准的消息。仓库只传递带签名的记录。中断的请求不会重新开始。[测试](../../../test/modules/delivery/reach.test.ts)在独立的内核之间复制模拟记录，不使用网络或模型账号。
