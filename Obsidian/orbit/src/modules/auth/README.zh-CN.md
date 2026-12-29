# 模块 `auth`

[English](README.md) | 简体中文

保管这台设备上的模型账号，声明写在[契约](../../contracts/auth.ts)里。可填写 API 密钥的服务商有 Anthropic、OpenAI、Google、[DeepSeek](https://api-docs.deepseek.com/api/list-models.md)、[Kimi（Moonshot AI）](https://platform.moonshot.ai/docs/api/list-models)、[MiniMax](https://platform.minimax.io/docs/api-reference/models/anthropic/list-models)、[xAI](https://docs.x.ai/developers/rest-api-reference/inference.md)、[OpenRouter](https://openrouter.ai/docs/api-reference/api-keys/get-current-key)、[Groq](https://console.groq.com/docs/models.md) 和 [Mistral AI](https://docs.mistral.ai/api/endpoint/models)。链接指向各家服务商的 API 文档，查阅于 2026 年 12 月 29 日。已保存账号不代表密钥仍然可用。

[MiniMax](https://platform.minimax.io/docs/m-plan/faq) 允许在兼容的 AI 工具中使用 M Plan 密钥。请在 MiniMax 账号下填写。套餐使用额度和积分，不扣按量计费的余额。Orbit 按目录价格估算费用，无法显示剩余套餐额度。[Kimi Code](https://www.kimi.com/en/help/kimi-code/community-guidelines) 订阅仅限个人交互使用。Orbit 无法保证后台请求符合这一要求，因此不提供这种密钥的入口。请改用 Moonshot AI 的 API 密钥。以上两项政策均查阅于 2026 年 12 月 29 日。

## 它做什么

- 账号只属于在这台设备上添加它的成员（包含在此设备上认领团队身份时关联的原单人身份）。切换到其他成员后看不到原来的账号，也不能检查、使用、更换或移除它。能识别的 OAuth 令牌、刷新或会话令牌、浏览器 Cookie 和导出的 JSON 凭据都不能当作 API 密钥。
- 账号是这台设备上的一条记录：服务商、名字、状态、现在这个密钥的编号，以及服务商上次答复的时间。记录里没有密钥，没有它的片段，也没有由它算出的任何内容。
- 密钥通过服务 `secrets` 存进钥匙串。同一个仓库里的其他插件也能读取 Obsidian 的钥匙串，所以不要承诺只有 Orbit 能读到。手机和平板也要在本机填写密钥。密钥不会同步。手机和平板检查 Anthropic 密钥和发送消息时，均由密钥守卫添加浏览器直连所需的请求头，不由后台线程指定。没有安全密钥存储时，即使已连接的账号也不能发送请求。
- 只有服务商确认过，账号才是 `ready`。检查时请求模型列表（OpenRouter 则查询当前密钥的状态），不请求生成文字，最多等 20 秒。没有明确答复时，新密钥保持 `unchecked` 并附上原因；原本可用的密钥保留上次的答复。
- 换密钥时先增加 `revision` 再保存，所以即使没能存进去，对旧密钥的同意也全部失效。新的编号不小于当时的毫秒时间，所以即使旧的方案或旧的存储让账号重新出现，一个账号和它的 `revision` 也不会代表第二个密钥。
- 如果密钥在钥匙串里被直接换掉，或者属于更早的时候或别的账号，就不会使用，账号会要求重新填写。
- 移除的账号马上停用。钥匙串删掉密钥之后，这一行才消失；在那之前会写明情况，下次点按或启动时再试。
- 由哪个账号付费是 `model.choose-account` 的事，这个模块从不替人选择。

## 使用程序自己的登录

`auth.list-ways` 分别列出 API 密钥、自有服务、已安装的程序和受限的登录方式。程序状态只取自 [Agent 模块](../agent/README.zh-CN.md)。查看列表不会启动程序。检查所选 Pi 订阅时，只向 Pi 询问本机登录状态，不读取凭据。其他程序只检查是否安装。选择程序时会说明问题发往哪里、用量计入哪个账号。同意后，提问时点名这个程序即可。手机和平板不在本机运行它。

Orbit 不会导入程序的登录信息，也不会在程序出错时改用付费 API 密钥。程序如果报告尚未登录，请先在该程序中登录，再次提问。Orbit 还不能通过某个程序提问时，不提供操作按钮。

## 填写密钥

密钥从不作为操作的输入。窗口把它交给扩展点 `auth.key-entry`：

```ts
const { account, state, blocked } = await entry.connect({ provider, label, key }, { caller: stay, press: screen.pressed(event) });
```

调用被拒绝，说明什么都没有建立。只要有返回，账号就已经存在，`blocked` 说明它有什么问题。`replace({ account, key }, …)` 为账号换一个密钥。每次调用都需要本人单独点按一次。换选服务商时请清空输入框。明显属于别家服务商的密钥，在发送任何内容之前就会被拒绝。

只有 [dialogs.ts](dialogs.ts) 里的 `auth.connect` 和 `auth.new-key` 两个弹窗接收密钥。密钥只在打开的弹窗的一个输入框里。除 `not-kept` 以外，每次得到回答后都会清空；改选服务商或关闭弹窗时也会清空。弹窗只显示 Orbit 自己写的句子；遇到不明的错误，上报时不带原文。`auth.rename` 和 `auth.remove` 不接触密钥。

弹窗只问服务商和密钥。粘贴的密钥能看出是哪一家时，服务商会自动选好。账号先用服务商的名字，已被占用时加上编号，之后可以改名。服务商接受密钥后，信号 `auth.connected` 发出通知，由 `model` 接着问下一件事。

填写新密钥以后的检查以填写者本人的名义进行。这时关掉弹窗，检查也会继续。

## 用密钥发送

只有模块 `model` 能通过它对 `auth.key-users` 的贡献拿到 `Keys`。`use({ account, revision, address }, send, signal)` 带着登录用的请求头调用 `send`。账号、密钥或状态有变化，或者地址不在服务商自己的主机上，都会被拒绝。`send` 得到的信号在账号变化时立即结束，所以请在 `send` 里读完整个回应。

## 测试

```sh
node --test Obsidian/orbit/test/modules/auth/auth.test.ts
node Obsidian/orbit/test/modules/auth/keychain.app.check.ts
```

第二条需要 Obsidian 桌面版。它在隔离的仓库里，用替身代替系统的钥匙串，连接账号、重启、在磁盘上查找密钥，再移除账号。

[`test/kit/accounts.ts`](../../../test/kit/accounts.ts) 用示例密钥代替各家服务商：在测试里作为 `createFakeNet` 的回应，或者作为这台机器上的服务器（`serve`），由 `routeToStandIn` 把隔离的 Obsidian 引过去。没有任何测试会连接真正的服务商。
