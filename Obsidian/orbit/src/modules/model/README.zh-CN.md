# 模块 `model`

[English](README.md) | 简体中文

规定这台设备上由哪个模型回答、用哪个账号、限额是多少，也是请求到达模型的唯一途径。契约见 [model.ts](../../contracts/model.ts) 和 [door.ts](../../contracts/door.ts)。

## 条件

每位成员在这台设备上各自维护独立的模型选择、付费账号、发送同意、用量记录和本地模型服务（包含在此设备上认领团队身份时关联的原单人身份所建记录）。切换到其他成员后这些记录都会隐藏，也不能查看、修改或撤销，即使本地模型服务不需要密钥。

`model.status` 算出条件：模型、思考档位、账号、地址、价格和限额；不能发送时给出原因。`seal` 代表全部条件。本人的同意（`model.create-consent`）只属于一个账号、`revision`、模型、地址、价格和所读说明的原文。其中一项变了，或执行 `model.delete-consent`，授权就会失效。更换或停用搜索模型也会撤销该用途的授权；恢复原来的选择不会恢复授权。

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
- 只有 [routes.ts](../../shared/model/routes.ts) 列出的请求种类和组成部分可以发出。不跟随重定向。
- 工作线程里未读的内容最多 64 KiB。
- 拒绝以 `no` 表示，原因取自 `HostRefusalReason`，从不转述服务商写的内容。

这个版本能不能向某个模型发送，只由 `selection` 根据 [routes.ts](../../shared/model/routes.ts) 里的服务商判断。所以 `model.status`、`model.list` 和发送入口都会给出 `unsupported-provider`，而且在请人选择账号或同意之前就给出。增加一家服务商，需要在那里加一项（发送入口和工作线程都读它），并在 [providers.ts](../../workers/alphaino/providers.ts) 里加一项，说明 Pi 怎样向它提问。

