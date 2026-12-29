# Orbit in Obsidian 隐私与数据说明

[English](privacy.md) | 简体中文

Orbit 把你的笔记保持为仓库里的普通 Markdown 文件，并默认关闭网络请求和外部进程（`host.offline-default`）。在你主动启用需要联网的功能（例如 AlphainO、链接卡片、Obsidian Sync、Git 同步或备份、GitHub）之前，不会有数据离开这台设备。社区版不含使用数据发送模块。即使直发版包含该模块，[发送使用数据](#使用数据)也默认关闭。

## 数据存放在哪里

| 数据 | 位置 | 是否随仓库同步 |
| --- | --- | --- |
| 笔记与附件 | 仓库里的普通 Markdown 和资源文件 | 仅在开启同步服务时同步 |
| 共享 Orbit 记录（任务、评论、决策、审阅、设置） | 仓库内的 `Orbit-Ob/log/`（可生成 `Orbit-Ob/README.md` 说明其用途） | 通过 Git（团队空间必选）同步，或在个人仓库开启“同步其他所有类型”（`Sync all other types`）的 Obsidian Sync 时同步 |
| 私密 Orbit 记录 | 仓库内的 `Orbit-Ob/private/log/`（分目录存放不等于加密） | 排除在团队 Git 同步之外；在个人仓库中可通过 Obsidian Sync 同步到你自己的其他设备 |
| 插件文件 | `<vault>/.obsidian/plugins/orbit/`（`main.js`、`manifest.json`、`styles.css`） | 仅在开启插件同步时同步 |
| 这台设备的本地状态（设备编号、同步选择、恢复记录） | Obsidian WebView 的 `localStorage` 与 `IndexedDB`（包括改写笔记前写入的 `private/pages-recovery/<id>.json`） | 否 |
| 模型 API 密钥 | Obsidian `secretStorage` / 操作系统钥匙串 | 否 |

共享仓库或其历史之前，请确认已排除 `Orbit-Ob/private/` 和旧版的 `Orbit/private/`，并检查历史中是否还留有私密文件的副本。

删除测试仓库会一并删掉笔记和 `Orbit-Ob/` 记录；Obsidian 可能在这台设备上保留一小份该仓库的 WebView 本地数据。删除仓库前，请先移除已连接的模型账号，以便把密钥从钥匙串删掉。

## 使用数据

社区版（`npm run build`）不包含使用数据发送模块、相关设置或上传地址。只要包含其中任何一项，`Obsidian/orbit/scripts/distribution.ts` 的构建检查就不会通过。

用 `--usage` 构建的直发版含有发送模块。只有首次设置页面向你展示了使用数据说明，并且你主动开启「发送使用数据」，Orbit 才会为此统计和发送使用数据。只看过说明不会开启这项功能。

### 使用数据包含哪些字段

开启后，Orbit 可以在联网时发送每日汇总。汇总采用 `Obsidian/orbit/src/shared/usage.ts` 定义的 `v: 1` 格式，队列中的汇总最多可重试 14 天。

| 字段 | 含义 |
| --- | --- |
| `id` | 每条消息新生成的 128 位随机编号，不用于跨天关联 |
| `day`、`version`、`app` | UTC 日期、Orbit 版本、Obsidian 主次版本（如 `1.16`） |
| `system`、`workspace`、`carrier` | 系统类别（`mac`、`windows`、`linux`、`ios`、`android`、`other`）、`solo` 或 `team`、同步方式（`none`、`git`、`obsidian-sync`） |
| `notes` | 仅笔记数量分档（下限 `0`、`100`、`1,000`、`10,000`、`100,000`） |
| `first` | 标记这台设备在当天、本周或本月是否为首次上报 |
| `uses` | 操作名称、发起方（`person`、`agent`、`itself`）、耗时分档（`<0.1s`、`<1s`、`<10s`、`>=10s`）、次数分档（`0`、`1`、`2`、`6`、`21`、`101`）、最多 4 个拒绝代码以及 `fresh` 标记 |
| `errors` | 所属模块或操作名（或 `orbit`）、错误类型（如 `TypeError`）、`main.js` 中最多 8 个行与列位置（`line:column`）、次数分档以及 `fresh` 标记 |

使用数据绝不包含笔记正文、标题、文件路径、提问内容、评论内容或 API 密钥。

### 如何查看或停用使用数据

在带有 `--usage` 的构建中，打开设置 → Orbit in Obsidian → 维护：

- 「看看发送过什么」列出今天的计数、等待发送的汇总和最近 30 天的发送结果。「可能已送达」表示 Orbit 无法确认对方是否收到。
- 关闭「发送使用数据」后，Orbit 会停止统计、取消正在进行的请求并清空队列，已经送达的消息无法撤回。

## AlphainO 与模型服务商

AlphainO 按个人本地运行，只会向你连接的服务商账号或模型服务发送请求。在电脑上，你可以用 API 密钥连接云端服务商，也可以接入自己配置的模型服务，例如 Ollama、LM Studio、vLLM 或 llama.cpp，有无密钥均可。密钥与登录凭据绝不进入仓库、提示词、日志或同步，已有私密对话、上下文和私密附件也绝不会追溯公开给团队。连接账号、选择模型和按用途授权的方法见[选择模型，控制费用](guide/models.zh-CN.md)。

AlphainO 本身不支持订阅登录。Pi 订阅登录与它分开：在装有 Pi 1.12 或更高版本的电脑上，你可以在**其他 Agent 程序**中为 `@Pi` 添加 ChatGPT (Codex)、GitHub Copilot 或 Google AI Ultra，提问时再选择模型。每个账号的凭据都保存在仓库之外的独立 Pi 目录中，不会让 AlphainO 登录，也不会把令牌交给它。

| 服务商 | 接口域名 | 密钥保存位置 | 计费方 |
| --- | --- | --- | --- |
| Anthropic | `api.anthropic.com` | 系统钥匙串（`secretStorage`） | 你的 Anthropic API 账号 |
| Google | `generativelanguage.googleapis.com` | 系统钥匙串（`secretStorage`） | 你的 Google API 账号 |
| OpenAI | `api.openai.com` | 系统钥匙串（`secretStorage`） | 你的 OpenAI API 账号 |
| DeepSeek | `api.deepseek.com` | 系统钥匙串（`secretStorage`） | 你的 DeepSeek API 账号 |
| Kimi (Moonshot AI) | `api.moonshot.ai` | 系统钥匙串（`secretStorage`） | 你的 Moonshot AI API 账号 |
| MiniMax | `api.minimax.io` | 系统钥匙串（`secretStorage`） | 你的 MiniMax API 账号 |
| xAI | `api.x.ai` | 系统钥匙串（`secretStorage`） | 你的 xAI API 账号 |
| OpenRouter | `openrouter.ai` | 系统钥匙串（`secretStorage`） | 你的 OpenRouter API 账号 |
| Groq | `api.groq.com` | 系统钥匙串（`secretStorage`） | 你的 Groq API 账号 |
| Mistral AI | `api.mistral.ai` | 系统钥匙串（`secretStorage`） | 你的 Mistral AI API 账号 |
| 自己的模型服务（仅电脑） | 你配置的地址 | 系统钥匙串；服务器不要求密钥时可不保存（`method: "none"`） | 你自己的服务器 |

对 OpenRouter，Orbit 只请求一个模型，要求所选主机支持请求参数，并禁用服务商回退；具体使用哪个主机仍由 OpenRouter 选择第一个可用者。发送前的告知弹窗会说明这一点。

自己的模型服务地址在本机或私有网络时可以使用 `http`，在互联网上必须使用 `https`。只有你本人能查询它的模型列表。查询不会发送笔记，也不会授权发送内容：回答问题、搜索等用途都需要分别同意，不要求密钥的服务器也不会解锁其他网络请求。

同一仓库里的其他插件也能读取 Obsidian 钥匙串（`secretStorage`），因此 Orbit 不保证只有 Orbit 自己能读取已保存的密钥。

### 哪些数据会发往服务商

- 你的提问，以及 AlphainO 为回答而读到的笔记和图片。
- 只有你在告知弹窗（`model.disclosure`）中明确同意后才会发送；弹窗会写明服务商、域名、账号名称以及估算的 Token 价格（价格未知时也会注明）。
- 对于 Google 密钥，弹窗会提示使用免费额度时 Google 可能用内容改进产品；Orbit 无法判断你的密钥属于免费还是付费档。
- 服务商、地址、密钥、模型、价格或告知文字发生变化时，需要重新同意。Agent 可以撤回许可，不能代替你重新授予。
- 每月费用限额（估算）：默认每台设备 20 美元（`model.month-limit`，范围 `0` 至 `10,000`，填 `0` 表示不限制）。Orbit 按公开价格估算，发出后停止的请求或缺少完整用量的回答会按最高估算计入，实际账单可能与估算不同；当托管模型没有公开价格时，Orbit 不为它计入估算费用，但达到每月估算限额后，Orbit 仍会阻止所有托管模型的请求，包括没有公开价格的模型。自己的模型服务不受每月限额约束，告知弹窗也会说明这一点。
- 移除账号：打开设置 → Orbit in Obsidian → Agent 移除账号。Orbit 会立即从这台设备的钥匙串删除密钥；服务商侧的密钥仍有效，需在服务商后台手动吊销。

> 随包说明中没有 AlphainO 调用真实服务商接口的测试记录。首次试用时，请使用不含敏感信息的文字。

## 其他可选联网功能

- 公开网页链接卡片：`web` 服务只接受 443 端口的 HTTPS 请求，不附带调用方的请求头、Cookie 或登录凭据。在移动设备上，每次请求都需要手动点按，并通过 Obsidian 的 `requestUrl` 发出。该接口不提供 DNS 查询结果或自动跳转记录。
- Obsidian Sync（仅限个人仓库）：数据传输由 Obsidian 官方同步服务按你的账号直接处理。团队空间要求使用 Git，不使用 Obsidian Sync。
- Git 同步/备份与 GitHub（仅桌面端）：团队空间必选、个人仓库可选，未配置时不启用；手机和平板不支持运行 Git。

## 相关页面

- [选择模型，控制费用](guide/models.zh-CN.md) — 服务商账号、供 `@Pi` 使用的 Pi 订阅账号、自己的模型服务与每月限额。
- [安装 Orbit in Obsidian](install.zh-CN.md) — 断开账号与卸载步骤。
- [故障排查](troubleshooting.zh-CN.md) — AlphainO 同意、密钥和错误提示排查。
- [常见问题](faq.zh-CN.md) — 离线模式、版本合一与订阅登录说明。