使用 [OpenRouter](https://openrouter.ai/docs/guides/routing/provider-selection) 时，工作线程只请求一个模型，要求接收方支持本次请求的参数，并关闭失败后改用其他服务商的功能。首家接收方仍由 OpenRouter 选择，发送前的说明会写清这一点。构建时从锁定版本的 Pi 目录中选取五个指定的对话模型，不发送自动路由模型或备选模型列表。路由指南查阅于 2026 年 12 月 29 日。

在 Google，思考的预算会减到这次回答剩余的长度以内，并为正文留出 1,024 个 Token。开着思考时，低于 1,536 个 Token 的上限在发送之前就会被拒绝。

## 用量

每次请求在 `model.exchanges` 里占一行，只存在这台设备上。预留时按最高价格和最大长度写入并带上本次会话的 `pending` 标记，在要正文之前清除该标记，之后按服务商的计数更正。收到 Orbit 的 `leaving` 通知时，发送入口不再发出新请求，等待进行中的写入完成，并在 `leaving` 时限内把未发出的预留归零。启动或重新开启模块时，仍带有其他会话 `pending` 标记的行立即不计入本月用量并由清理任务归零；没有 `pending` 标记的行（已标记即将发出、已发出或旧版本写入的行）保持预留，直到收到完整计数。请求没有发出或被拒绝时记为零。发出后中断或停下的回答，以及没有完整计数的回答，保持最高值。每月上限和一次回答的上限都是对这些行求和，所以重启不会丢失。预留要逐个进行，因为两个同时进行时会看到同样的余额。

Orbit 不把价格未知的费用计入估算。每月估算金额达到限额后，所有托管模型都会停止接收请求，包括价格未知的模型。自己的模型服务不受此限。

## 自己的模型服务与搜索模型

在电脑上，本人可以添加自己的模型服务（`model.servers`、`model.create-server`、`model.update-server`、`model.delete-server`、`model.check-server`），如 Ollama、LM Studio、vLLM 或 llama.cpp。本机或私有网络地址可以使用 `http`，互联网地址必须使用 `https`（[address.ts](address.ts)）。不需要密钥的服务使用自己的无密钥账号（`method: "none"`）；需要密钥的服务在 `auth` 中将密钥绑定到该服务地址。自己的模型服务通过 `auth.other-ways` 进入 `auth.list-ways`。由于 Orbit 不知道它们的价格，每月费用上限不覆盖它们，同意说明也会写明这一点。

`model.check-server` 需要本人直接点按，只查询 `/models`。预览和 Agent 调用都不能连接该服务。只有模型模块能通过 `model.record-server-check` 保存结果，服务变更后会丢弃过期结果。读取密钥前，Orbit 会核对调用者、设备和服务记录的归属。每次发送前，宿主都会通过 `model.status` 查询当前授权，核对模型、账号、用途和完整目标地址。变更服务或密钥后，即使恢复原地址，旧授权也会失效。撤回授权会停止正在传输的内容。取消检查会保留上次检查结果。无密钥的服务不会放行其他网络请求。

对于 `work: "vectors"`，[local.ts](local.ts) 在电脑上默认提供 EmbeddingGemma 2：使用已有的 llama.cpp（`llama-server`，其次 `llama-embedding`），没有时随模型下载 [llama-builds.ts](../../platform/desktop/llama-builds.ts) 中的官方构建（地址和 SHA-256 固定，MIT，不自行更新）。无法安全使用缓存时，`model.local-info` 会返回 `storageBlocked`；这台设备上还有其他成员仍在使用该模型时，会返回 `usedByOthers`。它只清理 Orbit 遗留的下载文件，不会删除正在下载的文件。停止后会等未完成的文件清理完毕再重试。模型文件缺失或本机运行程序出错时，索引会暂停，不会把未处理的段落计为就绪。使用 `model.manage-local` 时，需要本人点按才能查看 [ggml-org 的 GGUF 元数据](https://huggingface.co/ggml-org/embeddinggemma-2-GGUF)，再次点按才能按该版本、大小和 SHA-256 安装；移除也需要确认。其他成员仍在使用该模型时，移除只清除操作者自己的选择，文件留给其他成员；最后一位使用者移除时才删除文件。按下之前的操作文字会说明是这两种情况中的哪一种。Orbit 只接受采用 [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0) 许可的 Q8 文本模型：`embeddinggemma-2-Q8_0.gguf` 的版本 `6ea3e3a309d12a4779cfda98b8c19800d2d5da71`、字节数和 SHA-256 固定在 [gemma.ts](../../platform/desktop/gemma.ts) 中，元数据若给出其他版本、大小或哈希会直接拒绝。它先检查空间、按固定哈希验证暂存文件、用两段合成文字试运行，再把文件保存到库外。下载的构建只有在压缩包 SHA-256 通过后才写入暂存目录，标记 `.orbit-checked` 后替换同名旧目录；没有该标记的目录绝不运行。安装包不含权重。本地推理通过 `model.vectors` 复用搜索前缀和来源检查，不涉及账号和网络请求；只有在成员启用本机模型之后又选择并同意排序模型时，才会用到排序模型。服务在 `127.0.0.1` 上监听由子进程自行选定的端口 `0`（只从子进程标准错误的 `srv  server_on_li: listening on` 行读取，启动限时 60 s），从 `LLAMA_API_KEY` 读取密钥，并在停用本机搜索、改选其他模型、移除模型或 Orbit 关闭时停止；移除本地模型时也会删除已下载的构建。它的 pid、启动时间、工作目录、进程组和属主会记录在仓库之外；若 Obsidian 被强制终止，Orbit 下次启动桌面进程服务时，只有在确认属主已退出且上述各项记录仍完全吻合时才结束遗留的服务。

电脑上的搜索模型分为两类：[向量模型](vectors.ts)负责按语义查找，[排序模型](rank.ts)负责调整结果顺序。两者分别选择，按账号和用途单独授权。选择并同意之前不会发送内容。切换付费账号会停止正在进行的模型检索。你可以使用自己的模型服务（`/embeddings`、`/rerank` 或 `/systemone`）。连接 Google API 账号后，也可以分别选用 Gemini Embedding 2 和 Gemini Decision 1。向量模型接收允许检索的段落和查询内容，排序模型接收查询和最多 20 条候选摘要。使用免费额度时，Google 可能使用输入内容改进产品。远程检索不发送私密或排除在外的段落。

两种方式都经过[模型服务](once.ts)，在发送前再次核对授权和调用方的 `leaves()` 条件。使用 Google 时，Orbit 先从每月限额中预留预计输入费用，再按返回的用量和[标准文本价格](https://ai.google.dev/gemini-api/docs/pricing)估算开销。价格核对日期为 2026 年 12 月 29 日，实际费用以服务商账单为准。

## “Agent”设置页

设置页上方的部件 `model.accounts`（[page.ts](page.ts)）由五个回答写成：`model.status`、`model.list`、`model.list-accounts`、`model.list-usage` 和 `auth.list-accounts`。最上面是状态：Agent 能否回答；不能时，说明唯一的原因并给出办法。下面各占一行的是模型、思考档位、付费账号、内容接收方和本月用量，每行都有说明；再下面是账号。移除使用中的账号以后，它按名字列出同一家服务商的其他账号，但不替人选择。

在电脑上，账号下方列出当前用户自己的模型服务。`model.server` 弹窗用于保存地址或确认移除。只有点**检查**才会执行 `model.check-server`。即使没有云端账号，也可以选择无需密钥的服务提供的模型。连接账号时，服务商列表根据服务商 ID 识别需要密钥的服务，并显示 `auth.other-ways` 提供的地址。

弹窗有 `model.pick`、`model.terms` 和 `model.month`（[dialogs.ts](dialogs.ts)）。`model.terms` 先取得 `model.create-consent` 的方案（试运行），再随本人的点击交回它的 `seal`。同意时会留下所读的内容。其中有变化时，`model.status` 说明是哪一部分变了，弹窗在新的说明下面给出上次的原文。

连接、选择和同意连成一条路（[next.ts](next.ts)）：收到 `auth.connected` 后打开模型列表，并预先选中本人所用服务商的常用模型；选好后接着显示说明。别处发现还不能回答时，发出信号 `model.setting-up`，就在原处问还缺的那一件事。只有一个账号可以付费时，选模型也就选了它；但只在它的说明还没有同意过时才这样，因为说明会在发送之前写明由它付费。

`model.list-usage` 按模型和账号统计。没有完整用量的请求按最高估算计入（`atMost`）。如果服务商用 402 或 429 拒绝了某个账号最近的一次提问，`model.list-accounts` 会给出 `usedUp`，直到再发出一次。页面和密钥检查都看不到还剩多少余额。

Agent 可以选择模型，或停止用某个账号发送。`model.choose` 返回的 `back` 可作为输入恢复上次选择，包括未选择的状态。只有本人能选择付费账号或同意发送。撤回同意后，Agent 不能通过撤销来恢复同意，必须由本人重新查看条件并同意。

手机和平板支持关键词搜索，不支持搜索模型。要使用回答模型，也在这一页填写 [API 密钥](../auth/README.zh-CN.md)，选择模型和付费账号，看清接收方后再同意发送。每月费用估算和上限只算这台设备，回答长度按个人设置。后台线程只通过网络请求模型，不调用外部程序。通过其他程序登录需要电脑。新增服务商仅用模拟数据流做了测试，未验证实际账号的访问权限、在线服务是否可用或 WebView 是否允许跨域请求。

## 测试

`test/modules/model/page.test.ts` 在真实的 `auth` 和 `model` 模块上读取页面的各行。`page.app.check.ts` 在隔离的 Obsidian 里分几部分走完这一页：`first`、`own`、`trouble`、`looks-en`、`looks-zh` 和 `phone`。


`test/modules/model/door.test.ts` 用真实的 `auth` 模块测试发送入口，其中一项还使用真实的工作线程。服务商由 `test/kit/accounts.ts` 里的 `StandInProviders` 扮演：`await providers.next()` 给出等待中的请求，`say`、`think`、`call`、`end` 和 `cut` 演出它的回答。`serve()` 在本机地址上打开同一个服务商，供隔离的 Obsidian 走查使用。

`test/modules/model/own-server.test.ts` 和 `test/modules/model/search-asks.test.ts` 使用 `test/kit/model-server.ts` 中的 `StandInServer` 测试自己的模型服务、流式对话、按用途同意、密钥绑定、向量生成和重排。`test/modules/search/meaning.test.ts`、`rank.test.ts` 和 `meaning.app.check.ts` 端到端验证按意思查找和结果重排。
